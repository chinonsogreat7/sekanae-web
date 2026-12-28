import { lowStockThreshold } from "../../../packages/admin/src/workflows.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { identity, requireAdmin } from "../auth/admin.js";
import { studioTransaction } from "../auth/studio-login.js";
import { recordAuditLog } from "../repositories/audit-repository.js";
import { ok } from "../http.js";
import { getPool } from "../db/pool.js";

export async function registerAdminDashboardRoutes(app: FastifyInstance) {
  app.addHook("preValidation", requireAdmin);

  app.put("/admin/dashboard/holding-page", {
    schema: { tags: ["Admin"], summary: "Record whether the empty shop is intentional" },
  }, async (request, reply) => {
    const actor = identity(request);
    if (!actor.sessionId || actor.role !== "owner") {
      return reply.code(403).send({ error: { message: "Sign in as the owner to confirm the holding page." } });
    }
    const { planned } = z.object({ planned: z.boolean() }).strict().parse(request.body);
    const saved = await studioTransaction(async (client) => {
      if (planned) {
        // Serialize this rare decision with publication. No product visibility changes here.
        await client.query("lock table products in share mode nowait");
        const live = await client.query("select 1 from products where active and status='published' limit 1");
        if (live.rowCount) return false;
        await client.query(
          "insert into store_settings(key,value,updated_by) values ('studio_planned_hold','true',$1) on conflict (key) do nothing",
          [actor.email],
        );
      } else {
        await client.query("delete from store_settings where key='studio_planned_hold'");
      }
      await recordAuditLog({
        actorEmail: actor.email, action: "update", entityType: "settings", entityId: "studio_planned_hold",
        summary: planned ? "Marked the shop holding page as planned" : "Cleared the planned shop holding page",
      }, client);
      return true;
    });
    if (!saved) return reply.code(409).send({ error: { message: "Products are published. Refresh the shop summary." } });
    return ok({ planned });
  });

  app.get("/admin/dashboard", {
    schema: {
      tags: ["Admin"],
      summary: "Get admin dashboard metrics",
      security: [{ bearerAuth: [] }],
    },
  }, async () => {
    const pool = getPool();
    const [metricsResult, recentOrdersResult, lowInventoryResult] = await Promise.all([
      pool.query<{
        revenue: Record<string, number>;
        queues: Record<string, number>;
        catalog: Record<string, number>;
        planned_hold: boolean;
        unresolved: number;
        order_count: string;
        customer_count: string;
        low_stock_count: string;
        newsletter_count: string;
      }>(`
        with customer_emails as (
          select lower(customer_email) as email from orders
          union
          select lower(email) as email from customer_profiles
          union
          select lower(email) as email from newsletter_subscribers
        )
        select
          (select count(*)::int from payment_issues where resolved_at is null) as unresolved,
          exists(select 1 from store_settings where key='studio_planned_hold') as planned_hold,
          jsonb_build_object(
            'awaiting',(select count(*) from orders where status='paid' and payment_status='paid' and refund_state is distinct from 'pending'),
            'shipping',(select count(*) from orders where status='processing' and payment_status='paid' and refund_state is distinct from 'pending'),
            'unpaid',(select count(*) from orders where payment_status='unpaid'),
            'replies',(select count(*) from concierge_requests where status in ('open','in_progress') and reply_status <> 'replied')
          ) as queues,
          (select jsonb_build_object(
            'published',count(*) filter(where p.active and p.status='published'),
            'available',count(*) filter(where p.active and p.status='published' and i.quantity>0),
            'soldOut',count(*) filter(where p.active and p.status='published' and coalesce(i.quantity,0)<=0),
            'draft',count(*) filter(where p.active and p.status='draft'),
            'archived',count(*) filter(where not p.active)
          ) from products p left join inventory i on i.product_id=p.id) as catalog,
          coalesce((select jsonb_object_agg(currency, net / 100.0) from (
            select currency, sum(net_cents) as net from studio_paid_totals group by currency
          ) per_currency), '{}') as revenue,
          coalesce((select count(*)::text from orders), '0') as order_count,
          coalesce((select count(*)::text from customer_emails), '0') as customer_count,
          coalesce((
            select count(*)::text
            from products p
            left join inventory i on p.id = i.product_id
            where p.active = true
              and p.status = 'published'
              and coalesce(i.quantity, 0) <= ${lowStockThreshold}
          ), '0') as low_stock_count,
          coalesce((select count(*)::text from newsletter_subscribers where status = 'subscribed'), '0') as newsletter_count
      `),
      pool.query(`
        select id, customer_name, customer_email, currency, total_cents, status, payment_status, created_at
        from orders
        order by created_at desc
        limit 6
      `),
      pool.query(`
        select p.id, p.name, p.slug, p.category, coalesce(i.quantity, 0) as stock
        from products p
        left join inventory i on i.product_id = p.id
        where p.active = true
          and p.status = 'published'
          and coalesce(i.quantity, 0) <= ${lowStockThreshold}
        order by coalesce(i.quantity, 0) asc, p.name asc
        limit 8
      `),
    ]);

    const metrics = metricsResult.rows[0];

    return ok({
      metrics: {
        revenue: metrics?.revenue ?? {},
        queues: metrics.queues,
        catalog: metrics.catalog,
        plannedHold: metrics.planned_hold,
        unresolved: metrics.unresolved,
        orders: Number(metrics?.order_count ?? 0),
        customers: Number(metrics?.customer_count ?? 0),
        lowStock: Number(metrics?.low_stock_count ?? 0),
        newsletterSubscribers: Number(metrics?.newsletter_count ?? 0),
      },
      recentOrders: recentOrdersResult.rows.map((order) => ({
        id: order.id,
        customerName: order.customer_name,
        customerEmail: order.customer_email,
        currency: order.currency,
        total: Number(order.total_cents) / 100,
        status: order.status,
        paymentStatus: order.payment_status,
        createdAt: order.created_at.toISOString(),
      })),
      lowInventory: lowInventoryResult.rows.map((product) => ({
        id: product.id,
        name: product.name,
        slug: product.slug,
        category: product.category,
        stock: Number(product.stock),
      })),
    });
  });
}
