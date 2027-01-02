import { randomUUID } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { verifyEmailDelivery } from "./helpers/email-delivery.js";
import { verifyHero } from "./helpers/homepage-hero.js";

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
    await t.test("only published hero revisions reach shoppers, with validated uploads and conflict detection", async () => {
      await verifyHero(app, pool, headers);
    });
    await t.test("Resend reports signed outcomes once, even before local acceptance", async () => {
      await verifyEmailDelivery(app, pool, ids[0], headers);
    });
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
    await t.test("Client Care retries create one ticket and one notification even when delivery fails", async (sub) => {
      const { config } = await import("../src/config.js");
      const saved = { ADMIN_EMAIL: config.ADMIN_EMAIL, RESEND_API_KEY: config.RESEND_API_KEY };
      config.ADMIN_EMAIL = "support@example.test";
      config.RESEND_API_KEY = "test-only";
      const send = sub.mock.method(globalThis, "fetch", async () => Response.json({ message: "offline" }, { status: 503 }));
      const payload = {
        requestId: randomUUID(),
        name: "  Client Care Test ", email: "care-test@example.test",
        topic: "Product guidance", message: " Do you have this necklace? ",
      };
      try {
        const submit = (changes = {}) => app.inject({
          method: "POST", url: "/api/concierge/request", payload: { ...payload, ...changes },
        });
        const [response, retry] = await Promise.all([submit(), submit()]);
        assert.equal(response.statusCode, 200);
        assert.equal(response.json().data.status, "saved");
        assert.equal(retry.statusCode, 200);
        assert.deepEqual(response.json(), retry.json());
        assert.equal((await submit({ message: "A different question" })).statusCode, 409);
        assert.equal(send.mock.callCount(), 1);
        const waiting = (await get("concierge?unanswered=true")).json().data;
        assert.equal(waiting.length, 1);
        assert.equal(waiting[0].id, response.json().data.id);
        assert.equal(waiting[0].name, payload.name.trim());
        assert.equal(waiting[0].message, payload.message.trim());
        send.mock.mockImplementationOnce(async () => Response.json({}));
        const next = await submit({ requestId: randomUUID(), message: "A different question" });
        assert.equal(next.statusCode, 200);
        assert.notEqual(next.json().data.id, waiting[0].id);
        assert.equal(send.mock.callCount(), 2);
        assert.equal(next.json().data.status, "saved");
        const logged = await pool.query(
          "select status from email_events where template='concierge_request' and recipient=$1",
          [config.ADMIN_EMAIL],
        );
        assert.deepEqual(logged.rows.map(row => row.status), ["failed", "failed"]);
      } finally {
        Object.assign(config, saved);
        await pool.query("delete from concierge_requests where email=$1", [payload.email]);
      }
    });
    await t.test("Studio still accepts legacy Client Care forms when notifications are disabled", async () => {
      const { config } = await import("../src/config.js");
      const saved = {
        ADMIN_EMAIL: config.ADMIN_EMAIL, ADMIN_LOGIN_EMAIL: config.ADMIN_LOGIN_EMAIL,
        RESEND_API_KEY: config.RESEND_API_KEY,
      };
      const payload = {
        name: "Sample Client", email: "offline@example.test", topic: "Orders", message: "When will it ship?",
      };
      try {
        config.ADMIN_EMAIL = undefined;
        config.RESEND_API_KEY = undefined;
        const tickets = new Set<string>();
        for (const recipient of [undefined, "owner@example.test"]) {
          config.ADMIN_LOGIN_EMAIL = recipient;
          const response = await app.inject({ method: "POST", url: "/api/concierge/request", payload });
          assert.equal(response.statusCode, 200);
          assert.equal(response.json().data.status, "saved");
          tickets.add(response.json().data.id);
        }
        assert.equal(tickets.size, 2);
        assert.equal((await get("concierge?unanswered=true")).json().data.length, 2);
      } finally {
        Object.assign(config, saved);
        await pool.query("delete from concierge_requests where email=$1", [payload.email]);
      }
    });
    await t.test("MFA, staff activation, scoped changes and session revocation", async (auth) => {
      const { TOTP } = await import("otpauth");
      const request = (url: string, cookie: string, method = "GET", payload?: object) =>
        app.inject({
          url: "/api/admin/" + url,
          method: method as "POST",
          headers: { "x-sekanae-client": "storefront", cookie },
          payload,
        });
      const cookieOf = (res: { cookies: { name: string; value: string }[] }, name = "sekanae_admin") => {
        const cookie = res.cookies.find((entry) => entry.name === name);
        assert.ok(cookie?.value, "expected cookie " + name);
        return name + "=" + cookie.value;
      };
      const login = (email: string, password: string, extra: object = {}, cookie = "") =>
        request("session", cookie, "POST", { email, password, ...extra });
      const owner = "owner@example.test",
        currentPassword = "local-owner-password";
      const signed = await login(owner, currentPassword);
      assert.equal(signed.statusCode, 200, signed.body);
      const first = cookieOf(signed);
      assert.equal((await request("email-delivery/test", first, "POST", {})).statusCode, 403);
      assert.equal((await login(owner, currentPassword, { trustDevice: true })).statusCode, 400);
      assert.equal(
        (await request("security/recovery-codes", first, "POST", { currentPassword, code: "000000" }))
          .statusCode,
        403,
      );
      assert.equal((await request("team", first)).statusCode, 403);
      const setup = await request("security/authenticator", first, "POST", { currentPassword });
      const secret = setup.json().data.setupKey;
      const code = new TOTP({ secret }).generate();
      const enabled = await request("security/authenticator", first, "POST", { currentPassword, code });
      assert.equal(enabled.statusCode, 200, enabled.body);
      const admin = cookieOf(enabled);
      await auth.test("owner delivery test is fixed to the configured mailbox and rate limited", async (check) => {
        const { config } = await import("../src/config.js");
        const recipient = "test-inbox@example.test";
        const old = { RESEND_TEST_EMAIL: config.RESEND_TEST_EMAIL, RESEND_API_KEY: config.RESEND_API_KEY };
        config.RESEND_TEST_EMAIL = recipient;
        config.RESEND_API_KEY = "synthetic-only";
        const message = randomUUID();
        const mock = check.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
          assert.equal(url, "https://api.resend.com/emails");
          const body = JSON.parse(String(init.body));
          assert.equal(body.to, recipient);
          assert.match(body.subject, /Studio delivery test/);
          return Response.json({ id: message });
        });
        try {
          const send = (email: string) => request("email-delivery/test", admin, "POST", { recipient: email });
          assert.equal((await send("other@example.test")).statusCode, 409);
          const results = await Promise.all([send(recipient), send(recipient)]);
          assert.deepEqual(results.map(r => r.statusCode).sort(), [200,429]);
          assert.equal(results.find(r => r.statusCode === 200)?.json().data.accepted, true);
          assert.equal(mock.mock.callCount(), 1);
          const report = (await request("email-delivery", admin)).json().data;
          assert.equal(report.testRecipient, recipient);
          assert.equal(report.latestTest.status, "sent");
          assert.equal(report.latestTest.orderId, null);
          assert.ok(!JSON.stringify(report).includes(message));
        } finally {
          Object.assign(config, old);
        }
      });
      const initialCodes: string[] = enabled.json().data.recoveryCodes;
      assert.equal(new Set(initialCodes).size, 10);
      assert.equal((await request("security", admin)).json().data.recoveryCodesRemaining, 10);
      assert.ok(!(await request("security", admin)).body.includes(initialCodes[0]));
      assert.equal((await get("security")).statusCode, 403);
      assert.equal((await request("session", first)).statusCode, 401);
      assert.equal((await login(owner, currentPassword)).statusCode, 202);
      assert.equal((await login(owner, currentPassword, { code })).statusCode, 401);
      const hold = (planned: boolean) => request("dashboard/holding-page", admin, "PUT", { planned });
      assert.equal((await hold(true)).statusCode, 409);
      const published = await pool.query(
        "update products set status='draft' where active and status='published' returning id",
      );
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
        trustDevice: true,
      });
      assert.equal(activation.statusCode, 200, activation.body);
      const staffCodes = activation.json().data.recoveryCodes;
      assert.equal(staffCodes.length, 10);
      const staffTrust = cookieOf(activation, "sekanae_admin_trust");
      assert.equal((await login(owner, currentPassword, {}, staffTrust)).statusCode, 202);
      assert.equal(
        (await login(staff, "local-staff-password", { recoveryCode: initialCodes[0] })).statusCode,
        401,
      );
      const staffDevice = (await request("security", cookieOf(activation))).json().data.devices[0];
      assert.equal((await request("security/devices/" + staffDevice.id, admin, "DELETE")).statusCode, 404);
      assert.equal((await login(staff, temporary)).statusCode, 401);
      const support = cookieOf(activation);
      assert.equal((await request("email-delivery", support)).statusCode, 403);
      assert.equal((await request("email-delivery/test", support, "POST", {})).statusCode, 403);
      const detail = "orders/" + ids[1];
      assert.deepEqual((await request(detail, admin)).json().data.evidence,
        { webhooks: [], browserReturn: false, confirmations: [] });
      const supportDetail = await request(detail, support);
      assert.equal(supportDetail.statusCode, 200);
      assert.equal(supportDetail.json().data.evidence, undefined);
      assert.equal((await request("session", support)).json().data.role, "support");
      for (const route of ["team", "products", "settings", "dashboard", "audit"])
        assert.equal((await request(route, support)).statusCode, 403, route);
      assert.equal((await request("customers", support)).statusCode, 200);
      assert.equal(
        (await request("dashboard/holding-page", support, "PUT", { planned: true })).statusCode,
        403,
      );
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
      for (const value of [
        temporary,
        secret,
        staffKey,
        staffCodes[0],
        initialCodes[0],
        staffTrust.split("=")[1],
        "Sample note",
      ])
        assert.equal(JSON.stringify(logs).includes(value), false);
      const person = (await request("team", admin)).json().data[0];
      assert.equal(
        (await request("team/" + person.id, admin, "PATCH", { action: "role", role: "fulfillment" }))
          .statusCode,
        200,
      );
      assert.equal((await request("session", support)).statusCode, 401);
      assert.equal((await login(staff, "local-staff-password", {}, staffTrust)).statusCode, 202);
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
      assert.equal((await request("content/hero", catalog)).statusCode, 403);
      assert.equal((await request("content/hero", catalog, "POST", {})).statusCode, 403);
      assert.equal((await request("content/hero/video", catalog, "POST", {})).statusCode, 403);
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
      const staffRecovery = await login(staff, "new-staff-password", { recoveryCode: staffCodes[1] });
      assert.equal(staffRecovery.statusCode, 202);
      assert.equal((await request("session", cookieOf(change))).statusCode, 401);
      const staffReplacement = await login(
        staff,
        "new-staff-password",
        {
          finishRecovery: true,
          code: new TOTP({ secret: staffRecovery.json().data.setupKey }).generate(),
          trustDevice: true,
        },
        cookieOf(staffRecovery, "sekanae_admin_recovery"),
      );
      assert.equal(staffReplacement.json().data.role, "catalog");
      assert.equal(staffReplacement.json().data.recoveryCodes.length, 10);
      const remembered = await login(
        staff,
        "new-staff-password",
        {},
        cookieOf(staffReplacement, "sekanae_admin_trust"),
      );
      assert.equal((await request("products", cookieOf(remembered))).statusCode, 200);
      assert.equal((await request("team", cookieOf(remembered))).statusCode, 403);
      assert.equal((await request("orders", cookieOf(remembered))).statusCode, 403);
      assert.equal(
        (await request("team/" + person.id, admin, "PATCH", { action: "disable" })).statusCode,
        200,
      );
      assert.equal((await request("session", cookieOf(remembered))).statusCode, 401);
      assert.equal((await login(staff, "new-staff-password")).statusCode, 401);
      assert.equal((await request("session", admin)).statusCode, 200);
      assert.equal(
        (await pool.query("select 1 from studio_recovery_codes where account_id=$1", [person.id])).rowCount,
        0,
      );

      // Advance the fixture to an unused step without sleeping for a real TOTP period.
      const freshCode = async (key = secret) => {
        await pool.query("update studio_accounts set last_step=0 where email=$1", [owner]);
        return new TOTP({ secret: key }).generate();
      };
      const trust = async () => login(owner, currentPassword, { code: await freshCode(), trustDevice: true });
      const trustCookie = (response: Awaited<ReturnType<typeof login>>) =>
        cookieOf(response, "sekanae_admin_trust");

      await auth.test(
        "trust rotates, requires a password and cannot authorize team or password changes by itself",
        async () => {
          const optedIn = await trust();
          const original = trustCookie(optedIn);
          assert.equal(optedIn.cookies.find((c) => c.name === "sekanae_admin_trust")?.maxAge, 2592000);
          assert.equal((await request("session", original)).statusCode, 401);
          assert.equal((await request("session", cookieOf(optedIn), "DELETE")).statusCode, 200);
          assert.equal((await login(owner, "wrong-password", {}, original)).statusCode, 401);
          assert.equal((await login(owner, currentPassword, { code }, original)).statusCode, 401);
          const before = (await request("security", admin)).json().data.devices[0];
          const attempts = async () =>
            (await pool.query("select attempts from studio_accounts where email=$1", [owner])).rows[0].attempts;
          const failedChecks = await attempts();
          assert.ok(failedChecks > 0);
          const trusted = await login(owner, currentPassword, {}, original);
          assert.equal(await attempts(), failedChecks);
          assert.equal(trusted.statusCode, 200, trusted.body);
          assert.equal(trusted.json().data.mfaVerified, false);
          assert.notEqual(trustCookie(trusted), original);
          assert.ok(!trusted.body.includes(trustCookie(trusted).split("=")[1]));
          assert.equal((await login(owner, currentPassword, {}, original)).statusCode, 202);
          const session = cookieOf(trusted);
          const details = (await request("security", session)).json().data;
          assert.equal(details.trustedSignIn, true);
          assert.equal(details.devices[0].current, true);
          assert.equal(details.devices[0].expiresAt, before.expiresAt);
          assert.equal((await request("team", session)).statusCode, 403);
          assert.equal(
            (
              await request("security/password", session, "POST", {
                currentPassword,
                newPassword: "should-never-take-effect",
              })
            ).statusCode,
            403,
          );
          const verified = await request("security/verify", session, "POST", {
            currentPassword,
            code: await freshCode(),
          });
          assert.equal(verified.statusCode, 200, verified.body);
          assert.equal((await request("team", cookieOf(verified))).statusCode, 200);
          assert.equal((await request("session", session)).statusCode, 401);
          const revoke = await request("security/devices/" + before.id, admin, "DELETE");
          assert.equal(revoke.json().data.signedOut, false);
          assert.equal((await request("session", cookieOf(verified))).statusCode, 401);
          assert.equal((await login(owner, currentPassword, {}, trustCookie(trusted))).statusCode, 202);
        },
      );

      await auth.test("device deadlines and bulk revocation are enforced server-side", async () => {
        const device = await trust();
        await pool.query("update studio_trusted_devices set expires_at=now()+interval '2 minutes'");
        const browser = await login(owner, currentPassword, {}, trustCookie(device));
        assert.ok(browser.cookies.find((c) => c.name === "sekanae_admin")!.maxAge! <= 120);
        await pool.query("update studio_trusted_devices set expires_at=now()");
        assert.equal((await request("session", cookieOf(browser))).statusCode, 401);
        assert.equal((await login(owner, currentPassword, {}, trustCookie(browser))).statusCode, 202);
        const a = await trust();
        const b = await trust();
        const revoked = await request("security/devices/all", cookieOf(a), "DELETE");
        assert.equal(revoked.json().data.signedOut, true);
        assert.ok(revoked.cookies.every((cookie) => cookie.maxAge === 0));
        assert.equal((await request("session", cookieOf(b))).statusCode, 401);
        assert.equal((await login(owner, currentPassword, {}, trustCookie(b))).statusCode, 202);
      });

      await auth.test(
        "recovery codes are replaced with fresh MFA and redeemed once, with browser-bound confirmation",
        async () => {
          const issue = (password: string, otp: string) =>
            request("security/recovery-codes", admin, "POST", { currentPassword: password, code: otp });
          const otp = await freshCode();
          assert.equal((await issue("wrong-password", otp)).statusCode, 403);
          const replacement = await issue(currentPassword, otp);
          assert.equal(replacement.statusCode, 200);
          const codes: string[] = replacement.json().data.recoveryCodes;
          assert.equal(new Set(codes).size, 10);
          const rotated = cookieOf(replacement);
          assert.equal(
            (await request("security/recovery-codes", rotated, "POST", { currentPassword, code: otp }))
              .statusCode,
            403,
          );
          const saved = await pool.query("select code_hash from studio_recovery_codes");
          assert.equal(saved.rowCount, 10);
          for (const entry of saved.rows) assert.match(entry.code_hash, /^[0-9a-f]{64}$/);
          const recover = (recoveryCode: string) => login(owner, currentPassword, { recoveryCode });
          assert.equal((await recover(initialCodes[0])).statusCode, 401);
          const device = await trust();
          assert.equal((await login(owner, "wrong-password", { recoveryCode: codes[0] })).statusCode, 401);
          const race = await Promise.all([
            recover(codes[0].toLowerCase().replaceAll("-", "")),
            recover(codes[0]),
          ]);
          assert.deepEqual(race.map((res) => res.statusCode).sort(), [202, 401]);
          const started = race.find((res) => res.statusCode === 202)!;
          const recovery = cookieOf(started, "sekanae_admin_recovery");
          assert.equal(started.json().data.authenticated, false);
          assert.equal(started.json().data.recovering, true);
          assert.equal((await request("session", recovery)).statusCode, 401);
          assert.equal((await request("session", rotated)).statusCode, 401);
          assert.equal((await login(owner, currentPassword, {}, trustCookie(device))).statusCode, 202);
          const confirm = (key: string, cookie: string) =>
            login(
              owner,
              currentPassword,
              {
                finishRecovery: true,
                code: new TOTP({ secret: key }).generate(),
              },
              cookie,
            );
          const setup = started.json().data.setupKey;
          assert.equal((await confirm(setup, "")).statusCode, 401);
          await pool.query("update studio_recovery_challenges set expires_at=now()");
          assert.equal((await confirm(setup, recovery)).statusCode, 401);
          const resumed = await login(owner, currentPassword, { code: await freshCode() });
          assert.equal((await request("security", cookieOf(resumed))).json().data.recoveryCodesRemaining, 9);
          const next = await recover(codes[1]);
          const key = next.json().data.setupKey;
          const proof = cookieOf(next, "sekanae_admin_recovery");
          assert.equal((await confirm(key, recovery)).statusCode, 401);
          const finished = await confirm(key, proof);
          assert.equal(finished.statusCode, 200, finished.body);
          assert.equal(finished.json().data.recoveryCodes.length, 10);
          assert.equal((await request("team", cookieOf(finished))).statusCode, 200);
          assert.equal((await recover(codes[2])).statusCode, 401);
          assert.equal((await confirm(key, proof)).statusCode, 401);
          const audit = (await get("audit")).body;
          for (const value of [codes[0], key, proof.split("=")[1], finished.json().data.recoveryCodes[0]])
            assert.ok(!audit.includes(value));
          const signed = await login(owner, currentPassword, {
            code: await freshCode(key),
            trustDevice: true,
          });
          assert.equal(signed.statusCode, 200);
          const changed = await request("security/password", cookieOf(signed), "POST", {
            currentPassword,
            newPassword: "new-owner-password",
          });
          assert.equal(changed.statusCode, 200);
          assert.equal((await login(owner, "new-owner-password", {}, trustCookie(signed))).statusCode, 202);
        },
      );
    });
  } finally {
    await pool.query("delete from orders where id=any($1::text[])", [ids]);
    await app.close();
    await closePool();
  }
});
