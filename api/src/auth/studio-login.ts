import type { PoolClient } from "pg";
import { config } from "../config.js";
import { getPool, hasDatabase } from "../db/pool.js";
import { recordAuditLog } from "../repositories/audit-repository.js";
import {
  createAdminPasswordHash,
  getConfiguredAdminEmail,
  issueAdminSession,
  verifyAdminPassword,
  verifyPasswordHash,
} from "./admin.js";
import { authenticatorStep, readAuthenticator } from "./studio-mfa.js";

export async function studioTransaction<T>(action: (client: PoolClient) => Promise<T>) {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await action(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

// Locking the account also serializes OTP redemption, changes and revocation.
export async function checkPassword(client: PoolClient, email: string, password: string) {
  const owner = getConfiguredAdminEmail() === email;
  if (owner)
    await client.query("insert into studio_accounts(email,role) values($1,'owner') on conflict do nothing", [
      email,
    ]);
  const {
    rows: [row],
  } = await client.query(
    `update studio_accounts set
       attempts=case when window_start < now()-interval '10 minutes' then 1 else attempts+1 end,
       window_start=case when window_start < now()-interval '10 minutes' then now() else window_start end
     where email=$1 and enabled and (role='owner')=$2
       and (activation_expires is null or activation_expires>now())
       and (attempts<10 or window_start < now()-interval '10 minutes') returning *`,
    [email, owner],
  );
  if (!row) return;
  const valid = owner ? await verifyAdminPassword(password, client) : verifyPasswordHash(password, row.password_hash);
  return valid ? row : undefined;
}

export async function loginStudio(input: {
  email: string;
  password: string;
  code?: string;
  newPassword?: string;
}) {
  const email = input.email.trim().toLowerCase();
  if (!hasDatabase()) {
    return email === getConfiguredAdminEmail() && (await verifyAdminPassword(input.password))
      ? { kind: "database" as const }
      : undefined;
  }
  return studioTransaction(async (client) => {
    const row = await checkPassword(client, email, input.password);
    if (!row) return;
    const activating = !!row.activation_expires;
    const sealed = activating ? row.mfa_pending : row.mfa_secret;
    if (activating && (!sealed || !config.ADMIN_MFA_KEY)) return;
    if (sealed) {
      if (!config.ADMIN_MFA_KEY) return;
      if (!input.code) {
        return {
          kind: "challenge" as const,
          setupKey: activating ? readAuthenticator(email, sealed) : undefined,
        };
      }
      const step = authenticatorStep(email, sealed, input.code);
      if (step === null || step <= Number(row.last_step)) return;
      if (activating && (!input.newPassword || input.newPassword === input.password)) return;
      await client.query("update studio_accounts set last_step=$2 where email=$1", [email, step]);
      if (activating) {
        await client.query(
          `update studio_accounts set password_hash=$2, mfa_secret=mfa_pending, mfa_pending=null,
          activation_expires=null where email=$1`,
          [email, createAdminPasswordHash(input.newPassword!)],
        );
        await client.query("delete from admin_sessions where lower(email)=$1", [email]);
      }
    }
    await client.query("update studio_accounts set attempts=0 where email=$1", [email]);
    const session = await issueAdminSession(email, !!sealed, client);
    await recordAuditLog(
      {
        actorEmail: email,
        action: "login",
        entityType: "admin_security",
        entityId: row.id,
        summary: activating ? "Activated staff account with MFA" : "Signed in to Studio",
      },
      client,
    );
    return { kind: "session" as const, session, email, role: row.role, mfaVerified: !!sealed };
  });
}
