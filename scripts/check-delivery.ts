import { destinations } from "../packages/catalog/src/destinations.js";
const origin = process.env.API_PUBLIC_URL || "https://sekanae-api.onrender.com";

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

const settings = await read<{ defaultShippingAmount: number }>("market-settings");
const rates = await read<{ country: string; amount: string; min: number; max: number }[]>("delivery");
let missing = 0;
for (const country of destinations) {
  const rule = rates.find((r) => r.country === country.code);
  // No checkout, customer details, payment or inventory holds.
  const quote = await read<{
    shipping: number;
    delivery?: { min: number; max: number };
    canCheckout: boolean;
  }>("cart/quote", { items: [], country: country.name, currency: "EUR" });
  const expected = rule ? Number(rule.amount) : settings.defaultShippingAmount;
  if (
    quote.canCheckout ||
    !Number.isFinite(expected) ||
    quote.shipping !== expected ||
    quote.delivery?.min !== rule?.min ||
    quote.delivery?.max !== rule?.max ||
    (rule && (!(rule.min > 0) || rule.min > rule.max))
  )
    throw Error("Quote mismatch for " + country.code);
  if (!rule) missing++;
  console.log(
    country.name,
    "EUR",
    expected,
    rule ? rule.min + "–" + rule.max + " business days" : "store default, no timeframe",
  );
}
if (missing) {
  console.warn(missing + " destinations still need delivery estimates.");
  if (process.argv.includes("--strict")) process.exitCode = 1;
}
