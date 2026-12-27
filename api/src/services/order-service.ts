import { createHash } from "node:crypto";
import { hasDatabase } from "../db/pool.js";
import {
  createOrderInDatabase,
  getHeldCheckout,
  getOrderByIdFromDatabase,
  getOrderForCustomerFromDatabase,
  listOrdersFromDatabase,
} from "../repositories/order-repository.js";
import { validateCart, type CartValidationInput, type ValidatedCartItem } from "./cart-service.js";
import { sendOrderCreatedEmails } from "./email-service.js";
import { subscribeToNewsletter } from "./newsletter-service.js";
import { calculateOrderPricing, type CurrencyCode } from "./pricing-service.js";

export type OrderStatus = "pending" | "paid" | "processing" | "fulfilled" | "cancelled" | "refunded";
export type PaymentStatus = "unpaid" | "requires_action" | "paid" | "failed" | "refunded";

export type AddressInput = {
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode?: string;
  country: string;
};

export type CustomerInput = {
  email: string;
  name: string;
  phone?: string;
};

export type CreateOrderRequest = {
  checkoutKey?: string;
  customer: CustomerInput;
  shippingAddress: AddressInput;
  billingAddress?: AddressInput;
  items: CartValidationInput["items"];
  currency?: CurrencyCode;
  notes?: string;
  marketingOptIn?: boolean;
  expectedTotal?: number;
  promoCode?: string;
};

export type CreateOrderInput = {
  checkoutKey?: string;
  checkoutRequestHash?: string;
  checkoutFingerprint?: string;
  customer: CustomerInput;
  shippingAddress: AddressInput;
  billingAddress?: AddressInput;
  notes?: string;
  currency: CurrencyCode;
  subtotal: number;
  discount: number;
  promoCode?: string;
  shipping: number;
  tax: number;
  total: number;
  taxRate: number;
  taxIncluded: boolean;
  items: ValidatedCartItem[];
};

export type OrderItem = {
  id: string;
  productId: string;
  slug: string;
  name: string;
  color: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type Order = {
  id: string;
  customer: CustomerInput;
  currency: CurrencyCode;
  subtotal: number;
  discount: number;
  promoCode?: string;
  shipping: number;
  tax: number;
  total: number;
  taxRate: number;
  taxIncluded: boolean;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentProvider?: string;
  paymentReference?: string;
  shippingAddress: AddressInput;
  billingAddress?: AddressInput;
  notes?: string;
  items: OrderItem[];
  createdAt: string;
  updatedAt: string;
};

export type OrderListFilters = {
  refund?: "pending" | "exclude_pending";
  q?: string;
  paymentStatus?: PaymentStatus;
  from?: string;
  to?: string;
  status?: OrderStatus;
  email?: string;
  limit?: number;
  offset?: number;
};

export class OrderServiceError extends Error {
  constructor(
    public readonly code: "DATABASE_REQUIRED" | "CART_NOT_CHECKOUT_READY" | "PRICE_CHANGED" | "CHECKOUT_CONFLICT",
    message: string,
    public readonly statusCode: number,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function createOrder(request: CreateOrderRequest): Promise<Order> {
  if (!hasDatabase()) {
    throw new OrderServiceError("DATABASE_REQUIRED", "Order APIs require DATABASE_URL because orders must be persisted.", 503);
  }

  // An exact retry already owns its units. The public cart quote must keep
  // subtracting these holds for every other shopper, including other tabs.
  const checkoutRequestHash = request.checkoutKey
    ? createHash("sha256").update(JSON.stringify(request)).digest("hex")
    : undefined;
  if (request.checkoutKey && checkoutRequestHash) {
    const held = await getHeldCheckout(request.checkoutKey, request.customer.email, checkoutRequestHash);
    if (held) return held;
  }

  const cart = await validateCart({ items: request.items, currency: request.currency });

  if (!cart.canCheckout) {
    throw new OrderServiceError(
      "CART_NOT_CHECKOUT_READY",
      "One or more cart items are unavailable.",
      409,
      { items: cart.items },
    );
  }

  const pricing = await calculateOrderPricing(cart.subtotal, cart.currency, request.promoCode,request.shippingAddress.country);

  if (request.expectedTotal !== undefined && Math.round(request.expectedTotal * 100) !== Math.round(pricing.total * 100)) {
    throw new OrderServiceError("PRICE_CHANGED", "Your total has changed. Please review the updated summary and try again.", 409);
  }

  // The API has already normalized the input. Bind the retry to both the
  // delivery details and the server's reviewed prices, including any promo.
  const result = await createOrderInDatabase({
    checkoutKey: request.checkoutKey,
    checkoutRequestHash,
    checkoutFingerprint: request.checkoutKey
      ? createHash("sha256").update(JSON.stringify({ request, pricing })).digest("hex")
      : undefined,
    customer: request.customer,
    shippingAddress: request.shippingAddress,
    billingAddress: request.billingAddress,
    notes: request.notes,
    currency: pricing.currency,
    subtotal: pricing.subtotal,
    discount: pricing.discount,
    promoCode: pricing.promoCode,
    shipping: pricing.shipping,
    tax: pricing.tax,
    total: pricing.total,
    taxRate: pricing.taxRate,
    taxIncluded: pricing.taxIncluded,
    items: cart.items,
  });

  if (!result) {
    throw new OrderServiceError("CHECKOUT_CONFLICT", "Your checkout has changed. Review your details before continuing.", 409);
  }
  const { order, created } = result;
  if (!created) return order;

  await sendOrderCreatedEmails(order);

  if (request.marketingOptIn) {
    await subscribeToNewsletter({
      email: request.customer.email,
      name: request.customer.name,
      source: "checkout",
    });
  }

  return order;
}

export async function getOrderForCustomer(orderId: string, email: string): Promise<Order | undefined> {
  if (!hasDatabase()) {
    throw new OrderServiceError("DATABASE_REQUIRED", "Order APIs require DATABASE_URL because orders must be persisted.", 503);
  }

  return getOrderForCustomerFromDatabase(orderId, email);
}

export async function getOrderById(orderId: string): Promise<Order | undefined> {
  return getOrderByIdFromDatabase(orderId);
}

export async function listOrders(filters: OrderListFilters): Promise<{ items: Order[]; total: number }> {
  return listOrdersFromDatabase(filters);
}
