import { createHash, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { newAuthenticator } from "./studio-mfa.js";

export const recoverySeconds = 10 * 60;
const trustSeconds = 30 * 24 * 60 * 60;
type Account = { id: string; email: string };

// Only high-entropy, server-generated credentials use these digests.
function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function codeHash(accountId: string, value: string) {
  return digest(accountId + ":" + value.replace(/[-\s]/g, "").toUpperCase());
}

// Call with the studio_accounts row locked, in the same transaction as verification.
export async function replaceRecoveryCodes(client: PoolClient, id: string) {
  const codes = Array.from({ length: 10 }, () =>
    randomBytes(16).toString("hex").toUpperCase().match(/.{4}/g)!.join("-"),
  );
  await client.query("delete from studio_recovery_challenges where account_id=$1", [id]);
  await client.query("delete from studio_recovery_codes where account_id=$1", [id]);
  await client.query("insert into studio_recovery_codes(account_id,code_hash) select $1,unnest($2::text[])", [
    id,
    codes.map((code) => codeHash(id, code)),
  ]);
  return codes;
}

export async function revokeStudioAccess(client: PoolClient, account: Account, removeKeys=true) {
  await client.query("delete from studio_key_challenges where account_id=$1",[account.id]);
  if(removeKeys)await client.query("delete from studio_passkeys where account_id=$1",[account.id]);
  await client.query("delete from admin_sessions where lower(email)=$1", [account.email]);
  await client.query("delete from studio_trusted_devices where account_id=$1", [account.id]);
  await client.query("delete from studio_recovery_challenges where account_id=$1", [account.id]);
}

export async function beginRecovery(client: PoolClient, account: Account, code: string) {
  const used = await client.query("delete from studio_recovery_codes where account_id=$1 and code_hash=$2", [
    account.id,
    codeHash(account.id, code),
  ]);
  if (!used.rowCount) return;
  await revokeStudioAccess(client, account);
  await client.query("update studio_accounts set attempts=0 where id=$1", [account.id]);
  const { secret, sealed } = newAuthenticator(account.email);
  const token = randomBytes(32).toString("base64url");
  await client.query(
    `insert into studio_recovery_challenges(account_id,token_hash,sealed_secret,expires_at)
     values($1,$2,$3,now()+$4*interval '1 second')`,
    [account.id, digest(token), sealed, recoverySeconds],
  );
  return { setupKey: secret, token };
}

export async function recoverySecret(client: PoolClient, id: string, token: string) {
  const { rows } = await client.query<{ sealed_secret: string }>(
    `select sealed_secret from studio_recovery_challenges
     where account_id=$1 and token_hash=$2 and expires_at>now()`,
    [id, digest(token)],
  );
  return rows[0]?.sealed_secret;
}

// Coarse display labels only. Only a valid cookie can establish browser trust.
function browserLabel(agent: string) {
  const match = (labels: [RegExp, string][]) => labels.find(([pattern]) => pattern.test(agent))?.[1];
  const browser = match([
    [/Edg/i, "Edge"],
    [/Firefox|FxiOS/, "Firefox"],
    [/Chrome|CriOS/, "Chromium browser"],
    [/Safari/, "Safari"],
  ]) ?? "Browser";
  const platform = match([
    [/iPhone|iPad/, "iOS"],
    [/Android/, "Android"],
    [/Windows/, "Windows"],
    [/Macintosh/, "Mac"],
    [/Linux/, "Linux"],
  ]);
  return platform ? browser + " on " + platform : browser;
}

export type Device = { id: string; token: string; remaining: number };

export async function trustBrowser(
  client: PoolClient,
  id: string,
  agent: string,
  previous?: string,
): Promise<Device> {
  const token = randomBytes(32).toString("base64url");
  await client.query(
    "delete from studio_trusted_devices where account_id=$1 and (expires_at<=now() or token_hash=$2)",
    [id, previous ? digest(previous) : null],
  );
  const { rows } = await client.query(
    `insert into studio_trusted_devices(account_id,token_hash,browser,expires_at)
     values($1,$2,$3,now()+$4*interval '1 second') returning id`,
    [id, digest(token), browserLabel(agent), trustSeconds],
  );
  return { id: rows[0].id, token, remaining: trustSeconds };
}

export async function useTrustedBrowser(
  client: PoolClient,
  id: string,
  previous: string,
): Promise<Device | undefined> {
  const token = randomBytes(32).toString("base64url");
  // Rotate on every use without extending the original deadline.
  const { rows } = await client.query(
    `update studio_trusted_devices set token_hash=$3,last_used_at=now()
     where account_id=$1 and token_hash=$2 and expires_at>now()+interval '1 second'
     returning id, floor(extract(epoch from expires_at-now()))::int as remaining`,
    [id, digest(previous), digest(token)],
  );
  if (rows[0]) return { ...rows[0], token };
}
