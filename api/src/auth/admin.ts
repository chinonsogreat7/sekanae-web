import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";
import { sessionCookie } from "./browser.js";
import { getPool, hasDatabase } from "../db/pool.js";
import { getAdminPasswordOverrideHash } from "../repositories/security-repository.js";

type AdminAuthResult =
  | {
      ok: true;
      email: string;
    }
  | {
      ok: false;
      statusCode: number;
      code: string;
      message: string;
    };

const passwordHashAlgorithm = "pbkdf2_sha256";

function getAdminLoginEmail() {
  return config.ADMIN_LOGIN_EMAIL ?? config.ADMIN_EMAIL;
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

export async function issueAdminSession(email: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.ADMIN_SESSION_TTL_SECONDS * 1000);
  await getPool().query("delete from admin_sessions where expires_at <= now()");
  await getPool().query("insert into admin_sessions(token_hash, email, expires_at) values ($1, $2, $3)", [digest(token), email, expiresAt]);
  return { token, expiresAt: expiresAt.toISOString() };
}

export async function revokeAdminSession(request: FastifyRequest) {
  const token = sessionCookie(request, "admin");
  if (token) await getPool().query("delete from admin_sessions where token_hash = $1", [digest(token)]);
}

function verifyPasswordHash(password: string, storedHash: string) {
  const [algorithm, iterationsValue, salt, hash] = storedHash.split("$");
  const iterations = Number(iterationsValue);

  if (algorithm !== passwordHashAlgorithm || !Number.isInteger(iterations) || iterations < 100_000 || !salt || !hash) {
    return false;
  }

  const derivedHash = crypto.pbkdf2Sync(password, Buffer.from(salt, "base64url"), iterations, 32, "sha256").toString("base64url");
  return safeEqual(derivedHash, hash);
}

async function verifyAdminPassword(password: string) {
  if (hasDatabase()) {
    const overrideHash = await getAdminPasswordOverrideHash();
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
  const hash = crypto.pbkdf2Sync(password, Buffer.from(salt, "base64url"), iterations, 32, "sha256").toString("base64url");

  return `${passwordHashAlgorithm}$${iterations}$${salt}$${hash}`;
}

async function getAdminAuthError(request: FastifyRequest) {
  const auth = request.headers.authorization;
  if (config.ADMIN_API_KEY && auth?.startsWith("Bearer ") && safeEqual(auth.slice(7), config.ADMIN_API_KEY)) return;

  const token = sessionCookie(request, "admin");
  if (token && hasDatabase()) {
    const session = await getPool().query(
      "select 1 from admin_sessions where token_hash = $1 and email = $2 and expires_at > now()",
      [digest(token), getAdminLoginEmail()],
    );
    if (session.rowCount) return;
  }

  return { statusCode: 401, error: { code: "UNAUTHORIZED", message: "Sign in to continue." } };
}

// All authorized requests currently belong to the one configured studio account.
export const getAdminActorEmail: (request: FastifyRequest) => string | undefined = getAdminLoginEmail;

export async function authenticateAdminCredentials(email: string, password: string): Promise<AdminAuthResult> {
  const expectedEmail = getAdminLoginEmail();

  if (!expectedEmail || (!config.ADMIN_PASSWORD_HASH && !config.ADMIN_PASSWORD)) {
    return {
      ok: false,
      statusCode: config.NODE_ENV === "production" ? 500 : 401,
      code: "ADMIN_CREDENTIALS_REQUIRED",
      message: "Set ADMIN_LOGIN_EMAIL and ADMIN_PASSWORD_HASH before using admin login.",
    };
  }

  if (email.trim().toLowerCase() !== expectedEmail.toLowerCase() || !(await verifyAdminPassword(password))) {
    return {
      ok: false,
      statusCode: 401,
      code: "UNAUTHORIZED",
      message: "Invalid email or password.",
    };
  }

  return { ok: true, email: expectedEmail };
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
