import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { config } from "../config.js";

function key() {
  if (!config.ADMIN_MFA_KEY) throw new Error("Studio MFA key unavailable");
  return Buffer.from(config.ADMIN_MFA_KEY, "hex");
}

export function newAuthenticator(email: string) {
  const secret = new Secret({ size: 20 }).base32;
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), nonce);
  cipher.setAAD(Buffer.from(email));
  const data = Buffer.concat([cipher.update(secret, "ascii"), cipher.final()]);
  return { secret, sealed: Buffer.concat([nonce, cipher.getAuthTag(), data]).toString("base64url") };
}

export function readAuthenticator(email: string, sealed: string) {
  const bytes = Buffer.from(sealed, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(email));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("ascii");
}

export function authenticatorStep(email: string, sealed: string, token: string) {
  const timestamp = Date.now();
  const totp = new TOTP({
    issuer: "Sekanae",
    label: email,
    secret: readAuthenticator(email, sealed),
    period: 30,
    digits: 6,
  });
  const delta = totp.validate({ token, timestamp, window: 1 });
  return delta === null ? null : Math.floor(timestamp / 30000) + delta;
}
