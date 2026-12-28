import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";

test("production browser sessions are host-only, secure and restricted to the storefront", async () => {
  process.env.NODE_ENV = "production";
  process.env.WEB_ORIGIN = "https://sekanae.co";
  process.env.CROSS_SITE_COOKIES = "true";
  const { setSessionCookie, browserPolicy, webOrigins } = await import("../src/auth/browser.js");
  const { config } = await import("../src/config.js");
  const app = Fastify();
  app.addHook("onRequest", browserPolicy);
  const url = "/api/admin/session";
  app.post(url, async (_request, reply) => {
    setSessionCookie(reply, "admin", "a".repeat(43));
    setSessionCookie(reply, "admin_trust", "b".repeat(43), 2592000);
    setSessionCookie(reply, "admin_recovery", "c".repeat(43), 600);
    setSessionCookie(reply, "customer", "d".repeat(43));
    return { ok: true };
  });
  try {
    assert.deepEqual(webOrigins, ["https://sekanae.co", "https://www.sekanae.co"]);
    const headers = { origin: "https://sekanae.co", "x-sekanae-client": "storefront" };
    const response = await app.inject({ method: "POST", url, headers });
    assert.equal(response.statusCode, 200);
    const cookies = response.headers["set-cookie"];
    assert.ok(Array.isArray(cookies));
    assert.match(cookies[0], /^__Host-sekanae_admin=/);
    assert.match(cookies[1], /^__Host-sekanae_admin_trust=.*Max-Age=2592000;/);
    assert.match(cookies[2], /^__Host-sekanae_admin_recovery=.*Max-Age=600;/);
    assert.match(cookies[3], /^__Host-sekanae_customer=/);
    for (const cookie of cookies) {
      for (const flag of ["HttpOnly", "Secure", "Path=/", "SameSite=None", "Partitioned"]) {
        assert.ok(cookie.split("; ").includes(flag));
      }
      assert.doesNotMatch(cookie, /Domain=/i);
    }
    assert.equal(response.headers["referrer-policy"], "no-referrer");
    assert.equal(response.headers["cache-control"], "private, no-store");
    assert.equal((await app.inject({ method: "POST", url, headers: { ...headers, origin: "http://localhost:5173" } })).statusCode, 403);
    config.CROSS_SITE_COOKIES = false;
    for (const origin of webOrigins) {
      const firstParty = await app.inject({ method: "POST", url, headers: { ...headers, origin } });
      const next = firstParty.headers["set-cookie"];
      assert.ok(Array.isArray(next));
      assert.equal(next.length, 4);
      for (const cookie of next) {
        assert.match(cookie, /^__Host-sekanae_/);
        assert.doesNotMatch(cookie, /Domain=|SameSite=None|Partitioned/i);
        for (const flag of ["HttpOnly", "Secure", "Path=/", "SameSite=Lax"])
          assert.ok(cookie.split("; ").includes(flag));
      }
    }
  } finally {
    config.CROSS_SITE_COOKIES = true;
    await app.close();
  }
});
