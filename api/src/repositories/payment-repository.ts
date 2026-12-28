import { flagPayment, lockStock } from "../services/reservations.js";
import { randomUUID } from "node:crypto";
import { getPool } from "../db/pool.js";
import {
  mapOrderFromRows,
  type OrderItemRow,
  type OrderRow,
} from "./order-repository.js";
import type { Order } from "../services/order-service.js";

export type CompleteStripePaymentInput = {
  eventId: string;
  eventType: string;
  orderId: string;
  paymentReference: string;
  stripeIntent?: string;
  amountTotal: number | null;
  currency: string | null;
};

export type CompleteStripePaymentResult = {
  order?: Order;
  alreadyProcessed: boolean;
};

// A late session-create response or expiration must never undo a paid order.
export async function trackCheckoutSession(orderId: string, reference: string, expired = false) {
  await getPool().query(
    `with changed as (update orders set payment_status = $3, payment_provider = 'stripe', payment_reference = $2, updated_at = now()
       where id = $1 and status = 'pending' and payment_status in ('unpaid','requires_action','failed')
       and (not $4::boolean or payment_reference = $2) returning id)
     delete from inventory_holds where $4::boolean and order_id in(select id from changed) and attempt<>$2`,
    [orderId, reference, expired ? "failed" : "requires_action", expired],
  );
}

export async function completeStripePaymentInDatabase(input: CompleteStripePaymentInput): Promise<CompleteStripePaymentResult> {
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query("begin");

    // The event FK takes a shared lock on this order. Lock the order first so
    // concurrent browser and webhook confirmations never have to upgrade it.
    const existingOrderResult = await client.query<OrderRow>(
      `
        select *
        from orders
        where id = $1
        for update
      `,
      [input.orderId],
    );

    const existingOrder = existingOrderResult.rows[0];

    if (!existingOrder) {
      await client.query("commit");
      return { alreadyProcessed: false };
    }

    const settled = existingOrder.payment_status === "paid" || existingOrder.payment_status === "refunded";
    const differentPayment = existingOrder.stripe_intent && input.stripeIntent
      ? existingOrder.stripe_intent !== input.stripeIntent
      : existingOrder.payment_reference !== input.paymentReference;
    const extraReference = settled && differentPayment && input.amountTotal !== 0
      ? input.stripeIntent || input.paymentReference
      : null;

    if (!extraReference && (input.amountTotal !== existingOrder.total_cents || input.currency?.toUpperCase() !== existingOrder.currency)) {
      // Do not record the event or change inventory until the charged amount is reconciled.
      throw new Error("Payment amount or currency does not match the order.");
    }

    const eventResult = await client.query(
      `insert into payment_events (id, provider, event_type, order_id, extra_payment_reference)
       values ($1, 'stripe', $2, $3, $4)
       on conflict do nothing`,
      [input.eventId, input.eventType, input.orderId, extraReference],
    );

    const itemsResult = await client.query<OrderItemRow>(
      `
        select *
        from order_items
        where order_id = $1
        order by created_at asc
      `,
      [input.orderId],
    );

    if (!eventResult.rowCount || settled) {
      // Keep the original charge, stock movement and receipt. Record a separate
      // charge for manual reconciliation before acknowledging its first event.
      if (eventResult.rowCount && extraReference) {
        await flagPayment(client, input.orderId, extraReference);
      }
      await client.query("commit");
      return {
        order: mapOrderFromRows(existingOrder, itemsResult.rows),
        alreadyProcessed: true,
      };
    }

    await lockStock(client, input.orderId);
    await client.query("delete from inventory_holds where order_id=$1", [input.orderId]);
    for (const item of itemsResult.rows) {
      const inventoryResult = await client.query<{ quantity: number }>(
        `
          update inventory
          set
            variants = case when variants is null then null else jsonb_set(variants,array[$3::text],to_jsonb((variants->>$3)::int-$2::int)) end,
            quantity = quantity - $2,
            updated_at = now()
          where product_id = $1 and quantity >= $2 and (variants is null or (variants->>$3)::int >= $2)
          returning quantity
        `,
        [item.product_id, item.quantity,item.color],
      );

      if (!inventoryResult.rows[0]) {
        throw new Error(`Insufficient inventory for product ${item.product_id}.`);
      }

      await client.query(
        `
          insert into inventory_movements (id, product_id, order_id, quantity_delta, reason)
          values ($1, $2, $3, $4, $5)
        `,
        [randomUUID(), item.product_id, input.orderId, -item.quantity, "stripe_checkout_paid"],
      );
    }

    // A webhook can arrive after the shopper has started a different cart.
    // Only retire a saved cart that still matches the paid lines and predates checkout.
    const paidItems = itemsResult.rows.map(item => ({
      productId: item.product_id, color: item.color, quantity: item.quantity,
    }));
    await client.query(
      `update saved_carts
          set items = '[]'::jsonb, converted_at = now(), updated_at = now()
        where email = lower($1) and currency = $2
          and updated_at <= (select created_at from orders where id = $3)
          and jsonb_array_length(items) = jsonb_array_length($4::jsonb)
          and items @> $4::jsonb`,
      [existingOrder.customer_email, existingOrder.currency, input.orderId, JSON.stringify(paidItems)],
    );

    await client.query("update payment_issues set resolved_at=now() where order_id=$1 and resolved_at is null",[input.orderId]);
    const updatedOrderResult = await client.query<OrderRow>(
      `
        update orders
        set
          status = 'paid',
          payment_status = 'paid',
          payment_provider = 'stripe',
          payment_reference = $2,
          stripe_intent = $3,
          updated_at = now()
        where id = $1
        returning *
      `,
      [input.orderId, input.paymentReference, input.stripeIntent],
    );

    await client.query("commit");

    return {
      order: mapOrderFromRows(updatedOrderResult.rows[0], itemsResult.rows),
      alreadyProcessed: false,
    };
  } catch (error) {
    await client.query("rollback");
    await flagPayment(client, input.orderId);
    throw error;
  } finally {
    client.release();
  }
}
