import assert from "node:assert/strict";
import test from "node:test";

const database = process.env.SESSIONS_TEST_DATABASE_URL;
test("browser sessions stay private, expire, and can be revoked", { skip: !database }, async () => {
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = database;
  process.env.ADMIN_LOGIN_EMAIL = "studio@example.test";
  process.env.ADMIN_PASSWORD = "test-only-admin-password";
  delete process.env.ADMIN_PASSWORD_HASH;
  delete process.env.RESEND_API_KEY;
  const { buildServer } = await import("../src/server.js");
  const { getPool, closePool } = await import("../src/db/pool.js");
  const app = await buildServer();
  const headers = { "x-sekanae-client": "storefront", origin: "http://localhost:5173" };
  const url = "/api/admin/session";
  const payload = { email: process.env.ADMIN_LOGIN_EMAIL, password: process.env.ADMIN_PASSWORD };
  const login = () => app.inject({ method: "POST", url, headers, payload });
  try {
    const preflight = await app.inject({ method: "OPTIONS", url, headers: { origin: headers.origin, "access-control-request-method": "DELETE" } });
    assert.equal(preflight.headers["access-control-allow-credentials"], "true");
    assert.match(String(preflight.headers["access-control-allow-methods"]), /DELETE/);
    assert.equal((await app.inject({ method: "POST", url, payload })).statusCode, 403);
    const admin = await login();
    assert.equal(admin.statusCode, 200);
    assert.equal(admin.json().data.token, undefined);
    assert.match(String(admin.headers["cache-control"]), /no-store/);
    assert.equal(admin.cookies[0].httpOnly, true);
    const signed = { ...headers, cookie: String(admin.headers["set-cookie"]).split(";")[0] };
    const check = () => app.inject({ url, headers: signed });
    assert.equal((await check()).statusCode, 200);
    assert.equal((await app.inject({ method: "DELETE", url, headers: { ...signed, origin: "https://other.example" } })).statusCode, 403);
    assert.equal((await app.inject({ method: "DELETE", url, headers: signed })).cookies[0].maxAge, 0);
    assert.equal((await check()).statusCode, 401);
    signed.cookie = String((await login()).headers["set-cookie"]).split(";")[0];
    await getPool().query("update admin_sessions set expires_at = now() where email = $1", [payload.email]);
    assert.equal((await check()).statusCode, 401);

    const email = "client@example.test";
    const code = await app.inject({ method: "POST", url: "/api/customer/auth/request-code", headers,
      payload: { purpose: "create", firstName: "Test", lastName: "Client", email } });
    const verify = () => app.inject({ method: "POST", url: "/api/customer/auth/verify-code", headers,
      payload: { email, code: code.json().data.devCode } });
    const attempts = await Promise.all([verify(), verify()]);
    const [verified, duplicate] = attempts.sort((a, b) => a.statusCode - b.statusCode);
    assert.equal(duplicate.statusCode, 404);
    assert.equal(verified.statusCode, 200);
    assert.equal(verified.json().data.token, undefined);
    assert.equal(verified.cookies[0].httpOnly, true);
    const customer = { ...headers, cookie: String(verified.headers["set-cookie"]).split(";")[0] };
    const session = () => app.inject({ method: "POST", url: "/api/customer/auth/session", headers: customer });
    assert.equal((await session()).json().data.customer.email, email);
    assert.equal((await session()).json().data.token, undefined);
    assert.equal((await app.inject({ url: "/api/customer/cart", headers: customer })).statusCode, 200);
    assert.equal((await app.inject({ method: "POST", url: "/api/customer/auth/sign-out", headers: customer })).statusCode, 200);
    assert.equal((await session()).statusCode, 401);
  } finally {
    await app.close();
    await closePool();
  }
});
