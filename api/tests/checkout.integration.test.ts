import { Webhook } from "svix";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import Stripe from "stripe";
import Fastify from "fastify";

const db = process.env.CHECKOUT_TEST_DATABASE_URL;
test("checkout retries keep one order, payment session and stock movement", { skip: !db }, async (t) => {
  process.env.DATABASE_URL = db;
  process.env.NODE_ENV = "test";
  process.env.ADMIN_API_KEY = "checkout-local-test-key";
  process.env.ADMIN_LOGIN_EMAIL = "owner@example.test";
  delete process.env.RESEND_API_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  const { registerOrderRoutes } = await import("../src/routes/orders.js");
  const { registerPaymentRoutes } = await import("../src/routes/payments.js");
  const { registerStripeWebhookRoutes } = await import("../src/routes/stripe-webhook.js");
  const { registerAdminCatalogRoutes } = await import("../src/routes/admin-catalog.js");
  const { registerAdminOrderRoutes } = await import("../src/routes/admin-orders.js");
  const { registerCommerce } = await import("../src/routes/commerce.js");
  const { registerErrorHandler } = await import("../src/http.js");
  const { config } = await import("../src/config.js");
  const { getPool, closePool } = await import("../src/db/pool.js");
  const mail: {to:string;subject:string;text:string}[] = [];
  config.RESEND_API_KEY = "local-fake";
  config.ADMIN_EMAIL = "studio@example.test";
  t.mock.method(globalThis,"fetch", async (url: string, options: RequestInit) => {
    assert.equal(url,"https://api.resend.com/emails");
    mail.push(JSON.parse(String(options.body)));
    return Response.json({ id: randomUUID() });
  });
  const app = Fastify();
  registerErrorHandler(app);
  const { registerResendWebhook } = await import("../src/routes/resend-webhook.js");
  await app.register(registerResendWebhook, { prefix: "/api" });
  await app.register(registerOrderRoutes);
  await app.register(registerPaymentRoutes);
  await app.register(registerStripeWebhookRoutes);
  await app.register(registerAdminCatalogRoutes, { prefix: "/api" });
  await app.register(registerAdminOrderRoutes, { prefix: "/api" });
  await app.register(registerCommerce, { prefix: "/api" });
  const admin = (method: "GET" | "POST" | "PATCH", route: string, body?: object) =>
    app.inject({
      method, url: "/api/admin/" + route, payload: body,
      headers: { authorization: "Bearer " + process.env.ADMIN_API_KEY },
    });
  const key = randomUUID();
  const email = key + "@example.com";
  const payload = {
    checkoutKey: key, customer: { name: "Test Shopper", email },
    shippingAddress: { country: "Malta", city: "Valletta", line1: "1 Test Street" },
    currency: "EUR", expectedTotal: 640,
    notes: "Gift packaging requested for 1 × Monde Structured Top Handle (Gold).\nGift card — Congratulations!\nFrom Alex",
    items: [{ productId: "p-001", color: "#d4af37", quantity: 1 }],
  };
  const post = (url: string, body: object) => app.inject({ method: "POST", url, payload: body });
  const pool = getPool();
  const { replaceCustomerCartInDatabase, getCustomerCartFromDatabase } = await import("../src/repositories/customer-cart-repository.js");
  const { upsertCustomerProfile } = await import("../src/repositories/customer-auth-repository.js");
  try {
    await pool.query("insert into product_colors (product_id, color, sort_order) values ('p-001', '#d4af37', 10) on conflict do nothing");
    await pool.query("update inventory set quantity=1 where product_id='p-001'");
    const readProduct = async () => (await admin("GET", "products")).json().data.find(
      (product: { id: string }) => product.id === "p-001",
    );
    const draft = await readProduct();
    assert.equal(draft.stock, 1);
    assert.ok(draft.stockVersion);
    await upsertCustomerProfile({ email, firstName: "Test", lastName: "Shopper" });
    await replaceCustomerCartInDatabase(email, "EUR", [{ ...payload.items[0], giftWrap: true }]);
    const invalid = await post("/orders", { ...payload, shippingAddress: { ...payload.shippingAddress, country: "XX" } });
    assert.equal(invalid.statusCode, 400);
    const [first, second] = await Promise.all([post("/orders", payload), post("/orders", payload)]);
    assert.equal(first.statusCode, 200, first.body);
    const order = first.json().data;
    assert.equal(second.json().data.id, order.id);
    assert.equal(order.items[0].color, "#d4af37");
    assert.equal((await post("/orders", { ...payload, notes: "Changed" })).statusCode, 409);
    const url = "/orders/" + order.id + "/checkout-session";
    assert.equal((await post(url, { email })).statusCode, 503);
    assert.equal((await getCustomerCartFromDatabase(email))?.items.length, 1);
    assert.equal((await post("/orders", payload)).json().data.id, order.id);

    config.STRIPE_SECRET_KEY = "sk_test_mock_only";
    const stripe = new Stripe(config.STRIPE_SECRET_KEY);
    const sessions = Object.getPrototypeOf(stripe.checkout.sessions);
    const session = { payment_intent: "pi_" + key, amount_total: 64000, currency: "eur", id: "test_" + key, metadata: { orderId: order.id }, status: "open", payment_status: "unpaid", url: "https://example.com/test" };
    const create = t.mock.method(sessions, "create", async (input: Stripe.Checkout.SessionCreateParams, opts: Stripe.RequestOptions) => {
      const product = input.line_items?.[0]?.price_data?.product_data;
      assert.equal(product?.name, `${order.items[0].name} · Gold`);
      assert.equal(product?.metadata?.color, "#d4af37");
      assert.ok(opts.idempotencyKey?.includes(order.id));
      return session;
    });
    t.mock.method(sessions, "retrieve", async () => session);
    for (let i = 0; i < 2; i++) assert.equal((await post(url, { email })).json().data.id, session.id);
    assert.equal(create.mock.callCount(), 1);
    await t.test("only the exact checkout retry can reuse its last-unit reservation", async () => {
      const retry = await post("/orders", payload);
      assert.equal(retry.statusCode, 200, retry.body);
      assert.equal(retry.json().data.id, order.id);
      for (const change of [
        { checkoutKey: randomUUID() },
        { notes: "Changed" },
        { customer: { ...payload.customer, email: "other@example.test" } },
        { expectedTotal: 600 },
      ]) {
        assert.equal((await post("/orders", { ...payload, ...change })).statusCode, 409);
      }
      assert.equal((await pool.query("select from orders where checkout_key=$1", [key])).rowCount, 1);
      assert.equal((await pool.query("select from inventory_holds where order_id=$1", [order.id])).rowCount, 1);
    });
    const secret = "whsec_" + randomUUID();
    config.STRIPE_WEBHOOK_SECRET = secret;
    const deliver = (type: string, object: object, signingKey = secret, id = "evt_" + type) => {
      const payload = JSON.stringify({ id, object: "event", type, data: { object } });
      const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: signingKey });
      return app.inject({
        method: "POST",
        url: "/stripe/webhook",
        headers: { "content-type": "application/json", "stripe-signature": signature },
        payload,
      });
    };
    const issues = async () => (await admin("GET", "operations")).json().data.issues;
    const confirm = () => post("/checkout/confirm", { sessionId: session.id });
    assert.equal((await confirm()).json().error.code, "CHECKOUT_SESSION_NOT_PAID");
    session.status = "complete";
    session.payment_status = "paid";
    session.amount_total = 100;
    assert.equal((await confirm()).statusCode, 500);
    assert.equal((await pool.query("select 1 from inventory_movements where order_id=$1", [order.id])).rowCount, 0);
    session.amount_total = 64000;
    await t.test("concurrent signed webhook and browser confirmation settle once without a false alert", async () => {
      // Hold the row until both requests have reached FOR UPDATE. NO KEY UPDATE
      // still permits the event FK's KEY SHARE lock, reproducing the old deadlock.
      const gate = await pool.connect();
      let waiting = 0;
      let confirmations;
      try {
        await gate.query("begin");
        await gate.query("select from orders where id=$1 for no key update", [order.id]);
        confirmations = Promise.all([confirm(), deliver("checkout.session.completed", session, secret, "evt_Confirmed")]);
        const until = Date.now() + 5000;
        while (waiting < 2 && Date.now() < until) {
          const locks = await pool.query(
            `select pid from pg_stat_activity where datname=current_database()
               and wait_event_type='Lock' and query ilike '%from orders%for update%'`,
          );
          waiting = locks.rowCount ?? 0;
          if (waiting < 2) await new Promise((done) => setTimeout(done, 10));
        }
      } finally {
        await gate.query("rollback");
        gate.release();
      }
      const [receipt, webhook] = await confirmations;
      assert.equal(waiting, 2);
      assert.equal(receipt.statusCode, 200, receipt.body);
      assert.equal(webhook.statusCode, 200, webhook.body);
      assert.equal((await pool.query("select from payment_events where order_id=$1", [order.id])).rowCount, 2);
      assert.equal((await pool.query("select from inventory_movements where order_id=$1", [order.id])).rowCount, 1);
      assert.deepEqual(await issues(), []);
    });
    const receipts = await Promise.all([confirm(), confirm()]);
    for (const receipt of receipts) {
      assert.equal(receipt.statusCode, 200, receipt.body);
      assert.deepEqual(Object.keys(receipt.json().data).sort(), ["currency", "id", "paymentStatus", "total"]);
      assert.equal(receipt.json().data.paymentStatus, "paid");
      assert.equal(receipt.json().data.id, order.id);
    }
    assert.equal((await getCustomerCartFromDatabase(email))?.items.length, 0);
    await t.test("order and paid emails are submitted once per recipient and gift details reach Studio", async () => {
      const events=await pool.query("select template,status from email_events where order_id=$1 order by template",[order.id]);
      assert.deepEqual(events.rows,["admin_order_created","admin_order_paid","customer_order_received","customer_payment_confirmed"].map(template=>({template,status:"sent"})));
      assert.equal(mail.filter(m=>m.to===email).length,2);
      assert.equal(mail.filter(m=>m.to===config.ADMIN_EMAIL).length,2);
      assert.ok(mail.some(m=>m.to===email && m.text.includes("Your payment is confirmed.")));
      assert.equal((await pool.query("select notes from orders where id=$1",[order.id])).rows[0].notes,payload.notes);
    });
    await t.test("owner evidence separates browser returns, Stripe events and provider acceptance", async () => {
      const route = "orders/" + order.id;
      assert.equal((await app.inject({ url: "/api/admin/" + route })).statusCode, 401);
      const result = await admin("GET", route);
      assert.equal(result.statusCode, 200, result.body);
      const evidence = result.json().data.evidence;
      assert.equal(evidence.browserReturn, true);
      assert.deepEqual(evidence.webhooks.map((w: {id:string}) => w.id), ["evt_Confirmed"]);
      assert.equal(evidence.webhooks[0].type, "checkout.session.completed");
      assert.equal(evidence.confirmations.length, 1);
      assert.equal(evidence.confirmations[0].status, "sent");
      assert.equal(evidence.confirmations[0].providerIdPresent, true);
      assert.ok(!JSON.stringify(evidence).includes(email));
      assert.ok(!JSON.stringify(evidence).includes(session.id));
      assert.equal(mail.length, 4);
    });
    await t.test("the paid order receives one matching signed delivery event even after replay", async () => {
      const { rows: [receipt] } = await pool.query(
        "select provider_message_id from email_events where order_id=$1 and template='customer_payment_confirmed'", [order.id],
      );
      const secret = "whsec_" + randomBytes(32).toString("base64");
      config.RESEND_WEBHOOK_SECRET = secret;
      const id = randomUUID();
      const stamp = new Date();
      const body = JSON.stringify({
        type: "email.delivered", created_at: stamp.toISOString(), data: { email_id: receipt.provider_message_id },
      });
      const notify = () => app.inject({ method: "POST", url: "/api/resend/webhook", payload: body,
        headers: { "content-type": "application/json", "svix-id": id,
          "svix-timestamp": String(Math.floor(stamp.getTime() / 1000)), "svix-signature": new Webhook(secret).sign(id, stamp, body) },
      });
      for (const response of await Promise.all([notify(), notify()])) assert.equal(response.statusCode, 200);
      const evidence = (await admin("GET", "orders/" + order.id)).json().data.evidence;
      assert.equal(evidence.confirmations.length, 1);
      assert.equal(evidence.confirmations[0].outcome, "delivered");
      assert.equal(evidence.webhooks[0].id, "evt_Confirmed");
      assert.equal(mail.length, 4);
    });
    await t.test("an extra charge, browser return and failed mail cannot verify the original webhook or receipt", async () => {
      const testId = randomUUID();
      await pool.query(`insert into orders(id,customer_email,customer_name,currency,subtotal_cents,total_cents,
        status,payment_status,shipping_address,payment_provider)
        values($1,'sample@example.test','Sample','EUR',1000,1000,'paid','paid',$2,'stripe')`,
        [testId, JSON.stringify(payload.shippingAddress)]);
      await pool.query(`insert into payment_events(id,order_id,event_type,extra_payment_reference) values
        ('checkout-session:cs_test_private',$1,'checkout.session.success_return',null),
        ('evt_Extra',$1,'checkout.session.completed','pi_extra'),
        ('evt_Unrelated',$1,'checkout.session.expired',null)`, [testId]);
      await pool.query(`insert into email_events(id,order_id,recipient,subject,template,status,error_message,provider_message_id)
        values($1,$2,'Sample@example.test','Example','customer_payment_confirmed','failed','private failure',null),
              ($3,$2,'other@example.test','Example','customer_payment_confirmed','sent',null,'private-message')`,
        [randomUUID(), testId, randomUUID()]);
      const evidence = (await admin("GET", "orders/" + testId)).json().data.evidence;
      assert.deepEqual(evidence.webhooks, []);
      assert.equal(evidence.browserReturn, true);
      assert.equal(evidence.confirmations.length, 1);
      assert.equal(evidence.confirmations[0].status, "failed");
      assert.equal(evidence.confirmations[0].providerIdPresent, false);
      assert.doesNotMatch(JSON.stringify(evidence), /private|example\.test|evt_/);
    });
    await t.test("an asynchronous Stripe event is distinguishable and does not resend confirmation", async () => {
      const type = "checkout.session.async_payment_succeeded";
      const event = await deliver(type, session, secret, "evt_Async");
      assert.equal(event.statusCode, 200, event.body);
      const evidence = (await admin("GET", "orders/" + order.id)).json().data.evidence;
      assert.ok(evidence.webhooks.some((w: {id: string; type: string}) => w.id === "evt_Async" && w.type === type));
      assert.equal(evidence.confirmations.length, 1);
      assert.equal(mail.length, 4);
    });
    await replaceCustomerCartInDatabase(email, "EUR", [{ ...payload.items[0], giftWrap: false, color: "Espresso" }]);
    // A delayed expiry webhook must not cancel an already paid order or clear a fresh cart.
    const expired = await deliver("checkout.session.expired", session, secret, "evt_ExpiredLate");
    assert.equal(expired.statusCode, 200, expired.body);
    assert.equal((await confirm()).json().data.paymentStatus, "paid");
    assert.equal((await pool.query("select * from inventory_movements where order_id=$1", [order.id])).rowCount, 1);
    assert.equal((await post(url, { email })).statusCode, 409);
    assert.equal((await getCustomerCartFromDatabase(email))?.items[0].color, "Espresso");

    await t.test("a stale Studio product save or stock patch cannot restore a sold unit", async () => {
      const sold = await readProduct();
      assert.equal(sold.stock, 0);
      assert.notEqual(sold.stockVersion, draft.stockVersion);
      const stale = await admin("POST", "products", { ...draft, description: "Older description" });
      assert.equal(stale.statusCode, 409, stale.body);
      const patch = (stockVersion?: string) =>
        admin("PATCH", "products/p-001/inventory", { quantity: 1, stockVersion });
      assert.equal((await patch(draft.stockVersion)).statusCode, 409);
      assert.equal((await patch()).statusCode, 409);
      assert.deepEqual(await readProduct(), sold);
      const fresh = await admin("POST", "products", { ...sold, description: "Updated description" });
      assert.equal(fresh.statusCode, 200, fresh.body);
      assert.equal(fresh.json().data.stock, 0);
      const restock = await patch(fresh.json().data.stockVersion);
      assert.equal(restock.statusCode, 200, restock.body);
      assert.equal(restock.json().data.stock, 1);
    });

    await t.test("a second charge alerts Studio once without changing the original payment", async () => {
      const extra = { ...session, id: "cs_extra", payment_intent: "pi_extra" };
      const report = (object: object) => deliver("checkout.session.completed", object, secret, randomUUID());
      assert.equal((await report(session)).statusCode, 200);
      assert.deepEqual(await issues(), []);
      for (const event of [extra, extra, session]) assert.equal((await report(event)).statusCode, 200);
      assert.deepEqual(await issues(), [{ order_id: order.id, extra_payments: ["pi_extra"] }]);
      const original = await pool.query("select payment_reference, stripe_intent from orders where id=$1", [order.id]);
      assert.deepEqual(original.rows[0], { payment_reference: session.id, stripe_intent: session.payment_intent });
      const notice = await pool.query("select from shop_notices where topic=$1", ["payment:" + order.id + ":pi_extra"]);
      assert.equal(notice.rowCount, 1);
      assert.equal((await admin("POST", "operations", { kind: "resolve", id: order.id })).statusCode, 200);
      assert.equal((await report(extra)).statusCode, 200);
      assert.deepEqual(await issues(), []);
    });

    await t.test("signed Stripe events reconcile refunds once without a second stock movement", async (t) => {
      const { getStudioOrder } = await import("../src/repositories/studio-order-repository.js");
      const read = () => getStudioOrder(order.id);
      const intent = session.payment_intent;
      assert.equal((await read())?.stripeIntent, intent);
      assert.equal((await deliver("checkout.session.completed", session)).statusCode, 200);

      const refund = { payment_intent: intent, amount: 16000, currency: "eur", status: "succeeded" };
      const refunds = [refund];
      const list = t.mock.method(Object.getPrototypeOf(stripe.refunds), "list", (params: Stripe.RefundListParams) => {
        assert.equal(params.payment_intent, intent);
        return refunds;
      });
      assert.equal((await deliver("refund.updated", refund, "wrong-secret")).statusCode, 400);
      assert.equal(list.mock.callCount(), 0);
      assert.equal((await deliver("refund.updated", refund)).statusCode, 200);
      const partial = await read();
      assert.equal(partial?.refunded, 160);
      assert.equal(partial?.paymentStatus, "paid");
      assert.equal((await deliver("refund.updated", refund)).statusCode, 200);
      assert.equal((await read())?.revision, partial?.revision);

      refunds.push({ ...refund, amount: session.amount_total - refund.amount });
      assert.equal((await deliver("charge.refunded", { payment_intent: intent })).statusCode, 200);
      assert.equal((await read())?.paymentStatus, "refunded");
      assert.equal((await deliver("checkout.session.async_payment_succeeded", {
        ...session, id: "cs_later", payment_intent: "pi_later", amount_total: 65000,
      })).statusCode, 200);
      assert.ok((await issues())[0].extra_payments.includes("pi_later"));
      assert.equal((await deliver("checkout.session.completed", session)).statusCode, 200);
      assert.equal((await read())?.paymentStatus, "refunded");
      assert.equal((await pool.query("select 1 from inventory_movements where order_id=$1", [order.id])).rowCount, 1);
    });
  } finally {
    await app.close();
    await closePool();
  }
});
