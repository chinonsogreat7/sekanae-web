import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";

const production = config.NODE_ENV === "production";
const configuredOrigin = new URL(config.WEB_ORIGIN);
if (production && (configuredOrigin.protocol !== "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(configuredOrigin.hostname))) {
  throw new Error("Production WEB_ORIGIN must be an HTTPS storefront origin.");
}

export const webOrigins = [...new Set([
  configuredOrigin.origin,
  ...(production
    ? (configuredOrigin.hostname === "sekanae.co" ? ["https://www.sekanae.co"] : [])
    : ["http://localhost:5173", "http://localhost:5174", "http://127.0.0.1:5173", "http://127.0.0.1:5174"]),
])];

type Role = "customer" | "admin" | "admin_trust" | "admin_recovery";
function cookieName(role: Role) {
  return (production ? "__Host-" : "") + "sekanae_" + role;
}

// All browser credentials use 32 random bytes encoded as unpadded base64url.
export function sessionCookie(request: FastifyRequest, role: Role) {
  const prefix = cookieName(role) + "=";
  const value = request.headers.cookie?.split(";").map(part => part.trim())
    .find(part => part.startsWith(prefix))?.slice(prefix.length);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

export function setSessionCookie(reply: FastifyReply, role: Role, token = "", remainingSeconds?: number) {
  const ttl = remainingSeconds ?? (role === "admin" ? config.ADMIN_SESSION_TTL_SECONDS
    : role === "customer" ? config.CUSTOMER_SESSION_TTL_SECONDS : 0);
  const policy = production && config.CROSS_SITE_COOKIES ? "SameSite=None; Partitioned" : "SameSite=Lax";
  reply.header("Set-Cookie", `${cookieName(role)}=${token}; Path=/; HttpOnly; Max-Age=${token ? ttl : 0}; ${policy}${production ? "; Secure" : ""}`);
}

export async function browserPolicy(request: FastifyRequest, reply: FastifyReply) {
  reply.header("X-Content-Type-Options", "nosniff").header("Referrer-Policy", "no-referrer");
  if (production) reply.header("Strict-Transport-Security", "max-age=31536000");
  if (request.method === "OPTIONS") return;
  const route = request.routeOptions.url ?? "";
  if (!route.startsWith("/api/")) return;
  if (!/^\/api\/(products|collections|categories)(\/|$)/.test(route)) reply.header("Cache-Control", "private, no-store");
  if (!/^\/api\/(admin|customer)\//.test(route)) return;

  // A custom header forces cross-origin browsers through CORS preflight.
  // API-key clients without a browser origin do not use ambient cookies.
  const origin = request.headers.origin;
  const authEndpoint = route.startsWith("/api/customer/auth/") || (route === "/api/admin/session" && request.method !== "GET");
  if (!authEndpoint && !origin && !request.headers.cookie) return;
  if (request.headers["x-sekanae-client"] !== "storefront" || (origin && !webOrigins.includes(origin))) {
    return reply.status(403).send({ error: { code: "FORBIDDEN", message: "Untrusted browser request." } });
  }
}
