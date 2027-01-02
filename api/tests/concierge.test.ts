import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

test("Client Care in email-only mode confirms receipt only if the provider accepts the message", async (t) => {
  process.env.NODE_ENV = "test";
  delete process.env.DATABASE_URL;
  delete process.env.DEPLOYMENT_STAGE;
  delete process.env.RESEND_API_KEY;
  delete process.env.ADMIN_EMAIL;
  delete process.env.ADMIN_LOGIN_EMAIL;
  const { buildServer } = await import("../src/server.js");
  const { config } = await import("../src/config.js");
  const app = await buildServer();
  app.log.level = "silent";
  t.after(() => app.close());

  const payload = { name: "Test Client", email: "buyer@example.test", topic: "Gifts", message: "Is gift wrapping available?" };
  const submit = (fields = {}) => app.inject({
    method: "POST", url: "/api/concierge/request", payload: { ...payload, ...fields },
  });
  assert.equal((await submit({ message: "            " })).statusCode, 400);
  assert.equal((await submit({ topic: "Hello\nworld" })).statusCode, 400);
  assert.equal((await submit({ requestId: "invalid" })).statusCode, 400);
  assert.equal((await submit()).statusCode, 503);
  config.ADMIN_EMAIL = "team@example.test";
  assert.equal((await submit()).statusCode, 503);
  const send = t.mock.method(globalThis, "fetch", async () => Response.json({ id: "test" }));
  config.RESEND_API_KEY = "test-only";
  send.mock.mockImplementationOnce(async () => Response.json({}, { status: 503 }));
  assert.equal((await submit()).statusCode, 503);
  send.mock.mockImplementationOnce(async () => Response.json({}));
  assert.equal((await submit()).statusCode, 503);

  const requestId = randomUUID();
  const accepted = await submit({ requestId });
  assert.equal(accepted.statusCode, 200);
  assert.equal(accepted.json().data.status, "sent");
  const options = send.mock.calls.at(-1)!.arguments[1]!;
  assert.equal(JSON.parse(String(options.body)).to, config.ADMIN_EMAIL);
  assert.equal(new Headers(options.headers).get("Idempotency-Key"), "concierge/" + requestId);
  assert.equal((await submit()).statusCode, 200);
});
