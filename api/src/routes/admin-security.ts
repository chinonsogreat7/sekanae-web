import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { staffRoles } from "../../../packages/admin/src/permissions.js";
import { sessionCookie, setSessionCookie } from "../auth/browser.js";
import {
  issueAdminSession,
  createAdminPasswordHash,
  identity,
  getConfiguredAdminEmail,
  requireAdmin,
} from "../auth/admin.js";
import { authenticatorStep, newAuthenticator } from "../auth/studio-mfa.js";
import { replaceRecoveryCodes, revokeStudioAccess, trustBrowser } from "../auth/studio-access.js";
import { checkPassword, studioTransaction } from "../auth/studio-login.js";
import { config } from "../config.js";
import { getPool } from "../db/pool.js";
import { ok } from "../http.js";
import { recordAuditLog } from "../repositories/audit-repository.js";
import { setAdminPasswordOverrideHash } from "../repositories/security-repository.js";

const schema = { tags: ["Admin"], security: [{ bearerAuth: [] }] };
const password = z.string().min(1).max(512);
const idParam = z.object({ id: z.string().uuid() });
const denied = {
  error: {
    code: "CHECK_FAILED",
    message: "Check your current password and verification code. After repeated attempts, wait ten minutes.",
  },
};

export async function registerAdminSecurityRoutes(app: FastifyInstance) {
  app.addHook("preValidation", requireAdmin);

  app.get("/admin/security", { schema }, async (request) => {
    const actor = identity(request);
    const { rows } = await getPool().query(
      `select id, created_at as "createdAt", expires_at as "expiresAt", id=$2 as current
        from admin_sessions where lower(email)=$1 and expires_at>now() order by created_at desc`,
      [actor.email, actor.sessionId],
    );
    const devices = await getPool().query(
      `select d.id,d.browser,d.created_at as "createdAt",d.last_used_at as "lastUsedAt",
       d.expires_at as "expiresAt", d.id is not distinct from $2::uuid as current
       from studio_trusted_devices d join studio_accounts a on d.account_id=a.id
       where a.email=$1 and d.expires_at>now() order by last_used_at desc`,
      [actor.email, actor.deviceId],
    );
    const codes = await getPool().query(
      `select count(*)::int as remaining from studio_recovery_codes c
       join studio_accounts a on c.account_id=a.id where a.email=$1`,
      [actor.email],
    );
    return ok({
      sessions: rows,
      devices: devices.rows,
      recoveryCodesRemaining: codes.rows[0].remaining,
      mfaAvailable: !!config.ADMIN_MFA_KEY,
      mfaVerified: actor.mfaVerified,
      trustedSignIn: !actor.mfaVerified && !!actor.deviceId,
    });
  });

  app.delete("/admin/security/devices/:id", { schema }, async (request, reply) => {
    const actor = identity(request);
    const { id } = z.object({ id: z.union([z.literal("all"), z.string().uuid()]) }).parse(request.params);
    const result = await studioTransaction(async (client) => {
      // Deleting trust also signs out every session tied to that browser.
      const { rows } = await client.query(
        `delete from studio_trusted_devices where account_id=(select id from studio_accounts where email=$1)
         and ($2::uuid is null or id=$2) returning id`,
        [actor.email, id === "all" ? null : id],
      );
      if (!rows.length) return;
      await recordAuditLog(
        {
          actorEmail: actor.email,
          action: "revoke",
          entityType: "admin_security",
          entityId: id,
          summary: id === "all" ? "Revoked all trusted browsers" : "Revoked a trusted browser",
        },
        client,
      );
      return { signedOut: rows.some((row) => row.id === actor.deviceId) };
    });
    if (!result) return reply.code(404).send({ error: { message: "Trusted browser no longer available." } });
    if (result.signedOut) {
      setSessionCookie(reply, "admin");
      setSessionCookie(reply, "admin_trust");
    }
    return ok(result);
  });

  for (const action of ["verify", "recovery-codes"] as const) {
    app.post("/admin/security/" + action, { schema }, async (request, reply) => {
      const actor = identity(request);
      const { currentPassword, code } = z
        .object({
          currentPassword: password,
          code: z.string().regex(/^\d{6}$/),
        })
        .parse(request.body);
      const result = await studioTransaction(async (client) => {
        const account = await checkPassword(client, actor.email, currentPassword);
        if (!config.ADMIN_MFA_KEY || !account?.mfa_secret || account.activation_expires) return;
        const step = authenticatorStep(actor.email, account.mfa_secret, code);
        if (step === null || step <= Number(account.last_step)) return;
        const previous = await client.query(
          "delete from admin_sessions where id=$1 and lower(email)=$2 and expires_at>now() returning trusted_device_id",
          [actor.sessionId, actor.email],
        );
        if (!previous.rowCount) return;
        await client.query("update studio_accounts set attempts=0,last_step=$2 where id=$1", [
          account.id,
          step,
        ]);
        const recoveryCodes =
          action === "recovery-codes" ? await replaceRecoveryCodes(client, account.id) : undefined;
        const session = await issueAdminSession(
          actor.email,
          true,
          client,
          previous.rows[0].trusted_device_id,
        );
        await recordAuditLog(
          {
            actorEmail: actor.email,
            action: "update",
            entityType: "admin_security",
            entityId: account.id,
            summary: recoveryCodes
              ? "Generated a new set of recovery codes"
              : "Verified authenticator for this session",
          },
          client,
        );
        return { session, recoveryCodes };
      });
      if (!result) return reply.code(403).send(denied);
      setSessionCookie(reply, "admin", result.session.token);
      return ok({ verified: true, recoveryCodes: result.recoveryCodes });
    });
  }

  app.delete("/admin/security/sessions/:id", { schema }, async (request, reply) => {
    const actor = identity(request);
    const { id } = idParam.parse(request.params);
    const revoked = await studioTransaction(async (client) => {
      const result = await client.query(
        "delete from admin_sessions where id=$1 and lower(email)=$2 and id<>$3",
        [id, actor.email, actor.sessionId],
      );
      if (!result.rowCount) return false;
      await recordAuditLog(
        {
          actorEmail: actor.email,
          action: "revoke",
          entityType: "admin_security",
          entityId: id,
          summary: "Signed out another session",
        },
        client,
      );
      return true;
    });
    return revoked
      ? ok({ revoked })
      : reply.code(404).send({ error: { message: "Session no longer available." } });
  });

  app.post("/admin/security/password", { schema }, async (request, reply) => {
    const actor = identity(request);
    const input = z.object({ currentPassword: password, newPassword: password.min(12) }).parse(request.body);
    const session = await studioTransaction(async (client) => {
      const account = await checkPassword(client, actor.email, input.currentPassword);
      if (!account || account.activation_expires || (account.mfa_secret && !actor.mfaVerified)) return;
      const hash = createAdminPasswordHash(input.newPassword);
      if (actor.role === "owner") await setAdminPasswordOverrideHash(hash, actor.email, client);
      else
        await client.query("update studio_accounts set password_hash=$2 where email=$1", [actor.email, hash]);
      await client.query("update studio_accounts set attempts=0 where email=$1", [actor.email]);
      await revokeStudioAccess(client, account);
      await recordAuditLog(
        {
          actorEmail: actor.email,
          action: "update",
          entityType: "admin_security",
          entityId: account.id,
          summary: "Changed password and revoked old sessions and trusted browsers",
        },
        client,
      );
      return issueAdminSession(actor.email, actor.mfaVerified, client);
    });
    if (!session) return reply.code(403).send(denied);
    setSessionCookie(reply, "admin", session.token);
    setSessionCookie(reply, "admin_trust");
    return ok({ changed: true });
  });

  app.post("/admin/security/authenticator", { schema }, async (request, reply) => {
    const actor = identity(request);
    if (actor.role !== "owner" || actor.mfaVerified || actor.deviceId || !config.ADMIN_MFA_KEY) {
      return reply.code(403).send({ error: { message: "Authenticator setup is unavailable." } });
    }
    const { currentPassword, code, trustDevice } = z
      .object({
        currentPassword: password,
        trustDevice: z.boolean().optional(),
        code: z
          .string()
          .regex(/^\d{6}$/)
          .optional(),
      })
      .parse(request.body);
    const result = await studioTransaction(async (client) => {
      const account = await checkPassword(client, actor.email, currentPassword);
      if (!account || account.mfa_secret) return;
      if (!code) {
        const { secret, sealed } = newAuthenticator(actor.email);
        await client.query(
          `update studio_accounts set mfa_pending=$2,pending_session=$3,
          pending_until=now()+interval '10 minutes' where email=$1`,
          [actor.email, sealed, actor.sessionId],
        );
        return { setupKey: secret };
      }
      if (
        !account.mfa_pending ||
        account.pending_session !== actor.sessionId ||
        account.pending_until <= new Date()
      )
        return;
      const step = authenticatorStep(actor.email, account.mfa_pending, code);
      if (step === null) return;
      await client.query(
        `update studio_accounts set mfa_secret=mfa_pending,mfa_pending=null,pending_session=null,
        pending_until=null,last_step=$2,attempts=0 where email=$1`,
        [actor.email, step],
      );
      await revokeStudioAccess(client, account);
      const recoveryCodes = await replaceRecoveryCodes(client, account.id);
      const device = trustDevice
        ? await trustBrowser(
            client,
            account.id,
            request.headers["user-agent"] ?? "",
            sessionCookie(request, "admin_trust"),
          )
        : undefined;
      await recordAuditLog(
        {
          actorEmail: actor.email,
          action: "update",
          entityType: "admin_security",
          entityId: account.id,
          summary: device
            ? "Enabled authenticator and trusted this browser"
            : "Enabled authenticator and revoked previous sessions",
        },
        client,
      );
      return {
        session: await issueAdminSession(actor.email, true, client, device?.id),
        recoveryCodes,
        device,
      };
    });
    if (!result) return reply.code(403).send(denied);
    if (result.session) setSessionCookie(reply, "admin", result.session.token);
    if (result.device) setSessionCookie(reply, "admin_trust", result.device.token, result.device.remaining);
    return ok({ setupKey: result.setupKey, enabled: !!result.session, recoveryCodes: result.recoveryCodes });
  });

  // Only a verified owner browser session can reach the team routes.
  app.get("/admin/team", { schema }, async () => {
    const { rows } = await getPool().query(
      `select a.id,a.email,a.role,a.enabled,a.activation_expires as "activationExpires",
        (select count(*)::int from admin_sessions s where lower(s.email)=a.email and expires_at>now()) as sessions
       from studio_accounts a where a.role<>'owner' order by email`,
    );
    return ok(rows);
  });

  app.post("/admin/team", { schema }, async (request, reply) => {
    const actor = identity(request);
    const { email, role } = z
      .object({ email: z.string().email().max(254).toLowerCase(), role: z.enum(staffRoles) })
      .parse(request.body);
    if (email === getConfiguredAdminEmail() || !config.ADMIN_MFA_KEY) {
      return reply
        .code(400)
        .send({ error: { message: "Choose a different staff email and check MFA configuration." } });
    }
    const temporaryPassword = randomBytes(24).toString("base64url");
    const account = await studioTransaction(async (client) => {
      const {
        rows: [row],
      } = await client.query(
        `insert into studio_accounts(email,role,password_hash,mfa_pending,activation_expires)
          values($1,$2,$3,$4,now()+interval '24 hours')
          on conflict(email) do update set role=$2,enabled=true,password_hash=$3,mfa_pending=$4,
            mfa_secret=null,activation_expires=excluded.activation_expires,last_step=0,attempts=0
            where studio_accounts.role<>'owner' and not studio_accounts.enabled returning id`,
        [email, role, createAdminPasswordHash(temporaryPassword), newAuthenticator(email).sealed],
      );
      if (!row) return;
      await revokeStudioAccess(client, { id: row.id, email });
      await client.query("delete from studio_recovery_codes where account_id=$1", [row.id]);
      await recordAuditLog(
        {
          actorEmail: actor.email,
          action: "create",
          entityType: "staff",
          entityId: row.id,
          summary: "Created activation for " + email,
          metadata: { role },
        },
        client,
      );
      return row;
    });
    if (!account)
      return reply
        .code(409)
        .send({ error: { message: "This account is active. Disable it before issuing new credentials." } });
    return ok({ temporaryPassword });
  });

  app.patch("/admin/team/:id", { schema }, async (request, reply) => {
    const actor = identity(request);
    const { id } = idParam.parse(request.params);
    const change = z
      .discriminatedUnion("action", [
        z.object({ action: z.literal("disable") }),
        z.object({ action: z.literal("revoke") }),
        z.object({ action: z.literal("role"), role: z.enum(staffRoles) }),
      ])
      .parse(request.body);
    const changed = await studioTransaction(async (client) => {
      const {
        rows: [row],
      } = await client.query(
        `update studio_accounts set role=coalesce($2,role),enabled=$3
          where id=$1 and role<>'owner' and enabled returning email,role`,
        [id, change.action === "role" ? change.role : null, change.action !== "disable"],
      );
      if (!row) return false;
      await revokeStudioAccess(client, { id, email: row.email },change.action==="disable");
      if (change.action === "disable")
        await client.query("delete from studio_recovery_codes where account_id=$1", [id]);
      await recordAuditLog(
        {
          actorEmail: actor.email,
          action: change.action,
          entityType: "staff",
          entityId: id,
          summary:
            { role: "Changed role for ", disable: "Disabled ", revoke: "Revoked sessions for " }[
              change.action
            ] + row.email,
          metadata: { role: row.role },
        },
        client,
      );
      return true;
    });
    if (!changed) return reply.code(404).send({ error: { message: "Active staff account not found." } });
    return ok({ changed });
  });
}
