import assert from "node:assert/strict";
import { test } from "node:test";
import { destinations } from "../../packages/catalog/src/destinations.js";
import { createHash, generateKeyPairSync, randomBytes, sign, randomUUID } from "node:crypto";

const database = process.env.SHOP_TEST_DATABASE_URL;
test("launch, stock, fulfilment and reporting", { skip: !database }, async (t) => {
  Object.assign(process.env, {
    NODE_ENV: "test",
    DATABASE_URL: database,
    ADMIN_API_KEY: "shop-test-only-integration",
    ADMIN_LOGIN_EMAIL: "owner@example.test",
    ADMIN_PASSWORD: "local-integration-only",
    ADMIN_MFA_KEY: "a".repeat(64),
  });
  delete process.env.RESEND_API_KEY;
  delete process.env.ADMIN_PASSWORD_HASH;
  delete process.env.SENTRY_DSN;
  const { buildServer } = await import("../src/server.js");
  const { getPool, closePool } = await import("../src/db/pool.js");
  const { config } = await import("../src/config.js");
  const { checkShop, deliverNotices } = await import("../src/services/notices.js");
  const { reserveOrder } = await import("../src/services/reservations.js");
  const { completeStripePaymentInDatabase } = await import("../src/repositories/payment-repository.js");
  const { issueAdminSession } = await import("../src/auth/admin.js");
  const { studioTransaction } = await import("../src/auth/studio-login.js");
  const db = getPool(),
    app = await buildServer(() => ({
      status: "failed", consecutiveFailures: 2, checkedAt: new Date().toISOString(),
    }));
  const headers = { authorization: "Bearer " + process.env.ADMIN_API_KEY };
  const browser = { "x-sekanae-client": "storefront", origin: "http://localhost:5173" };
  const post = (url: string, payload: object, h: Record<string, string> = {}) =>
    app.inject({ url: "/api/" + url, method: "POST", payload, headers: h });
  const get = (url: string, h: Record<string, string> = {}) => app.inject({ url: "/api/" + url, headers: h });
  const admin = (payload: object) => post("admin/operations", payload, headers);
  const email = "shopper@example.test",
    product = "p-001";
  const items = [{ productId: product, color: "Ivory", quantity: 1 }];
  const login = async (email: string) => {
    const code = await post(
      "customer/auth/request-code",
      { purpose: "create", email, firstName: "Test", lastName: "Shopper" },
      browser,
    );
    const verified = await post(
      "customer/auth/verify-code",
      { email, code: code.json().data.devCode },
      browser,
    );
    return { ...browser, cookie: String(verified.headers["set-cookie"]).split(";")[0] };
  };
  try {
    await t.test(
      "intentional launch clears on publish, notifications are separate, conditional reads work",
      async () => {
        const readiness = await app.inject({ url: "/ready" });
        assert.equal(readiness.statusCode, 200);
        assert.equal(readiness.json().storefront.status, "failed");
        assert.equal(readiness.json().status, "ready");
        await db.query("update products set active=false");
        await checkShop();
        await checkShop();
        assert.equal((await db.query("select from shop_notices where topic='empty'")).rowCount, 1);
        await db.query("insert into store_settings(key,value) values('studio_planned_hold','true')");
        await checkShop();
        const empty = await get("products");
        assert.equal(empty.json().meta.planned, true);
        assert.equal(
          (await get("products", { "if-none-match": String(empty.headers.etag) })).statusCode,
          304,
        );
        for (let i = 0; i < 2; i++) assert.equal((await post("availability", { email })).statusCode, 200);
        assert.equal((await db.query("select from shop_notices")).rowCount, 1);
        assert.equal(
          (await db.query("select from newsletter_subscribers where email=$1", [email])).rowCount,
          0,
        );
        const pause = {kind:"launchMail",id:"launch",paused:true};
        assert.equal((await admin(pause)).statusCode,403);
        const owner = await studioTransaction(c => issueAdminSession(process.env.ADMIN_LOGIN_EMAIL!,true,c));
        const ownerHeaders = {...browser,cookie:"sekanae_admin="+owner.token};
        const paused = await post("admin/operations",pause,ownerHeaders);
        assert.equal(paused.statusCode,200,paused.body);
        const waitlist = (await get("admin/operations",headers)).json().data.waitlist;
        assert.deepEqual(waitlist,{people:1,requests:1,recent:1,groups:[{collection:null,requests:1}],paused:true});
        await db.query("update products set active=true where id='p-001'");
        assert.equal((await get("products")).json().meta.planned, false);
        const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ id: "local-only" }));
        try {
          config.RESEND_API_KEY = "mock";
          await db.query("insert into shop_notices(topic,recipient,subject,message) values ('return:test',$1,'Return','Updated')",[email]);
          await deliverNotices();
          assert.equal(mock.mock.callCount(),1);
          assert.equal((await db.query("select from shop_notices where topic='launch'")).rowCount,1);
          assert.equal((await post("admin/operations",{...pause,paused:false},ownerHeaders)).statusCode,200);
          mock.mock.resetCalls();
          await Promise.all([deliverNotices(), deliverNotices()]);
          assert.equal(mock.mock.callCount(), 1);
        } finally {
          config.RESEND_API_KEY = undefined;
          mock.mock.restore();
        }
      },
    );
    await t.test("international rates stay private and cannot be ordered by name or code", async () => {
      const setup = (await get("admin/operations", headers)).json().data;
      assert.equal(setup.apiMonitoringConfigured, false);
      assert.deepEqual(setup.rates.map((r: {country: string}) => r.country), ["MT"]);
      for (const { code, name } of destinations) {
        if (code === "MT") continue;
        const saved = await admin({ kind: "rate", id: code, amount: 25, min: 3, max: 5 });
        assert.equal(saved.statusCode, 200, saved.body);
        for (const country of [code, name]) {
          assert.equal((await post("cart/quote", { country, currency: "EUR", items })).statusCode, 400);
          assert.equal((await post("orders", {
            customer: { name: "Test", email }, items, currency: "EUR",
            shippingAddress: { country, city: "Town", line1: "Street" },
          })).statusCode, 400);
        }
      }
      assert.equal((await get("admin/operations", headers)).json().data.rates.length, destinations.length);
      const rates = (await get("delivery")).json().data;
      assert.equal(rates.length, 1);
      assert.equal(rates[0].country, "MT");
      assert.equal(Number(rates[0].amount), 4.5);
    });
    await t.test("cart, quote and saved order agree below and at the Malta threshold", async () => {
      try {
        for (const [cents, shipping] of [[6499, 4.5], [6500, 0]]) {
          await db.query("update products set price_cents=$1 where id=$2", [cents, product]);
          for (const country of [undefined, "MT", "Malta", " mt "]) {
            const response = await post("cart/quote", { items, country, currency: "EUR" });
            const q = response.json().data;
            assert.equal(q.canCheckout, true);
            assert.equal(q.shipping, shipping);
            assert.equal(q.freeDeliveryThreshold, 65);
            assert.deepEqual(q.delivery, { min: 2, max: 3 });
            assert.equal(q.total, cents / 100 + shipping);
          }
          const order = await post("orders", {
            customer: { name: "Test", email }, items, currency: "EUR",
            shippingAddress: { country: "MT", city: "Valletta", line1: "Street" },
            expectedTotal: cents / 100 + shipping,
          });
          assert.equal(order.statusCode, 200, order.body);
          const id = order.json().data.id;
          const stored = await db.query("select shipping_cents from orders where id=$1", [id]);
          assert.equal(stored.rows[0].shipping_cents, shipping * 100);
          await db.query("update orders set shipping_address=jsonb_set(shipping_address,'{country}',to_jsonb('GB'::text)) where id=$1", [id]);
          assert.equal((await post("orders/" + id + "/checkout-session", { email })).statusCode, 409);
          await db.query("delete from orders where id=$1", [id]);
        }
      } finally {
        await db.query("update products set price_cents=64000 where id=$1", [product]);
      }
    });
    await t.test("delivery and colour inventory govern quotes, holds and settlement", async () => {
      const state = await get("admin/operations", headers);
      assert.equal(state.statusCode, 200, state.body);
      const stock = state.json().data.stock[0];
      const recount = {kind:"inventory",id:product,counted:6,updated:stock.updated,cost:9.99,variants:null};
      assert.equal((await admin(recount)).statusCode,200);
      assert.equal((await admin(recount)).statusCode,409);
      const revised = (await get("admin/operations",headers)).json().data.stock[0];
      assert.equal(revised.cost_cents,999);
      assert.equal(revised.available,6);
      assert.equal(revised.price_cents,64000);
      assert.equal((await admin({kind:"rate",id:"MT",amount:9,min:6,max:2})).statusCode,409);
      const save = {
        kind: "inventory",
        id: product,
        updated: revised.updated,
        variants: { Ivory: 1, Black: 3, Espresso: 0 },
        cost: 100,
      };
      const changed = await admin(save);
      assert.equal(changed.statusCode, 200, changed.body);
      assert.equal((await admin(save)).statusCode, 409);
      assert.equal((await admin({ kind: "rate", id: "MT", amount: 12, min: 2, max: 5 })).statusCode, 200);
      const cart = await post("cart/quote", { country: "Malta", currency: "EUR", items });
      assert.equal(cart.json().data.shipping, 0);
      assert.deepEqual(cart.json().data.delivery, {min:2,max:5});
      const delivery=(await get("delivery")).json().data.find((r:{country:string})=>r.country==="MT");
      assert.equal(Number(delivery.amount),12);
      assert.equal(delivery.min,cart.json().data.delivery.min);
      assert.equal(delivery.max,cart.json().data.delivery.max);
      assert.equal(
        (await post("cart/quote", { currency: "EUR", items: [...items, ...items] })).json().data.canCheckout,
        false,
      );
      assert.equal(
        (await post("availability", { email, productId: product, color: "Ivory" })).statusCode,
        409,
      );
      assert.equal(
        (await post("availability", { email, productId: product, color: "Espresso" })).statusCode,
        200,
      );
      assert.equal((await get("products")).json().data[0].variantStock.Ivory, 1);
      const create = async () => {
        const res = await post("orders", {
          customer: { name: "Client", email },
          items,
          currency: "EUR",
          shippingAddress: { country: "MT", city: "Valletta", line1: "Street" },
          expectedTotal: 640,
          checkoutKey: randomUUID(),
        });
        assert.equal(res.statusCode, 200, res.body);
        return res.json().data.id as string;
      };
      const ids = await Promise.all([create(), create()]);
      const attempts = await Promise.allSettled(ids.map((id) => reserveOrder(id, "first")));
      assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
      // Either request can win. Let the other shopper buy after the hold expires.
      const winner = ids[attempts.findIndex((a) => a.status === "fulfilled")];
      const buyer = ids[attempts.findIndex((a) => a.status === "rejected")];
      assert.equal((await get("products")).json().data[0].variantStock.Ivory, 0);
      await db.query("update inventory_holds set expires_at=now()-interval '1 second'");
      assert.equal((await get("products")).json().data[0].variantStock.Ivory, 1);
      await reserveOrder(buyer, "first");
      const { listSavedCartProductSummaries } = await import("../src/repositories/customer-cart-repository.js");
      const { availableReminderItems } = await import("../src/services/abandoned-cart-service.js");
      const saved = await listSavedCartProductSummaries([product]);
      const item = { productId: product, color: "Ivory", quantity: 1, giftWrap: false };
      assert.equal(saved.get(product)?.quantity, 3);
      assert.deepEqual(availableReminderItems([item], saved), []);
      const possible = { ...item, color: "Black", quantity: 2 };
      assert.deepEqual(availableReminderItems([possible, possible, { ...item, color: "Missing" }], saved), [possible]);
      const payment = {
        orderId: buyer,
        eventId: "test",
        eventType: "test",
        paymentReference: "mock",
        amountTotal: 64000,
        currency: "eur",
      };
      await assert.rejects(completeStripePaymentInDatabase({ ...payment, amountTotal: 0 }));
      assert.equal((await get("admin/operations", headers)).json().data.issues.length, 1);
      await completeStripePaymentInDatabase(payment);
      await completeStripePaymentInDatabase(payment);
      assert.equal((await get("admin/operations", headers)).json().data.issues.length, 0);
      const remaining = await db.query("select order_id, expires_at <= now() as expired from inventory_holds");
      assert.deepEqual(remaining.rows, [{ order_id: winner, expired: true }]);
      await checkShop();
      assert.equal((await db.query("select from inventory_holds")).rowCount, 0);
      assert.equal((await get("products")).json().data[0].stock, 3);
      const shopper = await login(email);
      const paid = (await get("customer/returns", shopper)).json().data[0];
      assert.equal(paid.order_status, "paid");
      assert.equal(paid.can_return, false);
      assert.equal((await post("customer/returns", { item: paid.id, reason: "Before shipping" }, shopper)).statusCode, 409);
      const path = "/api/admin/orders/" + buyer;
      for (const status of ["processing", "fulfilled"]) {
        const revision = (await app.inject({ url: path, headers })).json().data.revision;
        const res = await app.inject({
          url: path,
          headers,
          method: "PATCH",
          payload: {
            status,
            revision,
            ...(status === "fulfilled" ? { carrier: "Postal", tracking: "12345" } : {}),
          },
        });
        assert.equal(res.statusCode, 200, res.body);
      }
      assert.equal((await db.query("select from shop_notices where topic like 'shipment:%'")).rowCount, 1);
    });
    await t.test("cart reminders require separate consent and respect edits, opt-out and retries", async () => {
      const owner = "reminders@example.test";
      const account = await login(owner);
      const path = "customer/cart/reminders";
      const carts = await import("../src/repositories/customer-cart-repository.js");
      const eligible = async () => (await carts.listSavedCartsReadyForReminder()).find(row => row.email === owner);
      const choice = async () => (await get(path, account)).json().data.enabled;
      const save = (enabled: boolean) => post(path, { enabled }, account);
      assert.equal((await post(path,{enabled:true},browser)).statusCode,401);
      assert.equal((await post(path,{enabled:true,email},account)).statusCode,400);
      assert.equal(await choice(), false);
      await carts.replaceCustomerCartInDatabase(owner,"EUR",[{ ...items[0],color:"Black",giftWrap:false }]);
      await db.query("update saved_carts set updated_at=now()-interval '8 hours' where email=$1", [owner]);
      assert.equal(await eligible(),undefined);
      assert.equal((await save(true)).statusCode,200);
      assert.equal(await choice(),true);
      assert.equal(await eligible(),undefined);
      const ageConsent = () => db.query("update cart_reminder_suppressions set opted_in_at=now()-interval '7 hours' where email=$1",[owner]);
      await ageConsent();
      const cart = await eligible();
      assert.ok(cart);
      const token = await carts.cartReminderToken(cart);
      assert.ok(token);
      // An older unavailable cart must not consume the worker's entire batch.
      await carts.replaceCustomerCartInDatabase(email, "EUR", [{ ...items[0], giftWrap: false }]);
      await carts.setCartReminderPreference(email, true);
      await db.query("update saved_carts set updated_at=now()-interval '10 hours' where email=$1", [email]);
      await db.query("update cart_reminder_suppressions set opted_in_at=now()-interval '10 hours' where email=$1", [email]);
      assert.deepEqual((await carts.listSavedCartsReadyForReminder(1)).map(c => c.email), [owner]);
      const { sendAbandonedCartReminders } = await import("../src/services/abandoned-cart-service.js");
      const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ id: randomUUID() }));
      try {
        config.RESEND_API_KEY = "mock";
        assert.equal((await sendAbandonedCartReminders({ limit: 1 })).sent, 1);
        assert.equal((await sendAbandonedCartReminders({ limit: 1 })).checked, 0);
        assert.equal(mock.mock.callCount(), 1);
        const [, request] = mock.mock.calls[0].arguments;
        const message = JSON.parse(String(request?.body));
        assert.equal(message.to, owner);
        assert.match(message.html, /\?color=Black/);
        assert.ok(message.html.includes("unsubscribe?token=" + token));
        assert.match(new Headers(request?.headers).get("Idempotency-Key") ?? "", /^cart\/[0-9a-f]{64}$/);
      } finally {
        config.RESEND_API_KEY = undefined;
        mock.mock.restore();
        await carts.setCartReminderPreference(email, false);
        await carts.clearCustomerCartInDatabase(email);
      }
      await carts.recordCartReminderSent(cart);
      assert.equal((await carts.getCustomerCartFromDatabase(owner))?.reminderCount,1);
      assert.equal(await carts.cartReminderToken(cart),undefined);
      assert.match((await get("cart/reminders/unsubscribe?token=" + token)).body, /You are unsubscribed/);
      assert.equal(await choice(),false);
      await save(true);
      await ageConsent();
      await db.query("update saved_carts set last_reminder_sent_at=now()-interval '25 hours' where email=$1",[owner]);
      const last = await eligible();
      assert.ok(last);
      await save(false);
      assert.equal(await carts.cartReminderToken(last),undefined);
      assert.equal(await eligible(),undefined);
      assert.equal(await choice(),false);
    });
    await t.test("only purchasers see their shipments and submit moderated reviews and returns", async () => {
      const customer = await login(email),
        other = await login("another@example.test");
      const entry = (await get("customer/returns", customer)).json().data[0];
      assert.equal(entry.tracking, "12345");
      assert.equal(entry.can_return, true);
      assert.equal(entry.order_status, "fulfilled");
      await db.query("update orders set refund_state='pending' where id=$1", [entry.order_id]);
      assert.equal((await get("customer/returns", customer)).json().data[0].can_return, false);
      assert.equal((await post("customer/returns", { item: entry.id, reason: "Pending refund" }, customer)).statusCode, 409);
      await db.query("update orders set refund_state=null where id=$1", [entry.order_id]);
      assert.equal((await get("customer/returns", other)).json().data.length, 0);
      const request = { item: entry.id, reason: "Not the right size" };
      const review = { product, stars: 4, body: "Beautiful piece" };
      for (const [path, body] of [
        ["returns", request],
        ["reviews", review],
      ] as const) {
        assert.equal((await post("customer/" + path, body, other)).statusCode, 409);
        assert.equal((await post("customer/" + path, body, customer)).statusCode, 200);
        assert.equal((await post("customer/" + path, body, customer)).statusCode, 409);
      }
      assert.equal((await get("reviews/" + product)).json().data.length, 0);
      const panel = (await get("admin/operations", headers)).json().data;
      assert.equal(
        (await admin({ kind: "review", id: panel.reviews[0].id, status: "approved" })).statusCode,
        200,
      );
      assert.equal((await admin({ kind: "return", id: entry.id, status: "approved" })).statusCode, 200);
      const reviews = await get("reviews/" + product);
      assert.equal(reviews.json().data[0].stars, 4);
      assert.ok(!reviews.body.includes(email));
      await post("views", { product });
      assert.equal((await get("admin/insights", customer)).statusCode, 401);
      const report = (await get("admin/insights", headers)).json().data;
      assert.equal(report.summary.launches, 1);
      assert.equal(report.summary.converted, 1);
      assert.equal(report.summary.attempts, 2);
      assert.equal(report.interest[0].views, "1");
      assert.equal(report.markets[0].currency, "EUR");
      assert.equal(Number(report.products[0].profit), 442.37);
    });
    await t.test("passkey enrollment needs MFA and consumes even failed challenges", async () => {
      const keys = "admin/security/passkeys";
      assert.equal((await get(keys, headers)).statusCode, 403);
      const email = process.env.ADMIN_LOGIN_EMAIL!;
      await db.query("insert into studio_accounts(email,role,mfa_secret) values($1,'owner','fixture')", [
        email,
      ]);
      const actor = async (verified: boolean) => {
        const session = await studioTransaction((c) => issueAdminSession(email, verified, c));
        return { ...browser, cookie: "sekanae_admin=" + session.token };
      };
      const authenticated = await actor(true);
      const opts = await post(keys + "/options", {}, authenticated);
      assert.equal(opts.statusCode, 200, opts.body);
      const { id, options } = opts.json().data;
      assert.equal(options.authenticatorSelection.userVerification, "required");
      const bad = { id, response: { id: "invalid" }, label: "Test" };
      assert.equal((await post(keys, bad, await actor(true))).statusCode, 400);
      assert.equal((await db.query("select from studio_key_challenges")).rowCount, 1);
      assert.equal((await post(keys, bad, authenticated)).statusCode, 400);
      assert.equal((await db.query("select from studio_key_challenges")).rowCount, 0);
      assert.equal((await get(keys, authenticated)).json().data.length, 0);
    });
    await t.test("a synthetic local authenticator registers, signs in once and can be removed", async () => {
      const { isoCBOR } = await import("@simplewebauthn/server/helpers");
      const email = process.env.ADMIN_LOGIN_EMAIL!;
      const session = await studioTransaction((c) => issueAdminSession(email, true, c));
      const actor = { ...browser, cookie: "sekanae_admin=" + session.token };
      const keys = "admin/security/passkeys";
      const enroll = (await post(keys + "/options", {}, actor)).json().data;
      const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const jwk = publicKey.export({ format: "jwk" });
      const hash = (data: Buffer | string) => createHash("sha256").update(data).digest();
      const b64 = (data: Uint8Array) => Buffer.from(data).toString("base64url");
      const credential = randomBytes(32);
      const rp = hash(enroll.options.rp.id);
      const clientData = (type: string, challenge: string) =>
        Buffer.from(JSON.stringify({ type, challenge, origin: browser.origin }));
      const cose = isoCBOR.encode(
        new Map<number, number | Uint8Array>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x!, "base64url")],
          [-3, Buffer.from(jwk.y!, "base64url")],
        ]),
      );
      const data = Buffer.concat([
        rp,
        Buffer.from([0x45, 0, 0, 0, 0]),
        Buffer.alloc(16),
        Buffer.from([0, 32]),
        credential,
        cose,
      ]);
      const attestation = isoCBOR.encode(
        new Map<string, Parameters<typeof isoCBOR.encode>[0]>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", data],
        ]),
      );
      const common = {
        id: b64(credential),
        rawId: b64(credential),
        type: "public-key",
        clientExtensionResults: {},
      };
      const enrolled = await post(
        keys,
        {
          id: enroll.id,
          label: "Local fixture",
          response: {
            ...common,
            response: {
              clientDataJSON: b64(clientData("webauthn.create", enroll.options.challenge)),
              attestationObject: b64(attestation),
            },
          },
        },
        actor,
      );
      assert.equal(enrolled.statusCode, 200, enrolled.body);
      const login = await post(
        "admin/passkey/options",
        { email, password: process.env.ADMIN_PASSWORD },
        browser,
      );
      assert.equal(login.statusCode, 200, login.body);
      const challenge = login.json().data;
      const client = clientData("webauthn.get", challenge.options.challenge);
      const authData = Buffer.concat([rp, Buffer.from([5, 0, 0, 0, 1])]);
      const signature = sign("sha256", Buffer.concat([authData, hash(client)]), privateKey);
      const verify = () =>
        post(
          "admin/passkey/verify",
          {
            id: challenge.id,
            response: {
              ...common,
              response: {
                clientDataJSON: b64(client),
                authenticatorData: b64(authData),
                signature: b64(signature),
                userHandle: enroll.options.user.id,
              },
            },
          },
          browser,
        );
      const verified = await verify();
      assert.equal(verified.statusCode, 200, verified.body);
      assert.equal(verified.cookies[0].httpOnly, true);
      assert.equal((await verify()).statusCode, 401);
      assert.equal((await post(keys + "/remove", { id: common.id }, actor)).statusCode, 200);
      assert.equal((await get(keys, actor)).json().data.length, 0);
    });
  } finally {
    await app.close();
    await closePool();
  }
});
