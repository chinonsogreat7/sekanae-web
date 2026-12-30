import { productPath } from "../../../packages/catalog/src/product-search.js";
import type { PoolClient } from "pg";
import { config } from "../config.js";
import { getPool } from "../db/pool.js";
import { sendEmail, baseEmailHtml, escapeHtml } from "./email-service.js";

export const ownerEmail = () => config.ADMIN_EMAIL ?? config.ADMIN_LOGIN_EMAIL;
export async function queueNotice(
  topic: string,
  recipient: string | undefined,
  subject: string,
  message: string,
  client: Pick<PoolClient, "query"> = getPool(),
) {
  if (recipient)
    await client.query(
      "insert into shop_notices(topic,recipient,subject,message) values($1,$2,$3,$4) on conflict do nothing",
      [topic, recipient, subject, message],
    );
}

export async function checkShop() {
  const db = getPool();
  await db.query("delete from studio_key_challenges where expires_at<=now()");
  await db.query("delete from inventory_holds where expires_at<=now()");
  await db.query(
    "delete from shop_notices n using payment_issues p where n.topic like 'payment:%' and split_part(n.topic,':',2)=p.order_id and p.resolved_at is not null and n.sent_at is null",
  );
  const {
    rows: [state],
  } = await db.query(
    `select not exists(select from products where active and status='published') and not exists(select from store_settings where key='studio_planned_hold') as unexpected`,
  );
  if (state.unexpected)
    await queueNotice(
      "empty",
      ownerEmail(),
      "Your SEKANAE shop is empty",
      "No pieces are published. Check Studio or turn on Coming soon if this is intentional.",
    );
  else await db.query("delete from shop_notices where topic='empty'");
  await db.query(
    `delete from shop_notices where topic<>'empty' and (sent_at<now()-interval '30 days' or (topic='launch' or product_id is not null or collection is not null) and created_at<now()-interval '180 days')`,
  );
}

export async function deliverNotices() {
  if (!config.RESEND_API_KEY) return;
  const db = getPool();
  for (let n = 0; n < 25; n++) {
    // Claim one message at a time across workers. A crash releases the lease after ten minutes.
    const {
      rows: [row],
    } = await db.query(`update shop_notices set retry_at=now()+interval '10 minutes' where id=(
   select n.id from shop_notices n where sent_at is null and retry_at<=now() and
   ((n.topic <> 'launch' and n.collection is null) or
       (n.created_at >= now()-interval '180 days' and not exists(select from store_settings where key='launch_mail_paused'))) and
   (n.topic not like 'payment:%' or exists(select from payment_issues pi where split_part(n.topic,':',2)=pi.order_id and pi.resolved_at is null)) and
   (subject is not null or exists(select from products p join available_inventory i on i.product_id=p.id where p.active and p.status='published' and i.quantity>0 and (n.collection is null or case when n.collection='New Arrivals' then p.is_new else p.collection=n.collection end) and (n.product_id is null or n.product_id=p.id) and (n.color is null or (exists(select from product_colors pc where pc.product_id=p.id and pc.color=n.color) and (i.variants is null or (i.variants->>n.color)::int>0)))))
   order by retry_at for update skip locked limit 1)
   returning *, (select slug from products where id=shop_notices.product_id) as slug`);
    if (!row) break;
    const subject =
      row.subject ?? (row.slug ? "Your SEKANAE piece is available" : "The SEKANAE collection is here");
    const text =
      row.message ??
      "You asked us to let you know. Explore the collection at " +
        config.WEB_ORIGIN +
        (row.slug
          ? productPath(row.slug) +
            (row.color ? "?color=" + encodeURIComponent(row.color) : "")
          : row.collection
            ? "/shop?collection=" + encodeURIComponent(row.collection)
            : "/shop");
    const sent = await sendEmail({
      to: row.recipient,
      template: "shop_notice",
      subject,
      text,
      html: baseEmailHtml(subject, escapeHtml(text)),
      idempotencyKey: "notice/" + row.id,
    });
    if (sent.status === "sent")
      await db.query(
        row.subject
          ? "update shop_notices set sent_at=now() where id=$1"
          : "delete from shop_notices where id=$1",
        [row.id],
      );
  }
}
