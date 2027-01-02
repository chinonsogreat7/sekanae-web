import { getStoreSettings } from "../services/settings-service.js";
import { config } from "../config.js";
import { readInsights } from "../services/insights.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPool, hasDatabase } from "../db/pool.js";
import { ok } from "../http.js";
import { requireAdmin, identity } from "../auth/admin.js";
import { studioTransaction } from "../auth/studio-login.js";
import { recordAuditLog } from "../repositories/audit-repository.js";
import { cartReminderPreference, setCartReminderPreference } from "../repositories/customer-cart-repository.js";
import { customerEmailFromRequest } from "./customer-wishlist.js";
import { queueNotice, ownerEmail } from "../services/notices.js";
import { acceptsDelivery, destinations } from "../../../packages/catalog/src/destinations.js";

const id = z.string().min(1).max(200);
const decision = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("launchMail"), id: z.literal("launch"), paused: z.boolean() }),
  z.object({
    kind: z.literal("inventory"),
    id,
    updated: z.string(),
    cost: z.number().min(0).max(100000).multipleOf(0.01).nullable(),
    counted: z.number().int().min(0).max(2147483647).optional(),
    variants: z.record(z.string().max(120), z.number().int().min(0).max(1000000)).nullable(),
  }),
  z.object({ kind: z.literal("resolve"), id }),
  z.object({ kind: z.literal("review"), id: z.string().uuid(), status: z.enum(["approved", "rejected"]) }),
  z.object({ kind: z.literal("return"), id, status: z.enum(["approved", "declined", "received"]) }),
  z.object({
    kind: z.literal("rate"),
    id: id.refine((code) => destinations.some((d) => d.code === code)),
    amount: z.number().min(0).max(100000).multipleOf(0.01),
    min: z.number().int().positive().max(365),
    max: z.number().int().positive().max(365),
  }),
]);
async function rates() {
  return hasDatabase()
    ? (
        await getPool().query(
          "select country,amount_cents/100.0 as amount,min_days as min,max_days as max from shipping_rates order by country",
        )
      ).rows
    : [];
}

export async function registerCommerce(app: FastifyInstance) {
  app.get("/admin/insights", { preValidation: requireAdmin }, async () => ok(await readInsights()));
  app.post("/activity", async (req) => {
    const { event } = z
      .object({ event: z.enum(["cart", "checkout"]) })
      .strict()
      .parse(req.body);
    if (hasDatabase())
      await getPool().query(
        "insert into shop_activity(event) values($1) on conflict(day,event) do update set events=shop_activity.events+1",
        [event],
      );
    return ok({ saved: true });
  });
  app.post("/views", async (req) => {
    const { product } = z.object({ product: id }).parse(req.body);
    if (hasDatabase())
      await getPool().query(
        `insert into product_views(product_id) select id from products where id=$1 and active and status='published' on conflict(day,product_id) do update set views=product_views.views+1`,
        [product],
      );
    return ok({ saved: true });
  });
  app.get("/delivery", async () => ok((await rates()).filter((r: { country: string }) => acceptsDelivery(r.country))));
  app.get("/reviews/:product", async (req) => {
    const { product } = z.object({ product: id }).parse(req.params);
    if (!hasDatabase()) return ok([]);
    return ok(
      (
        await getPool().query(
          `select r.stars,r.body,avg(r.stars) over() as average,count(*) over() as total from product_reviews r join products p on p.id=r.product_id
 where r.product_id=$1 and r.status='approved' and p.active and p.status='published' order by r.created_at desc limit 20`,
          [product],
        )
      ).rows,
    );
  });
  app.post("/customer/reviews", async (req, reply) => {
    const email = await customerEmailFromRequest(req);
    const { product, stars, body } = z
      .object({
        product: id,
        stars: z.number().int().min(1).max(5),
        body: z.string().trim().min(3).max(1000),
      })
      .parse(req.body);
    const result = await getPool().query(
      `insert into product_reviews(product_id,email,stars,body)
 select $1,lower($2),$3,$4 where exists(select from order_items i join orders o on i.order_id=o.id
 where lower(o.customer_email)=lower($2) and o.payment_status='paid' and o.status='fulfilled' and i.product_id=$1)
 on conflict do nothing`,
      [product, email, stars, body],
    );
    if (!result.rowCount)
      return reply.code(409).send({ error: { message: "One review per purchased piece." } });
    return ok({ saved: true });
  });
  app.get("/customer/cart/reminders", async req => {
    const email = await customerEmailFromRequest(req);
    return ok({ enabled: await cartReminderPreference(email) });
  });
  app.post("/customer/cart/reminders", async req => {
    const email = await customerEmailFromRequest(req);
    const { enabled } = z.strictObject({ enabled: z.boolean() }).parse(req.body);
    await setCartReminderPreference(email, enabled);
    return ok({ enabled });
  });
  app.get("/customer/returns", async (req) => {
    const email = await customerEmailFromRequest(req);
    return ok(
      (
        await getPool().query(
          `select i.id,i.order_id,i.product_name,i.color,i.quantity,o.carrier,o.tracking,r.status,
 o.status as order_status,o.created_at as ordered_at,o.refund_state='pending' as refund_pending,
 (o.status='fulfilled' and o.payment_status='paid' and o.refund_state is distinct from 'pending' and r.item_id is null) as can_return
 from orders o join order_items i on i.order_id=o.id left join shop_returns r on r.item_id=i.id
 where lower(o.customer_email)=lower($1) and (o.payment_status in ('paid','refunded') or r.item_id is not null)
 order by o.created_at desc`,
          [email],
        )
      ).rows,
    );
  });
  app.post("/customer/returns", async (req, reply) => {
    const email = await customerEmailFromRequest(req);
    const { item, reason } = z
      .object({ item: id, reason: z.string().trim().min(3).max(600) })
      .parse(req.body);
    const saved = await studioTransaction(async (client) => {
      const result = await client.query(
        `insert into shop_returns(item_id,reason) select i.id,$3 from orders o join order_items i on i.order_id=o.id where i.id=$1 and lower(o.customer_email)=lower($2) and o.status='fulfilled' and o.payment_status='paid' and o.refund_state is distinct from 'pending' on conflict do nothing`,
        [item, email, reason],
      );
      if (result.rowCount)
        await queueNotice(
          "return:" + item,
          ownerEmail(),
          "Return requested",
          "Review the new request in Studio.",
          client,
        );
      return !!result.rowCount;
    });
    if (!saved) return reply.code(409).send({ error: { message: "Return unavailable." } });
    return ok({ saved });
  });
  app.get("/admin/operations", { preValidation: requireAdmin }, async () => {
    const db = getPool();
    const settings = await getStoreSettings();
    return ok({
      includedTax: settings.vatIncluded ? settings.vatRate : 0,
      defaultFee: settings.defaultShippingAmount,
      apiMonitoringConfigured: Boolean(config.SENTRY_DSN),
      issues: (
        await db.query(`select i.order_id, array(
          select e.extra_payment_reference from payment_events e
          where e.order_id = i.order_id and e.extra_payment_reference is not null order by e.processed_at
        ) as extra_payments from payment_issues i where i.resolved_at is null order by i.detected_at`)
      ).rows,
      stock: (
        await db.query(`select p.id,p.name,p.sku,p.price_cents,p.status,i.quantity,a.quantity as available,i.variants,i.updated_at::text as updated,p.cost_cents,
 array(select color from product_colors where product_id=p.id order by sort_order) colors from inventory i join products p on p.id=i.product_id join available_inventory a on a.product_id=p.id where p.active order by p.name`)
      ).rows,
      rates: await rates(),
      reviews: (
        await db.query(
          `select r.id,p.name,r.stars,r.body from product_reviews r join products p on p.id=r.product_id where r.status='pending' order by r.created_at limit 50`,
        )
      ).rows,
      returns: (
        await db.query(
          `select i.id,i.order_id,i.product_name,i.color,r.reason,r.status from shop_returns r join order_items i on i.id=r.item_id where r.status in ('requested','approved') order by r.created_at limit 50`,
        )
      ).rows,
      waitlist: (
        await db.query(`
        select count(*)::int as requests, count(distinct recipient)::int as people,
          count(*) filter(where created_at >= now()-interval '7 days')::int as recent,
          exists(select from store_settings where key='launch_mail_paused') as paused,
          coalesce((select json_agg(g order by g.requests desc, g.collection nulls first) from (
            select collection, count(*)::int as requests from shop_notices
            where sent_at is null and (topic='launch' or collection is not null)
            group by collection
          ) g),'[]'::json) as groups
        from shop_notices where sent_at is null and (topic='launch' or collection is not null)
      `)
      ).rows[0],
    });
  });
  app.post("/admin/operations", { preValidation: requireAdmin }, async (req, reply) => {
    const data = decision.parse(req.body);
    if (data.kind === "launchMail" && (!identity(req).sessionId || identity(req).role !== "owner")) {
      return reply.code(403).send({ error: { message: "Sign in as the owner to change launch emails." } });
    }
    const saved = await studioTransaction(async (client) => {
      let adjustment: { before: number; after: number } | undefined;
      if (data.kind === "launchMail") {
        if (data.paused) {
          await client.query(
            "insert into store_settings(key,value,updated_by) values('launch_mail_paused','true',$1) on conflict(key) do nothing",
            [identity(req).email],
          );
        } else {
          await client.query("delete from store_settings where key='launch_mail_paused'");
        }
      } else if (data.kind === "inventory") {
        if (
          !(await client.query("select id from products where id=$1 and active for update", [data.id]))
            .rowCount
        )
          return false;
        const {
          rows: [row],
        } = await client.query(
          "select quantity,updated_at::text as updated from inventory where product_id=$1 for update",
          [data.id],
        );
        if (!row || row.updated !== data.updated) return false;
        const values = data.variants && Object.values(data.variants);
        if (values && !values.length) return false;
        if (values && data.counted !== undefined) return false;
        const total = values ? values.reduce((a, b) => a + b, 0) : (data.counted ?? row.quantity);
        if (total > 2147483647) return false;
        adjustment = { before: row.quantity, after: total };
        await client.query("update products set cost_cents=$2 where id=$1", [
          data.id,
          data.cost === null ? null : Math.round(data.cost * 100),
        ]);
        try {
          await client.query(
            "update inventory set variants=$2,quantity=$3,updated_at=clock_timestamp() where product_id=$1",
            [data.id, data.variants, total],
          );
        } catch (error) {
          if ((error as { code: string }).code === "P0001")
            throw Object.assign(new Error("Check colour allocations and outstanding reservations."), {
              statusCode: 409,
            });
          throw error;
        }
      } else if (data.kind === "resolve") {
        if (
          !(
            await client.query(
              "update payment_issues set resolved_at=now() where order_id=$1 and resolved_at is null",
              [data.id],
            )
          ).rowCount
        )
          return false;
      } else if (data.kind === "rate") {
        if (data.max < data.min) return false;
        await client.query(
          `insert into shipping_rates(country,amount_cents,min_days,max_days) values($1,$2,$3,$4) on conflict(country) do update set amount_cents=$2,min_days=$3,max_days=$4`,
          [data.id, Math.round(data.amount * 100), data.min, data.max],
        );
      } else if (data.kind === "review") {
        if (
          !(
            await client.query("update product_reviews set status=$2 where id=$1 and status='pending'", [
              data.id,
              data.status,
            ])
          ).rowCount
        )
          return false;
      } else {
        const result = await client.query(
          `update shop_returns r set status=$2 from order_items i join orders o on i.order_id=o.id
 where r.item_id=i.id and i.id=$1 and r.status=case when $2='received' then 'approved' else 'requested' end returning o.customer_email,i.product_name`,
          [data.id, data.status],
        );
        if (!result.rowCount) return false;
        await queueNotice(
          "return:" + data.id + ":" + data.status,
          result.rows[0].customer_email,
          "Update on your return",
          result.rows[0].product_name + " — " + data.status + ". Contact Client Care for more information.",
          client,
        );
      }
      await recordAuditLog(
        {
          actorEmail: identity(req).email,
          action: "update",
          entityType: "settings",
          entityId: data.id,
          metadata: adjustment,
          summary:
            data.kind === "launchMail"
              ? (data.paused ? "Paused" : "Resumed") + " launch and collection emails"
              : "Updated " + data.kind + " " + ("status" in data ? data.status : data.id),
        },
        client,
      );
      return true;
    });
    if (!saved) return reply.code(409).send({ error: { message: "Check the values and refresh." } });
    return ok({ saved });
  });
}
