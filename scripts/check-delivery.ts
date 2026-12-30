import { acceptsDelivery, destinations } from "../packages/catalog/src/destinations.js";
const origin = process.env.API_PUBLIC_URL || "https://api.sekanae.co";

async function read<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(origin + "/api/" + path, {
    ...(body
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      : {}),
    signal: AbortSignal.timeout(60000),
  }).catch((error) => {
    throw new Error(path + " — " + error.message);
  });
  if (!response.ok) throw Error(path + " returned " + response.status);
  return (await response.json()).data as T;
}

const rates = await read<{ country: string; amount: string; min: number; max: number }[]>("delivery");
if (rates.some(rate => !acceptsDelivery(rate.country))) throw Error("A disabled rate is public");
for (const country of destinations) {
  const rule = rates.find((r) => r.country === country.code);
  const body = { items: [], country: country.name, currency: "EUR" };
  if (!acceptsDelivery(country.code)) {
    const response = await fetch(origin + "/api/cart/quote", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(60000),
    });
    const error = (await response.json()).error;
    if (response.status !== 400 || !error?.details?.fieldErrors?.country?.length)
      throw Error("Expected a destination rejection for " + country.code);
    console.log(country.name, "disabled");
    continue;
  }
  if (!rule) throw Error("No delivery rate for " + country.code);
  // No checkout, customer details, payment or inventory holds.
  const quote = await read<{
    shipping: number;
    delivery?: { min: number; max: number };
    canCheckout: boolean;
  }>("cart/quote", body);
  const expected = Number(rule.amount);
  if (
    quote.canCheckout ||
    !Number.isFinite(expected) ||
    quote.shipping !== expected ||
    quote.delivery?.min !== rule.min ||
    quote.delivery?.max !== rule.max ||
    !(rule.min > 0) || rule.min > rule.max
  )
    throw Error("Quote mismatch for " + country.code);
  if (process.argv.includes("--strict") && country.code === "MT" &&
      (expected !== 4.5 || rule.min !== 2 || rule.max !== 3))
    throw Error("Malta launch terms differ");
  console.log(
    country.name,
    "EUR",
    expected,
    rule.min + "–" + rule.max + " business days",
  );
}
