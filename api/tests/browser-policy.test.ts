import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";

test("production browser sessions are host-only, secure and restricted to the storefront", async () => {
  process.env.NODE_ENV = "production";
  process.env.WEB_ORIGIN = "https://sekanae.co";
  process.env.CROSS_SITE_COOKIES = "true";
  const { setSessionCookie, browserPolicy, webOrigins } = await import("../src/auth/browser.js");
  const app = Fastify();
  app.addHook("onRequest", browserPolicy);
  const url = "/api/admin/session";
  app.post(url, async (_request, reply) => {
    setSessionCookie(reply, "admin", "a".repeat(43));
    return { ok: true };
  });
  try {
    assert.deepEqual(webOrigins, ["https://sekanae.co", "https://www.sekanae.co"]);
    const headers = { origin: "https://sekanae.co", "x-sekanae-client": "storefront" };
    const response = await app.inject({ method: "POST", url, headers });
    assert.equal(response.statusCode, 200);
    const cookie = String(response.headers["set-cookie"]);
    assert.match(cookie, /^__Host-sekanae_admin=/);
    for (const flag of ["HttpOnly", "Secure", "Path=/", "SameSite=None", "Partitioned"]) {
      assert.ok(cookie.split("; ").includes(flag));
    }
    assert.doesNotMatch(cookie, /Domain=/i);
    assert.equal(response.headers["referrer-policy"], "no-referrer");
    assert.equal(response.headers["cache-control"], "private, no-store");
    assert.equal((await app.inject({ method: "POST", url, headers: { ...headers, origin: "http://localhost:5173" } })).statusCode, 403);
  } finally {
    await app.close();
  }
});
