import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";
import { sessionCookie } from "./browser.js";
import { getPool, hasDatabase } from "../db/pool.js";
import { getAdminPasswordOverrideHash } from "../repositories/security-repository.js";

import type { PoolClient } from "pg";
import { canRequest, type StudioRole } from "../../../packages/admin/src/permissions.js";

export type Identity = {
  email: string;
  role: StudioRole;
  sessionId?: string;
  mfaVerified: boolean;
  deviceId?: string;
};
const identities = new WeakMap<FastifyRequest, Identity>();

export function identity(request: FastifyRequest) {
  const actor = identities.get(request);
  if (!actor) throw new Error("No authenticated identity");
  return actor;
}
export function getAdminActorEmail(request: FastifyRequest) {
  return identity(request).email;
}

const passwordHashAlgorithm = "pbkdf2_sha256";

function getAdminLoginEmail() {
  return (config.ADMIN_LOGIN_EMAIL ?? config.ADMIN_EMAIL)?.trim().toLowerCase();
}

export function getConfiguredAdminEmail() {
  return getAdminLoginEmail();
}

function safeEqual(value: string, expected: string) {
  const valueBuffer = Buffer.from(value);
  const expectedBuffer = Buffer.from(expected);

  return valueBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(valueBuffer, expectedBuffer);
}

function digest(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function issueAdminSession(
  email: string,
  mfaVerified: boolean,
  client: PoolClient,
  deviceId?: string,
  remaining = config.ADMIN_SESSION_TTL_SECONDS,
) {
  const token = crypto.randomBytes(32).toString("base64url");
  const maxAge = Math.min(config.ADMIN_SESSION_TTL_SECONDS, remaining);
  const expiresAt = new Date(Date.now() + maxAge * 1000);
  await client.query("delete from admin_sessions where expires_at <= now()");
  await client.query(
    "insert into admin_sessions(token_hash,email,expires_at,mfa_verified,trusted_device_id) values ($1,$2,$3,$4,$5)",
    [digest(token), email, expiresAt, mfaVerified, deviceId],
  );
  return { token, maxAge, expiresAt: expiresAt.toISOString() };
}

export async function revokeAdminSession(request: FastifyRequest) {
  const token = sessionCookie(request, "admin");
  if (token) await getPool().query("delete from admin_sessions where token_hash = $1", [digest(token)]);
}

export function verifyPasswordHash(password: string, storedHash: string) {
  const [algorithm, iterationsValue, salt, hash] = storedHash.split("$");
  const iterations = Number(iterationsValue);

  if (
    algorithm !== passwordHashAlgorithm ||
    !Number.isInteger(iterations) ||
    iterations < 100_000 ||
    !salt ||
    !hash
  ) {
    return false;
  }

  const derivedHash = crypto
    .pbkdf2Sync(password, Buffer.from(salt, "base64url"), iterations, 32, "sha256")
    .toString("base64url");
  return safeEqual(derivedHash, hash);
}

export async function verifyAdminPassword(password: string, client?: PoolClient) {
  if (hasDatabase()) {
    const overrideHash = await getAdminPasswordOverrideHash(client);
    if (overrideHash) return verifyPasswordHash(password, overrideHash);
  }

  if (config.ADMIN_PASSWORD_HASH) {
    return verifyPasswordHash(password, config.ADMIN_PASSWORD_HASH);
  }

  const developmentPassword = config.ADMIN_PASSWORD;

  if (config.NODE_ENV === "production" || !developmentPassword) {
    return false;
  }

  return safeEqual(password, developmentPassword);
}

export function createAdminPasswordHash(password: string) {
  const iterations = 310_000;
  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = crypto
    .pbkdf2Sync(password, Buffer.from(salt, "base64url"), iterations, 32, "sha256")
    .toString("base64url");

  return `${passwordHashAlgorithm}$${iterations}$${salt}$${hash}`;
}

async function getAdminAuthError(request: FastifyRequest) {
  const auth = request.headers.authorization;
  if (config.ADMIN_API_KEY && auth?.startsWith("Bearer ") && safeEqual(auth.slice(7), config.ADMIN_API_KEY)) {
    identities.set(request, {
      email: "integration+" + (getAdminLoginEmail() ?? "studio@localhost"),
      role: "owner",
      mfaVerified: false,
    });
  } else {
    const token = sessionCookie(request, "admin");
    if (token && hasDatabase()) {
      const {
        rows: [row],
      } = await getPool().query(
        `select s.id, lower(s.email) as email, s.mfa_verified, a.role, s.trusted_device_id
         from admin_sessions s left join studio_accounts a on a.email=lower(s.email)
         left join studio_trusted_devices d on d.id=s.trusted_device_id and d.account_id=a.id
         where s.token_hash=$1 and s.expires_at>now() and coalesce(a.enabled,true)
           and (s.mfa_verified or (a.mfa_secret is null and s.trusted_device_id is null)
                or (a.mfa_secret is not null and d.expires_at>now()))`,
        [digest(token)],
      );
      if (row) {
        const owner = row.email === getAdminLoginEmail();
        if (
          (owner && (!row.role || row.role === "owner")) ||
          (!owner && row.role && row.role !== "owner" && (row.mfa_verified || row.trusted_device_id))
        ) {
          identities.set(request, {
            email: row.email,
            role: owner ? "owner" : row.role,
            sessionId: row.id,
            mfaVerified: row.mfa_verified,
            deviceId: row.trusted_device_id ?? undefined,
          });
        }
      }
    }
  }
  const actor = identities.get(request);
  if (!actor) return { statusCode: 401, error: { code: "UNAUTHORIZED", message: "Sign in to continue." } };
  const path = request.routeOptions.url ?? "";
  if (
    (!actor.sessionId && (path.startsWith("/api/admin/security") || path.startsWith("/api/admin/team"))) ||
    (path.startsWith("/api/admin/team") && !actor.mfaVerified) ||
    (path !== "/api/admin/session" && !canRequest(actor.role, request.method, path, request.body))
  ) {
    return {
      statusCode: 403,
      error: { code: "FORBIDDEN", message: "This action is unavailable for your account." },
    };
  }
}

export async function requireAdminToken(request: FastifyRequest, reply: FastifyReply) {
  const authError = await getAdminAuthError(request);

  if (authError) {
    reply.status(authError.statusCode).send({ error: authError.error });
  }
}

export async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  const authError = await getAdminAuthError(request);

  if (authError) {
    return reply.status(authError.statusCode).send({ error: authError.error });
  }

  if (!hasDatabase()) {
    return reply.status(503).send({
      error: {
        code: "DATABASE_REQUIRED",
        message: "Admin APIs require DATABASE_URL because changes must be persisted.",
      },
    });
  }
}
