import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { hasDatabase } from "../db/pool.js";
import {
  consumeCustomerLoginCode,
  getCustomerProfileByEmail,
  getCustomerSessionByTokenHash,
  getLatestActiveCustomerLoginCode,
  incrementCustomerLoginCodeAttempts,
  insertCustomerLoginCode,
  insertCustomerSession,
  revokeCustomerSession,
  upsertCustomerProfile,
  type CustomerProfile,
} from "../repositories/customer-auth-repository.js";
import { sendEmail } from "./email-service.js";
import { buildLoginCodeEmail } from "../emails/templates.js";

export class CustomerAuthServiceError extends Error {
  constructor(
    public readonly code:
      | "DATABASE_REQUIRED"
      | "PROFILE_NOT_FOUND"
      | "CODE_NOT_FOUND"
      | "CODE_EXPIRED"
      | "CODE_INVALID"
      | "CODE_LOCKED"
      | "SESSION_NOT_FOUND",
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function hashValue(value: string, salt = "") {
  return createHash("sha256").update(`${value}:${salt}`).digest("hex");
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function generateCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function verifyHash(value: string, salt: string, expectedHash: string) {
  const nextHash = hashValue(value, salt);
  return timingSafeEqual(Buffer.from(nextHash), Buffer.from(expectedHash));
}

function publicCustomer(profile: CustomerProfile) {
  return {
    email: profile.email,
    firstName: profile.firstName,
    lastName: profile.lastName,
    createdAt: profile.createdAt,
  };
}

async function sendLoginCodeEmail(input: {
  email: string;
  code: string;
  purpose: "create" | "sign-in";
}) {
  return sendEmail(buildLoginCodeEmail({
    ...input,
    ttlSeconds: config.CUSTOMER_LOGIN_CODE_TTL_SECONDS,
    webOrigin: config.WEB_ORIGIN,
  }));
}

export async function requestCustomerLoginCode(input: {
  email: string;
  purpose: "create" | "sign-in";
  firstName?: string;
  lastName?: string;
}) {
  if (!hasDatabase()) {
    throw new CustomerAuthServiceError("DATABASE_REQUIRED", "Customer sign-in requires DATABASE_URL.", 503);
  }

  const email = normalizeEmail(input.email);
  const existingProfile = await getCustomerProfileByEmail(email);

  if (input.purpose === "sign-in" && !existingProfile) {
    throw new CustomerAuthServiceError("PROFILE_NOT_FOUND", "No SEKANAE account was found for that email.", 404);
  }

  const code = generateCode();
  const salt = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + config.CUSTOMER_LOGIN_CODE_TTL_SECONDS * 1000);

  await insertCustomerLoginCode({
    email,
    firstName: input.purpose === "create" ? input.firstName?.trim() : undefined,
    lastName: input.purpose === "create" ? input.lastName?.trim() : undefined,
    purpose: input.purpose,
    codeHash: hashValue(code, salt),
    codeSalt: salt,
    expiresAt,
  });

  const emailResult = await sendLoginCodeEmail({
    email,
    code,
    purpose: input.purpose,
  });

  return {
    email,
    expiresAt: expiresAt.toISOString(),
    deliveryStatus: emailResult.status,
    devCode: config.NODE_ENV === "production" ? undefined : code,
  };
}

export async function verifyCustomerLoginCode(input: { email: string; code: string }) {
  if (!hasDatabase()) {
    throw new CustomerAuthServiceError("DATABASE_REQUIRED", "Customer sign-in requires DATABASE_URL.", 503);
  }

  const email = normalizeEmail(input.email);
  const codeRecord = await getLatestActiveCustomerLoginCode(email);

  if (!codeRecord) {
    throw new CustomerAuthServiceError("CODE_NOT_FOUND", "Request a new sign-in code.", 404);
  }

  if (new Date(codeRecord.expiresAt).getTime() < Date.now()) {
    throw new CustomerAuthServiceError("CODE_EXPIRED", "This code has expired. Request a new one.", 410);
  }

  if (codeRecord.attempts >= 5) {
    throw new CustomerAuthServiceError("CODE_LOCKED", "Too many attempts. Request a new code.", 429);
  }

  if (!verifyHash(input.code.trim(), codeRecord.codeSalt, codeRecord.codeHash)) {
    await incrementCustomerLoginCodeAttempts(codeRecord.id);
    throw new CustomerAuthServiceError("CODE_INVALID", "The code is incorrect.", 401);
  }

  if (!await consumeCustomerLoginCode(codeRecord.id)) {
    throw new CustomerAuthServiceError("CODE_NOT_FOUND", "Request a new sign-in code.", 404);
  }

  let profile = await getCustomerProfileByEmail(email);

  if (!profile) {
    if (codeRecord.purpose !== "create" || !codeRecord.firstName || !codeRecord.lastName) {
      throw new CustomerAuthServiceError("PROFILE_NOT_FOUND", "Create an account before signing in.", 404);
    }

    profile = await upsertCustomerProfile({
      email,
      firstName: codeRecord.firstName,
      lastName: codeRecord.lastName,
    });
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + config.CUSTOMER_SESSION_TTL_SECONDS * 1000);
  await insertCustomerSession({
    email,
    tokenHash: hashToken(token),
    expiresAt,
  });

  return {
    token,
    expiresAt: expiresAt.toISOString(),
    customer: publicCustomer(profile),
  };
}

export async function getCustomerSession(token: string) {
  if (!hasDatabase()) {
    throw new CustomerAuthServiceError("DATABASE_REQUIRED", "Customer sign-in requires DATABASE_URL.", 503);
  }

  const session = await getCustomerSessionByTokenHash(hashToken(token));

  if (!session) {
    throw new CustomerAuthServiceError("SESSION_NOT_FOUND", "Customer session not found.", 401);
  }

  const profile = await getCustomerProfileByEmail(session.email);

  if (!profile) {
    throw new CustomerAuthServiceError("SESSION_NOT_FOUND", "Customer session not found.", 401);
  }

  return {
    token,
    expiresAt: session.expiresAt,
    customer: publicCustomer(profile),
  };
}

export async function signOutCustomerSession(token: string) {
  if (!hasDatabase()) return;
  await revokeCustomerSession(hashToken(token));
}
