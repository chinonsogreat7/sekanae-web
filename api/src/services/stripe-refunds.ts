import { getPool } from "../db/pool.js";
import { getStudioOrder, type StudioOrder } from "../repositories/studio-order-repository.js";
import { recordAuditLog } from "../repositories/audit-repository.js";
import { getStripe } from "./stripe-client.js";

// Fetch all pages. A webhook can be repeated or arrive out of order.
export async function syncOrderRefunds(order: StudioOrder, actorEmail?: string, stripe = getStripe()) {
  let intent = order.stripeIntent;
  if (!intent) {
    const session = await stripe.checkout.sessions.retrieve(order.paymentReference!);
    if (
      (session.metadata?.orderId ?? session.client_reference_id) !== order.id ||
      session.amount_total !== Math.round(order.total * 100) ||
      session.currency?.toUpperCase() !== order.currency ||
      session.payment_status !== "paid"
    ) {
      throw new Error("Stripe session mismatch");
    }
    intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  }
  if (!intent) throw new Error("No Stripe payment intent");
  let confirmed = 0;
  let pending = false;
  let failed = false;
  for await (const refund of stripe.refunds.list({ payment_intent: intent, limit: 100 })) {
    if (refund.currency.toUpperCase() !== order.currency) throw new Error("Refund currency mismatch");
    if (refund.status === "succeeded") confirmed += refund.amount;
    else if (refund.status === "failed" || refund.status === "canceled") failed = true;
    else pending = true;
  }
  const total = Math.round(order.total * 100);
  if (
    confirmed > total ||
    confirmed < Math.round(order.refunded * 100) ||
    (order.paymentStatus === "refunded" && confirmed !== total)
  )
    throw new Error("Refund mismatch");
  const full = confirmed > 0 && total === confirmed;
  const state = full ? "succeeded" : pending ? "pending" : failed ? "failed" : confirmed ? "partial" : null;
  if (
    intent === order.stripeIntent &&
    state === (order.refundState ?? null) &&
    confirmed === Math.round(order.refunded * 100)
  )
    return;
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await client.query(
      `update orders set stripe_intent=$3, refunded_cents=$4, refund_state=$5,
        payment_status=case when $6 then 'refunded' else payment_status end, updated_at=now()
        where id=$1 and revision=$2 and payment_provider='stripe' and payment_status in ('paid','refunded')`,
      [order.id, order.revision, intent, confirmed, state, full],
    );
    if (!result.rowCount) throw new Error("Retry on a fresh order");
    await recordAuditLog(
      {
        actorEmail,
        action: "update",
        entityType: "order",
        entityId: order.id,
        summary: "Verified payment with Stripe",
        metadata: { confirmedCents: confirmed, currency: order.currency, state },
      },
      client,
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function syncIntentRefunds(intent: string) {
  const { rows } = await getPool().query("select id from orders where stripe_intent=$1", [intent]);
  if (!rows.length) return;
  const order = await getStudioOrder(rows[0].id);
  if (order) await syncOrderRefunds(order);
}
