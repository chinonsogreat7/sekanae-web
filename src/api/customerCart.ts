import { sessionFetch } from "./session";
import type { CartItem } from "../context/store-types";
import type { CurrencyCode } from "../data/catalog";
import { getApiBaseUrl } from "./config";

type ApiResponse<TData> = {
  data: TData;
};

type CustomerCartPayload = {
  currency: CurrencyCode;
  items: CartItem[];
};

const apiBaseUrl = getApiBaseUrl();

async function parseCartResponse(response: Response): Promise<CustomerCartPayload> {
  const payload = await response.json() as ApiResponse<CustomerCartPayload> & { error?: { message?: string } };

  if (!response.ok) {
    throw new Error(payload.error?.message ?? `Request failed with status ${response.status}`);
  }

  return payload.data;
}

export async function getCustomerCart() {
  const response = await sessionFetch(`${apiBaseUrl}/api/customer/cart`);

  return parseCartResponse(response);
}

export async function replaceCustomerCart(currency: CurrencyCode, items: CartItem[]) {
  const response = await sessionFetch(`${apiBaseUrl}/api/customer/cart`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ currency, items }),
  });

  return parseCartResponse(response);
}
