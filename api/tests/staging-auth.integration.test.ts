import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import Fastify from "fastify";

// Use a separate customer identity on the checkout fixture. No orders or stock are changed.
const db = process.env.CHECKOUT_TEST_DATABASE_URL;
test("staging delivers only tester login codes and verifies them with production cookies", { skip: !db }, async (t) => {
  const email = randomUUID() + "@example.test";
  const origin = "https://sekanae-staging.onrender.com";
  Object.assign(process.env, {
    DATABASE_URL: db,
    NODE_ENV: "production",
    DEPLOYMENT_STAGE: "staging",
    WEB_ORIGIN: origin,
    CROSS_SITE_COOKIES: "true",
    STAGING_AUTH_EMAIL: email.toUpperCase(),
    STAGING_AUTH_RESEND_API_KEY: "mock-staging-only",
    EMAIL_FROM: "tester@example.test",
  });
  delete process.env.RESEND_API_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  const { browserPolicy } = await import("../src/auth/browser.js");
  const { registerCustomerAuthRoutes } = await import("../src/routes/customer-auth.js");
  const { sendEmail } = await import("../src/services/email-service.js");
  const { closePool } = await import("../src/db/pool.js");
  const app = Fastify();
  app.addHook("onRequest", browserPolicy);
  await app.register(registerCustomerAuthRoutes, { prefix: "/api" });
  const post = (path: string, payload: object, cookie?: string) => app.inject({
    url: "/api/customer/auth/" + path, method: "POST", payload,
    headers: { origin, "x-sekanae-client": "storefront", ...(cookie ? { cookie } : {}) },
  });
  const inbox: string[] = [];
  const delivery = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(new Headers(options.headers).get("authorization"), "Bearer mock-staging-only");
    const message = JSON.parse(String(options.body));
    assert.equal(message.to, email);
    assert.equal(message.from, "tester@example.test");
    inbox.push(message.text);
    return Response.json({ id: randomUUID() });
  });
  const name = { firstName: "Test", lastName: "Shopper" };
  try {
    for (const purpose of ["create", "sign-in"]) {
      const response = await post("request-code", { purpose, email, ...name });
      assert.equal(response.statusCode, 200);
      assert.equal(response.json().data.deliveryStatus, "sent");
      assert.equal("devCode" in response.json().data, false);
      const code = inbox.at(-1)?.match(/\b\d{6}\b/)?.[0];
      assert.ok(code);
      const verified = await post("verify-code", { email, code });
      assert.equal(verified.statusCode, 200);
      const cookie = String(verified.headers["set-cookie"]);
      assert.match(cookie, /__Host-sekanae_customer=.*HttpOnly.*SameSite=None.*Secure/);
      const session = await post("session", {}, cookie.split(";")[0]);
      assert.equal(session.statusCode, 200);
      assert.equal(session.json().data.customer.email, email);
    }
    const other = await post("request-code", { purpose: "create", email: "other@example.test", ...name });
    assert.equal(other.json().data.deliveryStatus, "skipped");
    assert.equal("devCode" in other.json().data, false);
    const mail = await sendEmail({ to: email, template: "shop_notice", subject: "Test", text: "Test", html: "Test" });
    assert.equal(mail.status, "skipped");
    assert.equal(delivery.mock.callCount(), 2);
  } finally {
    await app.close();
    await closePool();
  }
});
