import { randomUUID } from "node:crypto";
import { getPool } from "../db/pool.js";
import type { CurrencyCode } from "../services/pricing-service.js";

export type SavedCartItem = {
  productId: string;
  color: string;
  quantity: number;
  giftWrap: boolean;
};

export type SavedCart = {
  email: string;
  currency: CurrencyCode;
  items: SavedCartItem[];
  reminderCount: number;
  lastReminderSentAt?: string;
  convertedAt?: string;
  clearedAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type SavedCartProductSummary = {
  id: string;
  slug: string;
  name: string;
  price: number;
  image?: string;
  quantity: number;
  variants: Record<string, number> | null;
  colors: string[];
};

type SavedCartRow = {
  email: string;
  currency: CurrencyCode;
  items: SavedCartItem[];
  reminder_count: number;
  last_reminder_sent_at: Date | null;
  converted_at: Date | null;
  cleared_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

type ProductSummaryRow = {
  id: string;
  slug: string;
  name: string;
  price_cents: number;
  image: string | null;
  quantity: number;
  variants: Record<string, number> | null;
  colors: string[];
};

function mapSavedCart(row: SavedCartRow): SavedCart {
  return {
    email: row.email,
    currency: row.currency,
    items: row.items,
    reminderCount: row.reminder_count,
    lastReminderSentAt: row.last_reminder_sent_at?.toISOString(),
    convertedAt: row.converted_at?.toISOString(),
    clearedAt: row.cleared_at?.toISOString(),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function normalizeItems(items: SavedCartItem[]) {
  const normalized = items
    .filter((item) => item.productId.trim() && item.color.trim() && item.quantity > 0)
    .map((item) => ({
      productId: item.productId.trim(),
      color: item.color.trim(),
      quantity: Math.min(99, Math.max(1, Math.floor(item.quantity))),
      giftWrap: Boolean(item.giftWrap),
    }));

  const itemsByKey = new Map<string, SavedCartItem>();

  for (const item of normalized) {
    const key = `${item.productId}::${item.color}`;
    const current = itemsByKey.get(key);

    itemsByKey.set(key, current
      ? {
          ...current,
          quantity: Math.min(99, current.quantity + item.quantity),
          giftWrap: current.giftWrap || item.giftWrap,
        }
      : item);
  }

  return [...itemsByKey.values()];
}

export async function getCustomerCartFromDatabase(email: string): Promise<SavedCart | undefined> {
  const pool = getPool();
  const result = await pool.query<SavedCartRow>(
    "select * from saved_carts where lower(email) = lower($1) limit 1",
    [email],
  );

  return result.rows[0] ? mapSavedCart(result.rows[0]) : undefined;
}

export async function replaceCustomerCartInDatabase(email: string, currency: CurrencyCode, items: SavedCartItem[]): Promise<SavedCart> {
  const pool = getPool();
  const normalizedItems = normalizeItems(items);

  if (normalizedItems.length === 0) {
    const result = await pool.query<SavedCartRow>(
      `
        insert into saved_carts (email, currency, items, cleared_at, updated_at)
        values (lower($1), $2, '[]'::jsonb, now(), now())
        on conflict (email) do update set
          currency = excluded.currency,
          items = '[]'::jsonb,
          cleared_at = now(),
          converted_at = null,
          reminder_count = 0,
          last_reminder_sent_at = null,
          updated_at = now()
        returning *
      `,
      [email, currency],
    );

    return mapSavedCart(result.rows[0]);
  }

  const result = await pool.query<SavedCartRow>(
    `
      insert into saved_carts (email, currency, items, updated_at)
      values (lower($1), $2, $3::jsonb, now())
      on conflict (email) do update set
        currency = excluded.currency,
        items = excluded.items,
        cleared_at = null,
        converted_at = null,
        reminder_count = case
          when saved_carts.currency is distinct from excluded.currency
            or saved_carts.items is distinct from excluded.items
            or saved_carts.cleared_at is not null
            or saved_carts.converted_at is not null
          then 0
          else saved_carts.reminder_count
        end,
        last_reminder_sent_at = case
          when saved_carts.currency is distinct from excluded.currency
            or saved_carts.items is distinct from excluded.items
            or saved_carts.cleared_at is not null
            or saved_carts.converted_at is not null
          then null
          else saved_carts.last_reminder_sent_at
        end,
        updated_at = case
          when saved_carts.currency is distinct from excluded.currency
            or saved_carts.items is distinct from excluded.items
            or saved_carts.cleared_at is not null
            or saved_carts.converted_at is not null
          then now()
          else saved_carts.updated_at
        end
      returning *
    `,
    [email, currency, JSON.stringify(normalizedItems)],
  );

  return mapSavedCart(result.rows[0]);
}

export async function clearCustomerCartInDatabase(email: string, currency: CurrencyCode = "EUR"): Promise<SavedCart> {
  return replaceCustomerCartInDatabase(email, currency, []);
}

export async function listSavedCartsReadyForReminder(limit = 50): Promise<SavedCart[]> {
  const pool = getPool();
  const result = await pool.query<SavedCartRow>(
    `
      select sc.*
      from saved_carts sc
      join cart_reminder_suppressions crs on crs.email = lower(sc.email)
        and crs.opted_in_at is not null and crs.suppressed_at is null
      where jsonb_array_length(sc.items) > 0
        and sc.converted_at is null
        and sc.cleared_at is null
        and sc.reminder_count < 2
        and sc.updated_at <= now() - interval '6 hours'
        and sc.updated_at >= now() - interval '14 days'
        and crs.opted_in_at <= now() - interval '6 hours'
        and (
          sc.last_reminder_sent_at is null
          or sc.last_reminder_sent_at <= now() - interval '24 hours'
        )
        -- Exclude unavailable carts before LIMIT so they cannot starve later shoppers.
        and exists (
          select 1 from jsonb_array_elements(sc.items) as item(line)
          join products p on p.id = line->>'productId' and p.active and p.status='published'
          join product_colors c on c.product_id=p.id and c.color = line->>'color'
          join available_inventory i on i.product_id=p.id
          where (line->>'quantity')::int between 1 and i.quantity
            and (i.variants is null or (i.variants->>c.color)::int >= (line->>'quantity')::int)
        )
      order by sc.updated_at asc, sc.email
      limit $1
    `,
    [limit],
  );

  return result.rows.map(mapSavedCart);
}

export async function recordCartReminderSent(cart: SavedCart) {
  const pool = getPool();
  await pool.query(
    `
      update saved_carts
      set reminder_count = reminder_count + 1,
        last_reminder_sent_at = now()
      where lower(email) = lower($1)
        and date_trunc('milliseconds', updated_at) = $2::timestamptz
        and reminder_count = $3 and cleared_at is null and converted_at is null
    `,
    [cart.email, cart.updatedAt, cart.reminderCount],
  );
}

export async function cartReminderPreference(email: string) {
  const result = await getPool().query(
    "select 1 from cart_reminder_suppressions where email=lower($1) and opted_in_at is not null and suppressed_at is null", [email],
  );
  return Boolean(result.rowCount);
}

export async function setCartReminderPreference(email: string, enabled: boolean) {
  await getPool().query(`
    insert into cart_reminder_suppressions (email,token,opted_in_at,suppressed_at)
    values (lower($1),$2,case when $3 then now() end,case when not $3 then now() end)
    on conflict (email) do update set
      opted_in_at=excluded.opted_in_at, suppressed_at=excluded.suppressed_at
  `, [email, randomUUID(), enabled]);
}

// Recheck both consent and the saved cart after loading prices and availability.
export async function cartReminderToken(cart: SavedCart) {
  const result = await getPool().query<{ token: string }>(`
    select crs.token from cart_reminder_suppressions crs
    join saved_carts sc on lower(sc.email)=crs.email
    where crs.email=lower($1) and crs.suppressed_at is null
      and crs.opted_in_at <= now() - interval '6 hours'
      and sc.cleared_at is null and sc.converted_at is null
      and date_trunc('milliseconds',sc.updated_at)=$2::timestamptz
      and sc.reminder_count=$3
  `, [cart.email, cart.updatedAt, cart.reminderCount]);
  return result.rows[0]?.token;
}

export async function suppressCartRemindersByToken(token: string) {
  const pool = getPool();
  const result = await pool.query<{ email: string }>(
    `
      update cart_reminder_suppressions
      set suppressed_at = now(), opted_in_at = null
      where token = $1
      returning email
    `,
    [token],
  );

  if (!result.rows[0]) {
    return undefined;
  }

  return result.rows[0].email;
}

export async function listSavedCartProductSummaries(productIds: string[]): Promise<Map<string, SavedCartProductSummary>> {
  if (productIds.length === 0) {
    return new Map();
  }

  const pool = getPool();
  const result = await pool.query<ProductSummaryRow>(
    `
      select
        p.id,
        p.slug,
        p.name,
        p.price_cents,
        i.quantity, i.variants,
        array(select color from product_colors where product_id=p.id) as colors,
        (
          select pi.url
          from product_images pi
          where pi.product_id = p.id
          order by pi.sort_order asc
          limit 1
        ) as image
      from products p
      join available_inventory i on i.product_id=p.id and i.quantity > 0
      where p.active = true
        and p.status = 'published'
        and p.id = any($1::text[])
    `,
    [[...new Set(productIds)]],
  );

  return result.rows.reduce((summaries, row) => {
    summaries.set(row.id, {
      id: row.id,
      slug: row.slug,
      name: row.name,
      price: row.price_cents / 100,
      quantity: row.quantity,
      colors: row.colors,
      variants: row.variants,
      image: row.image ?? undefined,
    });
    return summaries;
  }, new Map<string, SavedCartProductSummary>());
}
