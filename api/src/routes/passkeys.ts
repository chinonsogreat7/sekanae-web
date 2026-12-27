import type { FastifyInstance, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { z } from "zod";
import { config } from "../config.js";
import { identity, issueAdminSession, requireAdmin } from "../auth/admin.js";
import { setSessionCookie } from "../auth/browser.js";
import { checkPassword, studioTransaction } from "../auth/studio-login.js";
import { queueNotice } from "../services/notices.js";
import { recordAuditLog } from "../repositories/audit-repository.js";
import { ok } from "../http.js";

const site = new URL(config.WEB_ORIGIN);
const rpID = site.hostname;
const expectedOrigin = [
  site.origin,
  ...(site.origin === "https://sekanae.co" ? ["https://www.sekanae.co"] : []),
];
const credentials = z.object({
  email: z.string().trim().email().max(254).toLowerCase(),
  password: z.string().min(1).max(512),
});
const assertion = z.object({
  id: z.string().uuid(),
  response: z.object({ id: z.string().min(1).max(2048) }).passthrough(),
});
const denied = { error: { message: "Passkey unavailable. Use a fresh authenticator code." } };
async function account(req: FastifyRequest, client: PoolClient) {
  const actor = identity(req);
  if (!actor.sessionId || !actor.mfaVerified) return;
  return (
    await client.query(
      `select a.id,a.email,s.id as session from studio_accounts a join admin_sessions s on lower(s.email)=a.email
 where a.enabled and a.mfa_secret is not null and s.id=$1 and s.expires_at>now() and s.mfa_verified for update of a`,
      [actor.sessionId],
    )
  ).rows[0];
}
async function record(
  client: PoolClient,
  row: { id: string; email: string },
  summary: string,
  login = false,
) {
  await recordAuditLog(
    {
      actorEmail: row.email,
      action: login ? "login" : "update",
      entityType: "admin_security",
      entityId: row.id,
      summary,
    },
    client,
  );
  if (!login)
    await queueNotice(
      "key:" + row.id + ":" + Date.now(),
      row.email,
      summary,
      "Review your passkeys in Studio if you did not make this change.",
      client,
    );
}
async function begin(client: PoolClient, row: { id: string; email: string; session?: string }) {
  const keys = (await client.query("select id from studio_passkeys where account_id=$1", [row.id])).rows;
  if (row.session ? keys.length >= 8 : !keys.length) return;
  const options = row.session
    ? await generateRegistrationOptions({
        rpName: "SEKANAE Studio",
        rpID,
        userName: row.email,
        userID: new TextEncoder().encode(row.id),
        excludeCredentials: keys,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
      })
    : await generateAuthenticationOptions({ rpID, userVerification: "required", allowCredentials: keys });
  const result = await client.query(
    `insert into studio_key_challenges(account_id,purpose,session_id,challenge) values($1,$2,$3,$4)
 on conflict(account_id,purpose) do update set id=excluded.id,session_id=excluded.session_id,challenge=excluded.challenge,expires_at=excluded.expires_at returning id`,
    [row.id, row.session ? "enroll" : "login", row.session, options.challenge],
  );
  return { options, id: result.rows[0].id };
}

export async function registerPasskeys(app: FastifyInstance) {
  const path = "/admin/security/passkeys";
  const guard = { preValidation: requireAdmin, bodyLimit: 65536 };
  app.get(path, guard, async (req, reply) => {
    const keys = await studioTransaction(async (client) => {
      const row = await account(req, client);
      if (!row) return;
      return (
        await client.query(
          "select id,label,created_at,used_at from studio_passkeys where account_id=$1 order by created_at desc",
          [row.id],
        )
      ).rows;
    });
    return keys ? ok(keys) : reply.code(403).send(denied);
  });
  app.post(path + "/options", guard, async (req, reply) => {
    const result = await studioTransaction(async (client) => {
      const row = await account(req, client);
      if (row) return begin(client, row);
    });
    return result ? ok(result) : reply.code(403).send(denied);
  });
  app.post(path, guard, async (req, reply) => {
    const input = assertion.extend({ label: z.string().trim().min(1).max(60) }).parse(req.body);
    const saved = await studioTransaction(async (client) => {
      const row = await account(req, client);
      if (!row) return;
      const {
        rows: [challenge],
      } = await client.query(
        `delete from studio_key_challenges where id=$1 and account_id=$2 and session_id=$3 and purpose='enroll' and expires_at>now() returning challenge`,
        [input.id, row.id, row.session],
      );
      if (!challenge) return;
      const result = await verifyRegistrationResponse({
        response: input.response as unknown as RegistrationResponseJSON,
        expectedChallenge: challenge.challenge,
        expectedOrigin,
        expectedRPID: rpID,
        requireUserVerification: true,
      }).catch(() => null);
      if (!result?.verified) return;
      const c = result.registrationInfo.credential;
      if (
        !(
          await client.query(
            "insert into studio_passkeys(id,account_id,public_key,counter,label) values($1,$2,$3,$4,$5) on conflict do nothing",
            [c.id, row.id, Buffer.from(c.publicKey), c.counter, input.label],
          )
        ).rowCount
      )
        return;
      await record(client, row, "Studio passkey added");
      return true;
    });
    return saved ? ok({ saved }) : reply.code(400).send(denied);
  });
  app.post(path + "/remove", guard, async (req, reply) => {
    const { id } = z.object({ id: z.string().max(2048) }).parse(req.body);
    const saved = await studioTransaction(async (client) => {
      const row = await account(req, client);
      if (!row) return;
      if (
        !(await client.query("delete from studio_passkeys where id=$1 and account_id=$2", [id, row.id]))
          .rowCount
      )
        return;
      await record(client, row, "Studio passkey removed");
      return true;
    });
    return saved ? ok({ saved }) : reply.code(403).send(denied);
  });
  app.post("/admin/passkey/options", { bodyLimit: 4096 }, async (req, reply) => {
    const input = credentials.parse(req.body);
    const result = await studioTransaction(async (client) => {
      const row = await checkPassword(client, input.email, input.password);
      if (row?.mfa_secret && config.ADMIN_MFA_KEY && !row.activation_expires) return begin(client, row);
    });
    return result ? ok(result) : reply.code(401).send(denied);
  });
  app.post("/admin/passkey/verify", { bodyLimit: 65536 }, async (req, reply) => {
    const input = assertion.parse(req.body);
    const session = await studioTransaction(async (client) => {
      const {
        rows: [row],
      } = await client.query(
        `select a.* from studio_accounts a join studio_key_challenges c on c.account_id=a.id
 where c.id=$1 and c.purpose='login' and a.enabled and a.mfa_secret is not null and a.activation_expires is null for update of a`,
        [input.id],
      );
      if (!row || !config.ADMIN_MFA_KEY) return;
      const {
        rows: [challenge],
      } = await client.query(
        "delete from studio_key_challenges where id=$1 and expires_at>now() returning challenge",
        [input.id],
      );
      if (!challenge) return;
      const {
        rows: [key],
      } = await client.query("select * from studio_passkeys where account_id=$1 and id=$2 for update", [
        row.id,
        input.response.id,
      ]);
      if (!key) return;
      const result = await verifyAuthenticationResponse({
        response: input.response as unknown as AuthenticationResponseJSON,
        credential: { id: key.id, publicKey: new Uint8Array(key.public_key), counter: Number(key.counter) },
        expectedChallenge: challenge.challenge,
        expectedOrigin,
        expectedRPID: rpID,
        requireUserVerification: true,
      }).catch(() => null);
      if (!result?.verified) return;
      await client.query("update studio_passkeys set counter=$2,used_at=now() where id=$1", [
        key.id,
        result.authenticationInfo.newCounter,
      ]);
      await client.query("update studio_accounts set attempts=0 where id=$1", [row.id]);
      await record(client, row, "Signed in with password and passkey", true);
      return issueAdminSession(row.email, true, client);
    });
    if (!session) return reply.code(401).send(denied);
    setSessionCookie(reply, "admin", session.token, session.maxAge);
    return ok({ authenticated: true });
  });
}
