import { randomUUID } from "node:crypto";
import { getPool } from "../db/pool.js";
import type {
  AddressInput,
  CreateOrderInput,
  Order,
  OrderItem,
  OrderListFilters,
  OrderStatus,
  PaymentStatus,
} from "../services/order-service.js";
import type { CurrencyCode } from "../services/pricing-service.js";

export type OrderRow = {
  id: string;
  customer_email: string;
  customer_name: string;
  customer_phone: string | null;
  currency: CurrencyCode;
  subtotal_cents: number;
  discount_cents: number;
  promo_code: string | null;
  shipping_cents: number;
  tax_cents: number;
  tax_rate: string;
  tax_included: boolean;
  total_cents: number;
  status: OrderStatus;
  payment_status: PaymentStatus;
  payment_provider: string | null;
  payment_reference: string | null;
  stripe_intent: string | null;
  shipping_address: AddressInput;
  billing_address: AddressInput | null;
  notes: string | null;
  created_at: Date;
  updated_at: Date;
};

export type OrderItemRow = {
  id: string;
  order_id: string;
  product_id: string;
  product_slug: string;
  product_name: string;
  color: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
};

function toCents(amount: number) {
  return Math.round(amount * 100);
}

function fromCents(amount: number) {
  return amount / 100;
}

export function mapOrderFromRows(row: OrderRow, items: OrderItemRow[]): Order {
  return {
    id: row.id,
    customer: {
      email: row.customer_email,
      name: row.customer_name,
      phone: row.customer_phone ?? undefined,
    },
    currency: row.currency,
    subtotal: fromCents(row.subtotal_cents),
    discount: fromCents(row.discount_cents),
    promoCode: row.promo_code ?? undefined,
    shipping: fromCents(row.shipping_cents),
    tax: fromCents(row.tax_cents),
    total: fromCents(row.total_cents),
    taxRate: Number(row.tax_rate),
    taxIncluded: row.tax_included,
    status: row.status,
    paymentStatus: row.payment_status,
    paymentProvider: row.payment_provider ?? undefined,
    paymentReference: row.payment_reference ?? undefined,
    shippingAddress: row.shipping_address,
    billingAddress: row.billing_address ?? undefined,
    notes: row.notes ?? undefined,
    items: items.map(mapOrderItem),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function mapOrderItem(row: OrderItemRow): OrderItem {
  return {
    id: row.id,
    productId: row.product_id,
    slug: row.product_slug,
    name: row.product_name,
    color: row.color,
    quantity: row.quantity,
    unitPrice: fromCents(row.unit_price_cents),
    lineTotal: fromCents(row.line_total_cents),
  };
}

export async function getOrderItems(orderIds: string[]) {
  if (orderIds.length === 0) return new Map<string, OrderItemRow[]>();

  const pool = getPool();
  const result = await pool.query<OrderItemRow>(
    `
      select *
      from order_items
      where order_id = any($1::text[])
      order by created_at asc
    `,
    [orderIds],
  );

  return result.rows.reduce((itemsByOrderId, item) => {
    const items = itemsByOrderId.get(item.order_id) ?? [];
    items.push(item);
    itemsByOrderId.set(item.order_id, items);
    return itemsByOrderId;
  }, new Map<string, OrderItemRow[]>());
}

export async function getHeldCheckout(key: string, email: string, requestHash: string) {
  const { rows } = await getPool().query<OrderRow>(
    `select o.* from orders o
      where o.checkout_key = $1 and lower(o.customer_email) = lower($2)
        and o.checkout_request_hash = $3 and o.status = 'pending'
        and o.payment_status in ('unpaid', 'requires_action', 'failed')
        and exists (select from inventory_holds h where h.order_id = o.id and h.expires_at > now())`,
    [key, email, requestHash],
  );
  const row = rows[0];
  if (!row) return;
  const items = await getOrderItems([row.id]);
  return mapOrderFromRows(row, items.get(row.id) ?? []);
}

export async function createOrderInDatabase(input: CreateOrderInput): Promise<{ order: Order; created: boolean } | undefined> {
  const pool = getPool();
  const client = await pool.connect();
  const orderId = randomUUID();
  const subtotalCents = toCents(input.subtotal);
  const shippingCents = toCents(input.shipping ?? 0);
  const taxCents = toCents(input.tax ?? 0);
  const totalCents = toCents(input.total);

  try {
    await client.query("begin");

    const orderResult = await client.query<OrderRow>(
      `
        insert into orders (
          id,
          customer_email,
          customer_name,
          customer_phone,
          currency,
          subtotal_cents,
          shipping_cents,
          tax_cents,
          tax_rate,
          tax_included,
          total_cents,
          shipping_address,
          billing_address,
          notes,
          discount_cents,
          promo_code,
          checkout_key,
          checkout_fingerprint,
          checkout_request_hash
        )
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
        on conflict (checkout_key) do nothing
        returning *
      `,
      [
        orderId,
        input.customer.email.toLowerCase(),
        input.customer.name,
        input.customer.phone,
        input.currency,
        subtotalCents,
        shippingCents,
        taxCents,
        input.taxRate,
        input.taxIncluded,
        totalCents,
        input.shippingAddress,
        input.billingAddress,
        input.notes,
        toCents(input.discount),
        input.promoCode,
        input.checkoutKey,
        input.checkoutFingerprint,
        input.checkoutRequestHash,
      ],
    );

    // The unique key serializes concurrent submissions. A second statement
    // observes the committed winner and never repeats order side effects.
    if (!orderResult.rowCount) {
      const previous = await client.query<OrderRow>(
        `select * from orders where checkout_key = $1 and checkout_fingerprint = $2
           and lower(customer_email) = lower($3)`,
        [input.checkoutKey, input.checkoutFingerprint, input.customer.email],
      );
      const row = previous.rows[0];
      if (!row) {
        await client.query("rollback");
        return undefined;
      }
      const items = await client.query<OrderItemRow>("select * from order_items where order_id = $1 order by created_at", [row.id]);
      await client.query("commit");
      return { order: mapOrderFromRows(row, items.rows), created: false };
    }

    for (const item of input.items) {
      await client.query(
        `
          insert into order_items (
            id,
            order_id,
            product_id,
            product_slug,
            product_name,
            color,
            quantity,
            unit_price_cents,
            line_total_cents
          )
          values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `,
        [
          randomUUID(),
          orderId,
          item.productId,
          item.slug,
          item.name,
          item.color,
          item.quantity,
          toCents(item.unitPrice),
          toCents(item.lineTotal),
        ],
      );
    }

    const items = await client.query<OrderItemRow>("select * from order_items where order_id = $1 order by created_at", [orderId]);
    await client.query("commit");
    return { order: mapOrderFromRows(orderResult.rows[0], items.rows), created: true };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function getOrderForCustomerFromDatabase(orderId: string, email: string): Promise<Order | undefined> {
  const pool = getPool();
  const result = await pool.query<OrderRow>(
    `
      select *
      from orders
      where id = $1 and lower(customer_email) = lower($2)
      limit 1
    `,
    [orderId, email],
  );

  if (!result.rows[0]) return undefined;

  const items = await getOrderItems([orderId]);
  return mapOrderFromRows(result.rows[0], items.get(orderId) ?? []);
}

export async function getOrderByIdFromDatabase(orderId: string): Promise<Order | undefined> {
  const pool = getPool();
  const result = await pool.query<OrderRow>(
    "select * from orders where id = $1 limit 1",
    [orderId],
  );

  if (!result.rows[0]) return undefined;

  const items = await getOrderItems([orderId]);
  return mapOrderFromRows(result.rows[0], items.get(orderId) ?? []);
}

export async function listOrdersFromDatabase(filters: OrderListFilters): Promise<{ items: Order[]; total: number }> {
  const pool = getPool();
  const values: Array<string | number> = [];
  const where: string[] = [];

  if (filters.status) {
    values.push(filters.status);
    where.push(`status = $${values.length}`);
  }

  if (filters.email) {
    values.push(filters.email);
    where.push(`lower(customer_email) = lower($${values.length})`);
  }

  if (filters.q?.trim()) {
    values.push(`%${filters.q.trim().replace(/[\\%_]/g, "\\$&")}%`);
    where.push(`(id ilike $${values.length} or customer_name ilike $${values.length} or customer_email ilike $${values.length})`);
  }
  if (filters.refund === "pending") where.push("refund_state = 'pending'");
  if (filters.refund === "exclude_pending") where.push("refund_state is distinct from 'pending'");
  if (filters.paymentStatus) {
    values.push(filters.paymentStatus);
    where.push(`payment_status = $${values.length}`);
  }
  // Admin date filters use inclusive UTC calendar days, independent of DB timezone.
  if (filters.from) {
    values.push(`${filters.from}T00:00:00.000Z`);
    where.push(`created_at >= $${values.length}::timestamptz`);
  }
  if (filters.to) {
    values.push(new Date(Date.parse(`${filters.to}T00:00:00.000Z`) + 86400000).toISOString());
    where.push(`created_at < $${values.length}::timestamptz`);
  }

  const whereSql = where.length > 0 ? `where ${where.join(" and ")}` : "";
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;

  const countResult = await pool.query<{ total: string }>(
    `select count(*)::text as total from orders ${whereSql}`,
    values,
  );

  const orderResult = await pool.query<OrderRow>(
    `
      select *
      from orders
      ${whereSql}
      order by created_at desc, id desc
      limit $${values.length + 1}
      offset $${values.length + 2}
    `,
    [...values, limit, offset],
  );

  const itemsByOrderId = await getOrderItems(orderResult.rows.map((order) => order.id));

  return {
    items: orderResult.rows.map((order) => mapOrderFromRows(order, itemsByOrderId.get(order.id) ?? [])),
    total: Number(countResult.rows[0]?.total ?? 0),
  };
}
