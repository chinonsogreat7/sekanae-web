import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import Stripe from "stripe";
import Fastify from "fastify";

const db = process.env.CHECKOUT_TEST_DATABASE_URL;
test("checkout retries keep one order, payment session and stock movement", { skip: !db }, async (t) => {
  process.env.DATABASE_URL = db;
  process.env.NODE_ENV = "test";
  delete process.env.RESEND_API_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  const { registerOrderRoutes } = await import("../src/routes/orders.js");
  const { registerPaymentRoutes } = await import("../src/routes/payments.js");
  const { registerStripeWebhookRoutes } = await import("../src/routes/stripe-webhook.js");
  const { registerErrorHandler } = await import("../src/http.js");
  const { config } = await import("../src/config.js");
  const { getPool, closePool } = await import("../src/db/pool.js");
  const app = Fastify();
  registerErrorHandler(app);
  await app.register(registerOrderRoutes);
  await app.register(registerPaymentRoutes);
  await app.register(registerStripeWebhookRoutes);
  const key = randomUUID();
  const email = key + "@example.com";
  const payload = {
    checkoutKey: key, customer: { name: "Test Shopper", email },
    shippingAddress: { country: "Malta", city: "Valletta", line1: "1 Test Street" },
    currency: "EUR", expectedTotal: 640,
    items: [{ productId: "p-001", color: "Ivory", quantity: 1 }],
  };
  const post = (url: string, body: object) => app.inject({ method: "POST", url, payload: body });
  const pool = getPool();
  const { replaceCustomerCartInDatabase, getCustomerCartFromDatabase } = await import("../src/repositories/customer-cart-repository.js");
  const { upsertCustomerProfile } = await import("../src/repositories/customer-auth-repository.js");
  try {
    await upsertCustomerProfile({ email, firstName: "Test", lastName: "Shopper" });
    await replaceCustomerCartInDatabase(email, "EUR", [{ ...payload.items[0], giftWrap: true }]);
    const invalid = await post("/orders", { ...payload, shippingAddress: { ...payload.shippingAddress, country: "XX" } });
    assert.equal(invalid.statusCode, 400);
    const [first, second] = await Promise.all([post("/orders", payload), post("/orders", payload)]);
    assert.equal(first.statusCode, 200, first.body);
    const order = first.json().data;
    assert.equal(second.json().data.id, order.id);
    assert.equal(order.items[0].color, "Ivory");
    assert.equal((await post("/orders", { ...payload, notes: "Changed" })).statusCode, 409);
    const url = "/orders/" + order.id + "/checkout-session";
    assert.equal((await post(url, { email })).statusCode, 503);
    assert.equal((await getCustomerCartFromDatabase(email))?.items.length, 1);
    assert.equal((await post("/orders", payload)).json().data.id, order.id);

    config.STRIPE_SECRET_KEY = "sk_test_mock_only";
    const stripe = new Stripe(config.STRIPE_SECRET_KEY);
    const sessions = Object.getPrototypeOf(stripe.checkout.sessions);
    const session = { payment_intent: "pi_" + key, amount_total: 64000, currency: "eur", id: "test_" + key, metadata: { orderId: order.id }, status: "open", payment_status: "unpaid", url: "https://example.com/test" };
    const create = t.mock.method(sessions, "create", async (_: unknown, opts: Stripe.RequestOptions) => {
      assert.ok(opts.idempotencyKey?.includes(order.id));
      return session;
    });
    t.mock.method(sessions, "retrieve", async () => session);
    for (let i = 0; i < 2; i++) assert.equal((await post(url, { email })).json().data.id, session.id);
    assert.equal(create.mock.callCount(), 1);
    const confirm = () => post("/checkout/confirm", { sessionId: session.id });
    assert.equal((await confirm()).json().error.code, "CHECKOUT_SESSION_NOT_PAID");
    session.status = "complete";
    session.payment_status = "paid";
    session.amount_total = 100;
    assert.equal((await confirm()).statusCode, 500);
    assert.equal((await pool.query("select 1 from inventory_movements where order_id=$1", [order.id])).rowCount, 0);
    session.amount_total = 64000;
    const receipts = await Promise.all([confirm(), confirm()]);
    for (const receipt of receipts) {
      assert.equal(receipt.statusCode, 200, receipt.body);
      assert.deepEqual(Object.keys(receipt.json().data).sort(), ["currency", "id", "paymentStatus", "total"]);
      assert.equal(receipt.json().data.paymentStatus, "paid");
      assert.equal(receipt.json().data.id, order.id);
    }
    assert.equal((await getCustomerCartFromDatabase(email))?.items.length, 0);
    await replaceCustomerCartInDatabase(email, "EUR", [{ ...payload.items[0], giftWrap: false, color: "Espresso" }]);
    const { trackCheckoutSession } = await import("../src/repositories/payment-repository.js");
    await trackCheckoutSession(order.id, session.id, true);
    assert.equal((await confirm()).json().data.paymentStatus, "paid");
    assert.equal((await pool.query("select * from inventory_movements where order_id=$1", [order.id])).rowCount, 1);
    assert.equal((await post(url, { email })).statusCode, 409);
    assert.equal((await getCustomerCartFromDatabase(email))?.items[0].color, "Espresso");

    await t.test("signed Stripe events reconcile refunds once without a second stock movement", async (t) => {
      const secret = "whsec_" + randomUUID();
      config.STRIPE_WEBHOOK_SECRET = secret;
      const deliver = (type: string, object: object, signingKey = secret) => {
        const payload = JSON.stringify({ id: "evt_" + type, object: "event", type, data: { object } });
        const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: signingKey });
        return app.inject({
          method: "POST",
          url: "/stripe/webhook",
          headers: { "content-type": "application/json", "stripe-signature": signature },
          payload,
        });
      };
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
      assert.equal((await deliver("checkout.session.completed", session)).statusCode, 200);
      assert.equal((await read())?.paymentStatus, "refunded");
      assert.equal((await pool.query("select 1 from inventory_movements where order_id=$1", [order.id])).rowCount, 1);
    });
  } finally {
    await app.close();
    await closePool();
  }
});
