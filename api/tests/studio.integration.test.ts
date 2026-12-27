import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";

const database = process.env.STUDIO_TEST_DATABASE_URL;
test("Studio operations", { skip: !database }, async (t) => {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(database!).hostname));
  Object.assign(process.env, {
    NODE_ENV: "test",
    DATABASE_URL: database,
    ADMIN_API_KEY: "studio-integration-test-only",
    ADMIN_LOGIN_EMAIL: "owner@example.test",
    ADMIN_PASSWORD: "local-owner-password",
    ADMIN_MFA_KEY: "a".repeat(64),
  });
  delete process.env.ADMIN_PASSWORD_HASH;
  const { buildServer } = await import("../src/server.js");
  const { getPool, closePool } = await import("../src/db/pool.js");
  const { getStudioOrder } = await import("../src/repositories/studio-order-repository.js");
  const { syncOrderRefunds } = await import("../src/services/stripe-refunds.js");
  const { getOrderForCustomerFromDatabase } = await import("../src/repositories/order-repository.js");
  const app = await buildServer();
  app.log.level = "silent";
  const pool = getPool();
  const headers = { authorization: "Bearer studio-integration-test-only" };
  const get = (url: string) => app.inject({ url: "/api/admin/" + url, headers });
  const ids = Array.from({ length: 4 }, () => randomUUID());
  const path = "orders/" + ids[0];
  const patch = (payload: object) =>
    app.inject({ method: "PATCH", url: "/api/admin/" + path, headers, payload });
  try {
    for (const [i, id] of ids.entries()) {
      await pool.query(
        `insert into orders(id,customer_email,customer_name,currency,subtotal_cents,total_cents,
        status,payment_status,shipping_address,payment_provider,stripe_intent)
        values($1,'sample@example.test','Sample',$2,64000,64000,$3,$4,$5,'stripe',$6)`,
        [
          id,
          i === 1 ? "USD" : "EUR",
          i === 3 ? "pending" : "paid",
          i === 3 ? "unpaid" : "paid",
          JSON.stringify({ line1: "Example", city: "Valletta", country: "MT" }),
          "pi_" + id,
        ],
      );
    }
    await t.test("paid revenue and customer spend remain in original currencies", async () => {
      const totals = { EUR: 1280, USD: 640 };
      assert.deepEqual((await get("dashboard")).json().data.metrics.revenue, totals);
      assert.deepEqual((await get("customers")).json().data[0].spend, totals);
    });
    await t.test(
      "only forward fulfillment transitions or private notes can be saved, with a current revision",
      async () => {
        const { revision } = (await get(path)).json().data;
        assert.equal(revision, 1);
        assert.equal(
          (await patch({ revision, paymentStatus: "refunded", adminNotes: "bad" })).statusCode,
          400,
        );
        assert.equal((await patch({ revision, status: "refunded" })).statusCode, 400);
        assert.equal((await patch({ revision, status: "fulfilled" })).statusCode, 409);
        const note = await patch({ revision, adminNotes: "Staff only" });
        assert.equal(note.statusCode, 200, note.body);
        assert.equal(note.json().data.adminNotes, "Staff only");
        assert.equal((await patch({ revision, status: "processing" })).statusCode, 409);
        const next = (await patch({ revision: 2, status: "processing" })).json().data;
        assert.equal(next.paymentStatus, "paid");
        assert.equal(next.adminNotes, "Staff only");
        assert.doesNotMatch(
          JSON.stringify(await getOrderForCustomerFromDatabase(ids[0], "sample@example.test")),
          /Staff only/,
        );
        assert.doesNotMatch((await get("audit")).body, /Staff only/);
        assert.equal((await patch({ revision: 3, adminNotes: "" })).json().data.adminNotes, "");
      },
    );
    await t.test("Stripe reconciliation only subtracts successful refunds and handles repeats", async () => {
      const sync = async (amount: number, status: string) => {
        const order = await getStudioOrder(ids[0]);
        const stripe = {
          refunds: { list: () => [{ amount, status, currency: "eur" }] },
        } as unknown as Stripe;
        await syncOrderRefunds(order!, "owner@example.test", stripe);
        return (await get(path)).json().data;
      };
      const pending = await sync(32000, "pending");
      assert.equal(pending.refunded, 0);
      const shipping = "orders?status=processing&paymentStatus=paid&refund=exclude_pending";
      assert.equal((await get(shipping)).json().meta.total, 0);
      assert.equal((await get("orders?refund=pending")).json().meta.total, 1);
      assert.equal((await get("dashboard")).json().data.metrics.queues.shipping, 0);
      assert.equal((await patch({ revision: pending.revision, status: "fulfilled" })).statusCode, 409);
      assert.equal((await sync(32000, "failed")).refundState, "failed");
      const partial = await sync(32000, "succeeded");
      assert.equal(partial.refunded, 320);
      assert.equal((await get(shipping)).json().meta.total, 1);
      assert.equal((await get("dashboard")).json().data.metrics.queues.shipping, 1);
      assert.equal((await sync(32000, "succeeded")).revision, partial.revision);
      assert.deepEqual((await get("dashboard")).json().data.metrics.revenue, { EUR: 960, USD: 640 });
      assert.equal((await sync(64000, "succeeded")).paymentStatus, "refunded");
      assert.deepEqual((await get("customers")).json().data[0].spend, { EUR: 640, USD: 640 });
      await assert.rejects(sync(32000, "succeeded"));
    });
    await t.test("customers use a stable reference and unanswered requests are oldest first", async () => {
      const customer = (await get("customers")).json().data[0];
      assert.ok(customer.id);
      assert.equal((await get("customers/" + customer.id)).json().data.email, customer.email);
      assert.equal((await get("customers/sample%40example.test")).statusCode, 400);
      const ids = [randomUUID(), randomUUID(), randomUUID()];
      for (const [i, id] of ids.entries())
        await pool.query(
          `insert into concierge_requests(id,name,email,topic,message,reply_status,created_at)
         values($1,'Test','sample@example.test','order','message',$2,now()-$3::integer*interval '1 day')`,
          [id, i === 2 ? "replied" : "reply_needed", i],
        );
      const waiting = (await get("concierge?unanswered=true")).json().data;
      assert.deepEqual(
        waiting.map((row: { id: string }) => row.id),
        [ids[1], ids[0]],
      );
      assert.equal((await get("dashboard")).json().data.metrics.queues.replies, 2);
      await pool.query("delete from concierge_requests where id=any($1::text[])", [ids]);
    });
    await t.test("MFA, staff activation, scoped changes and session revocation", async () => {
      const { TOTP } = await import("otpauth");
      const request = (url: string, cookie: string, method = "GET", payload?: object) =>
        app.inject({
          url: "/api/admin/" + url,
          method: method as "POST",
          headers: { "x-sekanae-client": "storefront", cookie },
          payload,
        });
      const cookieOf = (res: { headers: Record<string, unknown> }) =>
        String(res.headers["set-cookie"]).split(";")[0];
      const login = (email: string, password: string, extra: object = {}) =>
        request("session", "", "POST", { email, password, ...extra });
      const owner = "owner@example.test",
        currentPassword = "local-owner-password";
      const signed = await login(owner, currentPassword);
      assert.equal(signed.statusCode, 200, signed.body);
      const first = cookieOf(signed);
      assert.equal((await request("team", first)).statusCode, 403);
      const setup = await request("security/authenticator", first, "POST", { currentPassword });
      const secret = setup.json().data.setupKey;
      const code = new TOTP({ secret }).generate();
      const enabled = await request("security/authenticator", first, "POST", { currentPassword, code });
      assert.equal(enabled.statusCode, 200, enabled.body);
      const admin = cookieOf(enabled);
      assert.equal((await request("session", first)).statusCode, 401);
      assert.equal((await login(owner, currentPassword)).statusCode, 202);
      assert.equal((await login(owner, currentPassword, { code })).statusCode, 401);
      const hold = (planned: boolean) => request("dashboard/holding-page", admin, "PUT", { planned });
      assert.equal((await hold(true)).statusCode, 409);
      const published = await pool.query("update products set status='draft' where active and status='published' returning id");
      assert.ok(published.rowCount);
      assert.equal((await hold(true)).statusCode, 200);
      const planned = async () => (await get("dashboard")).json().data.metrics.plannedHold;
      assert.equal(await planned(), true);
      assert.equal((await hold(false)).statusCode, 200);
      assert.equal(await planned(), false);
      await hold(true);
      await pool.query("update products set status='published' where id=any($1::text[])", [
        published.rows.map((row) => row.id),
      ]);
      assert.equal(await planned(), false);
      const staff = "support@example.test";
      const invite = await request("team", admin, "POST", { email: staff, role: "support" });
      assert.equal(invite.statusCode, 200, invite.body);
      const temporary = invite.json().data.temporaryPassword;
      const challenge = await login(staff, temporary);
      assert.equal(challenge.statusCode, 202);
      assert.equal(challenge.headers["set-cookie"], undefined);
      const staffKey = challenge.json().data.setupKey;
      const activation = await login(staff, temporary, {
        code: new TOTP({ secret: staffKey }).generate(),
        newPassword: "local-staff-password",
      });
      assert.equal(activation.statusCode, 200, activation.body);
      assert.equal((await login(staff, temporary)).statusCode, 401);
      const support = cookieOf(activation);
      assert.equal((await request("session", support)).json().data.role, "support");
      for (const route of ["team", "products", "settings", "dashboard", "audit"])
        assert.equal((await request(route, support)).statusCode, 403, route);
      assert.equal((await request("customers", support)).statusCode, 200);
      assert.equal((await request("dashboard/holding-page", support, "PUT", { planned: true })).statusCode, 403);
      assert.equal((await request("saved-work?kind=csv_review", support)).statusCode, 403);
      assert.equal((await request("saved-work?kind=order_view", support)).statusCode, 200);
      assert.equal(
        (await request("orders/" + ids[1], support, "PATCH", { revision: 1, status: "processing" }))
          .statusCode,
        403,
      );
      assert.equal(
        (await request("orders/" + ids[1], support, "PATCH", { revision: 1, adminNotes: "Sample note" }))
          .statusCode,
        200,
      );
      const logs = (await request("audit", admin)).json().data;
      assert.ok(logs.some((log: { actorEmail: string }) => log.actorEmail === staff));
      for (const value of [temporary, secret, staffKey, "Sample note"])
        assert.equal(JSON.stringify(logs).includes(value), false);
      const person = (await request("team", admin)).json().data[0];
      assert.equal(
        (await request("team/" + person.id, admin, "PATCH", { action: "role", role: "fulfillment" }))
          .statusCode,
        200,
      );
      assert.equal((await request("session", support)).statusCode, 401);
      const { studioTransaction } = await import("../src/auth/studio-login.js");
      const { issueAdminSession } = await import("../src/auth/admin.js");
      const sessionFor = async (email: string) => {
        const { token } = await studioTransaction((client) => issueAdminSession(email, true, client));
        return "sekanae_admin=" + token;
      };
      const fulfillment = await sessionFor(staff);
      assert.equal((await request("customers", fulfillment)).statusCode, 403);
      assert.equal(
        (await request("orders/" + ids[1], fulfillment, "PATCH", { revision: 2, status: "processing" }))
          .statusCode,
        200,
      );
      assert.equal((await request("orders/" + ids[1] + "/sync-stripe", fulfillment, "POST")).statusCode, 403);
      await request("team/" + person.id, admin, "PATCH", { action: "role", role: "catalog" });
      const catalog = await sessionFor(staff);
      assert.equal((await request("products", catalog)).statusCode, 200);
      assert.equal((await request("orders", catalog)).statusCode, 403);
      assert.equal((await request("saved-work?kind=order_view", catalog)).statusCode, 403);
      const other = await sessionFor(staff);
      const remote = (await request("security", catalog))
        .json()
        .data.sessions.find((s: { current: boolean }) => !s.current);
      assert.ok(remote);
      assert.equal((await request("security/sessions/" + remote.id, catalog, "DELETE")).statusCode, 200);
      assert.equal((await request("session", other)).statusCode, 401);
      const change = await request("security/password", catalog, "POST", {
        currentPassword: "local-staff-password",
        newPassword: "new-staff-password",
      });
      assert.equal(change.statusCode, 200, change.body);
      assert.equal((await request("session", catalog)).statusCode, 401);
      assert.equal((await request("session", cookieOf(change))).statusCode, 200);
      assert.equal(
        (await request("team/" + person.id, admin, "PATCH", { action: "disable" })).statusCode,
        200,
      );
      assert.equal((await request("session", cookieOf(change))).statusCode, 401);
      assert.equal((await login(staff, "new-staff-password")).statusCode, 401);
      assert.equal((await request("session", admin)).statusCode, 200);
    });
  } finally {
    await pool.query("delete from orders where id=any($1::text[])", [ids]);
    await app.close();
    await closePool();
  }
});
