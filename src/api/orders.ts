import type { CurrencyCode } from "../data/catalog";
import { getApiBaseUrl } from "./config";

type ApiResponse<TData> = {
  data: TData;
};

type ApiErrorPayload = {
  error?: {
    message?: string;
    code?: string;
    details?: unknown;
  };
};

export type CheckoutAddress = {
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode?: string;
  country: string;
};

export type CheckoutOrderItem = {
  productId: string;
  quantity: number;
  color?: string;
};

export type CheckoutOrder = {
  id: string;
  currency: CurrencyCode;
  subtotal: number;
  discount: number;
  promoCode?: string;
  shipping: number;
  tax: number;
  total: number;
  status: "pending" | "paid" | "processing" | "fulfilled" | "cancelled" | "refunded";
  paymentStatus: "unpaid" | "requires_action" | "paid" | "failed" | "refunded";
};

export type CreateCheckoutOrderInput = {
  checkoutKey: string;
  currency: CurrencyCode;
  customer: {
    email: string;
    name: string;
    phone?: string;
  };
  shippingAddress: CheckoutAddress;
  billingAddress?: CheckoutAddress;
  items: CheckoutOrderItem[];
  notes?: string;
  marketingOptIn?: boolean;
  expectedTotal?: number;
  promoCode?: string;
};

export type CheckoutSession = {
  id: string;
  url?: string | null;
};

const apiBaseUrl = getApiBaseUrl();

export class CheckoutError extends Error {
  constructor(public code: string | undefined, message: string) { super(message); }
}

async function parseApiResponse<TData>(response: Response): Promise<TData> {
  const payload = await response.json() as ApiResponse<TData> & ApiErrorPayload;

  if (!response.ok) {
    throw new CheckoutError(payload.error?.code, response.status >= 500 ? "Checkout is temporarily unavailable. Please try again in a moment." : payload.error?.message ?? "Please check your details and try again.");
  }

  return payload.data;
}

export async function createCheckoutOrder(input: CreateCheckoutOrderInput) {
  const response = await fetch(`${apiBaseUrl}/api/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30000),
  });

  return parseApiResponse<CheckoutOrder>(response);
}

export async function createCheckoutSession(orderId: string, email: string) {
  const response = await fetch(`${apiBaseUrl}/api/orders/${encodeURIComponent(orderId)}/checkout-session`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email }),
    signal: AbortSignal.timeout(30000),
  });

  return parseApiResponse<CheckoutSession>(response);
}

export async function confirmCheckoutSession(sessionId: string) {
  const response = await fetch(`${apiBaseUrl}/api/checkout/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId }),
    signal: AbortSignal.timeout(15000),
  });
  return parseApiResponse<Pick<CheckoutOrder, "id" | "currency" | "total" | "paymentStatus">>(response);
}

export type CartQuote = {
  freeDeliveryThreshold?: number;
  delivery?:{min:number;max:number};
  currency: CurrencyCode;
  subtotal: number;
  discount: number;
  promoCode?: string;
  shipping: number;
  tax: number;
  total: number;
  taxIncluded: boolean;
  taxRate: number;
  canCheckout: boolean;
  items: Array<CheckoutOrderItem & { name: string; unitPrice: number; lineTotal: number; isAvailable: boolean; message?: string }>;
};

export async function getCartQuote(input: { country?:string; currency: CurrencyCode; promoCode?: string; items: CheckoutOrderItem[] }): Promise<CartQuote> {
  const response = await fetch(`${apiBaseUrl}/api/cart/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(10000),
  });
  return parseApiResponse<CartQuote>(response);
}
