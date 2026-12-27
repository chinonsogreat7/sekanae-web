import { findDestination } from "../../../packages/catalog/src/destinations.js";
import { getPool } from "../db/pool.js";
export async function readInsights() {
  const db = getPool();
  const [summary, markets, products, interest] = await Promise.all([
    db.query(`with recent as (select * from orders where created_at>=now()-interval '30 days'),
 buyers as (select distinct lower(customer_email) email from recent where payment_status='paid'),
 subscribers as (select * from newsletter_subscribers where status='subscribed' and consented_at>=now()-interval '30 days')
 select (select coalesce(sum(events),0) from shop_activity where event='cart' and day>=current_date-29)::int as carts,
 (select coalesce(sum(events),0) from shop_activity where event='launch' and day>=current_date-29)::int as launches,
 (select coalesce(sum(events),0) from shop_activity where event='checkout' and day>=current_date-29)::int as starts,
 count(*)::int as attempts,
 count(*) filter(where payment_status in ('paid','refunded'))::int as converted,
 count(*) filter(where created_at<now()-interval '24 hours')::int as mature,
 count(*) filter(where created_at<now()-interval '24 hours' and payment_status not in ('paid','refunded'))::int as abandoned,
 (select count(*)::int from buyers) as buyers,
 (select count(*)::int from buyers b where exists(select from orders o where lower(o.customer_email)=b.email and o.payment_status='paid' and o.created_at<now()-interval '30 days')) as returning,
 (select count(*)::int from subscribers) as subscribers,
 (select count(*)::int from subscribers s where exists(select from recent r where lower(r.customer_email)=lower(s.email) and r.created_at>=s.consented_at and payment_status='paid')) as subscribed_buyers
 from recent`),
    db.query(`select shipping_address->>'country' as country,currency,sum(total_cents-refunded_cents)/100.0 as revenue from orders
 where payment_status='paid' and created_at>=now()-interval '30 days' group by 1,2 order by 2,3 desc`),
    db.query(`with sales as (select i.product_id,i.product_name,coalesce(i.sale_collection,'Unrecorded') as collection,o.currency,i.quantity,i.unit_cost_cents,
 i.line_total_cents::numeric * (o.subtotal_cents-o.discount_cents) / greatest(o.subtotal_cents,1) *
 (o.total_cents-o.refunded_cents)/greatest(o.total_cents,1) / (case when o.tax_included then 1+o.tax_rate else 1 end) as net
 from order_items i join orders o on o.id=i.order_id where o.payment_status='paid' and o.created_at>=now()-interval '30 days')
 select collection,currency,product_name,round(sum(net)/100,2) as sales,
 case when bool_and(unit_cost_cents is not null) then round(sum(net-unit_cost_cents::numeric*quantity)/100,2) end as profit
 from sales group by grouping sets ((collection,currency),(collection,currency,product_name,product_id)) order by 1,2,3 nulls first`),
    db.query(`with units as (select i.product_id,sum(i.quantity) sold from order_items i join orders o on o.id=i.order_id where o.payment_status='paid' and o.created_at>=now()-interval '30 days' group by i.product_id)
 select p.name,coalesce((select sum(v.views) from product_views v where v.product_id=p.id and v.day>=current_date-29),0) as views,
 (select count(*) from customer_wishlist w where w.product_id=p.id) as saves,
 a.quantity,coalesce(u.sold,0) sold,ceil(a.quantity*30.0/nullif(u.sold,0)) as days
 from products p join available_inventory a on a.product_id=p.id left join units u on u.product_id=p.id where p.active order by views desc,saves desc,p.name`),
  ]);
  const byMarket = new Map<string, { country: string; currency: string; revenue: number }>();
  for (const row of markets.rows) {
    const country = findDestination(row.country ?? "")?.name ?? row.country ?? "Unknown";
    const id = JSON.stringify([country, row.currency]);
    const current = byMarket.get(id) ?? { country, currency: row.currency, revenue: 0 };
    current.revenue += Number(row.revenue);
    byMarket.set(id, current);
  }
  return {
    summary: summary.rows[0],
    markets: [...byMarket.values()],
    products: products.rows,
    interest: interest.rows,
  };
}
