import type { PoolClient } from "pg";
import { studioTransaction } from "../auth/studio-login.js";
import { PaymentServiceError } from "./stripe-client.js";
import { queueNotice, ownerEmail } from "./notices.js";

export async function lockStock(client: PoolClient, orderId: string) {
  // All checkout and settlement paths take the order first, then stock in product ID order.
  await client.query(
    `select product_id from inventory where product_id in (select product_id from order_items where order_id=$1) order by product_id for update`,
    [orderId],
  );
}

export async function reserveOrder(orderId: string, attempt: string) {
  return studioTransaction(async (client) => {
    const {
      rows: [order],
    } = await client.query(
      "select * from orders where id=$1 and status='pending' and payment_status in ('unpaid','failed','requires_action') for update",
      [orderId],
    );
    const unavailable = () =>
      new PaymentServiceError(
        "ORDER_NOT_PAYABLE",
        "This checkout is no longer available. Refresh the cart and check stock.",
        409,
      );
    if (!order || (order.payment_reference ?? "first") !== attempt) throw unavailable();
    await lockStock(client, orderId);
    const {
      rows: [active],
    } = await client.query(
      `select extract(epoch from expires_at)::bigint as expires from inventory_holds where order_id=$1 and attempt=$2 and expires_at>now()`,
      [orderId, attempt],
    );
    if (active) return Number(active.expires);
    await client.query("delete from inventory_holds where order_id=$1", [orderId]);
    const { rows } = await client.query(
      `with lines as (select product_id,color,sum(quantity)::int units from order_items where order_id=$1 group by product_id,color)
 select l.*,p.active and p.status='published' and (exists(select from product_colors pc where pc.product_id=l.product_id and pc.color=l.color)
 or (l.color='Default' and not exists(select from product_colors pc where pc.product_id=l.product_id))) and
 a.quantity >= sum(units) over(partition by l.product_id) and (a.variants is null or (a.variants->>l.color)::int>=units) as available
 from lines l left join products p on p.id=l.product_id left join available_inventory a on a.product_id=l.product_id`,
      [orderId],
    );
    if (!rows.length || rows.some((r) => !r.available)) throw unavailable();
    const expires = Math.floor(Date.now() / 1000) + 35 * 60;
    for (const r of rows)
      await client.query(
        `insert into inventory_holds(order_id,product_id,color,quantity,expires_at,attempt) values($1,$2,$3,$4,to_timestamp($5),$6)`,
        [orderId, r.product_id, r.color, r.units, expires, attempt],
      );
    return expires;
  });
}
export async function releaseFailedAttempt(orderId: string, attempt: string, expires: number) {
  await studioTransaction(async (client) => {
    await client.query("select id from orders where id=$1 for update", [orderId]);
    await client.query(
      "delete from inventory_holds where order_id=$1 and attempt=$2 and expires_at=to_timestamp($3)",
      [orderId, attempt, expires],
    );
  });
}
export async function flagPayment(client: PoolClient, orderId: string, extraReference?: string) {
  const {
    rows: [issue],
  } = await client.query(
    `with candidate as (
       select id from orders where id=$1 and ($2 or payment_status not in ('paid','refunded')) for update
     )
     insert into payment_issues(order_id) select id from candidate
     on conflict(order_id) do update set detected_at=clock_timestamp(), resolved_at=null
       where $2 or payment_issues.resolved_at is not null
     returning detected_at`,
    [orderId, Boolean(extraReference)],
  );
  if (issue)
    await queueNotice(
      "payment:" + orderId + ":" + (extraReference ?? issue.detected_at.getTime()),
      ownerEmail(),
      extraReference ? "Additional payment needs review" : "Payment needs review",
      extraReference
        ? `Check additional Stripe payment ${extraReference} for order ${orderId}. Do not dispatch twice.`
        : "Check Stripe and Studio for order " + orderId + " before dispatch.",
      client,
    );
}
