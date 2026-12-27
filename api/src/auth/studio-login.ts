import {queueNotice} from "../services/notices.js";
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
import {
  beginRecovery,
  recoverySecret,
  replaceRecoveryCodes,
  revokeStudioAccess,
  trustBrowser,
  useTrustedBrowser,
  type Device,
} from "./studio-access.js";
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
  if(row.attempts===5)await queueNotice("sign-in:"+row.id+":"+row.window_start.getTime(),row.email,"Repeated Studio sign-in attempts","There have been five authentication attempts within ten minutes. If these were unexpected, review sessions in Studio and change your password.",client);
  const valid = owner
    ? await verifyAdminPassword(password, client)
    : verifyPasswordHash(password, row.password_hash);
  return valid ? row : undefined;
}

export async function loginStudio(
  input: {
    email: string;
    password: string;
    code?: string;
    newPassword?: string;
    recoveryCode?: string;
    finishRecovery?: boolean;
    trustDevice?: boolean;
  },
  browser: { trusted?: string; recovery?: string; agent: string },
) {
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
    const recovering = !!input.finishRecovery;
    let sealed = activating ? row.mfa_pending : row.mfa_secret;
    let device: Device | undefined;
    let recoveryCodes: string[] | undefined;
    let summary = "Signed in to Studio";
    if (!sealed && (activating || row.role !== "owner")) return;
    if (!sealed && (input.recoveryCode || recovering || input.trustDevice || input.code)) return;
    if (sealed) {
      if (!config.ADMIN_MFA_KEY) return;
      if (input.recoveryCode) {
        if (activating) return;
        const challenge = await beginRecovery(client, row, input.recoveryCode);
        if (!challenge) return;
        await queueNotice("recovery:"+row.id+":"+Date.now(),email,"Studio recovery started","A recovery code was used. All sessions, trusted devices and passkeys were revoked.",client);
        await recordAuditLog(
          {
            actorEmail: email,
            action: "revoke",
            entityType: "admin_security",
            entityId: row.id,
            summary: "Used a recovery code and revoked all sessions and trusted browsers",
          },
          client,
        );
        return { kind: "challenge" as const, setupKey: challenge.setupKey, recoveryToken: challenge.token };
      }
      if (recovering) {
        if (activating || !browser.recovery || !input.code) return;
        sealed = await recoverySecret(client, row.id, browser.recovery);
        if (!sealed) return;
      }
      if (!input.code) {
        if (!activating && browser.trusted) device = await useTrustedBrowser(client, row.id, browser.trusted);
        if (!device) {
          return {
            kind: "challenge" as const,
            setupKey: activating ? readAuthenticator(email, sealed) : undefined,
            recoveryToken: undefined,
          };
        }
        summary = "Signed in with a trusted browser";
      } else {
        const step = authenticatorStep(email, sealed, input.code);
        if (step === null || (!recovering && step <= Number(row.last_step))) return;
        if (activating && (!input.newPassword || input.newPassword === input.password)) return;
        await client.query("update studio_accounts set last_step=$2 where email=$1", [email, step]);
        if (activating || recovering) {
          await client.query(
            `update studio_accounts set password_hash=coalesce($2,password_hash), mfa_secret=$3,
             mfa_pending=null,activation_expires=null where email=$1`,
            [email, activating ? createAdminPasswordHash(input.newPassword!) : null, sealed],
          );
          await revokeStudioAccess(client, row);
          recoveryCodes = await replaceRecoveryCodes(client, row.id);
          summary = activating
            ? "Activated staff account with MFA"
            : "Replaced authenticator and recovery codes";
        }
        if (input.trustDevice) {
          device = await trustBrowser(client, row.id, browser.agent, browser.trusted);
          summary += " and trusted this browser";
        }
      }
    }
    const mfaVerified = !!sealed && !!input.code;
    // A remembered browser cannot reset the limit on failed authenticator checks.
    await client.query("update studio_accounts set attempts=$2 where email=$1", [
      email,
      device && !mfaVerified ? row.attempts - 1 : 0,
    ]);
    const session = await issueAdminSession(email, mfaVerified, client, device?.id, device?.remaining);
    await recordAuditLog(
      { actorEmail: email, action: "login", entityType: "admin_security", entityId: row.id, summary },
      client,
    );
    return { kind: "session" as const, session, email, role: row.role, mfaVerified, device, recoveryCodes };
  });
}
