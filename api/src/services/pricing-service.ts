import { acceptsDelivery, findDestination, maltaFreeDeliveryEUR } from "../../../packages/catalog/src/destinations.js";
import { getPool, hasDatabase } from "../db/pool.js";
import { evaluatePromo, getPromoCode } from "./promo-service.js";
import { baseCurrency, type CurrencyCode } from "../../../packages/catalog/src/index.js";
import { getStoreSettings } from "./settings-service.js";

export type { CurrencyCode };

export type OrderPricing = {
  currency: CurrencyCode;
  subtotal: number;
  discount: number;
  promoCode?: string;
  shipping: number;
  freeDeliveryThreshold: number;
  delivery?: { min: number; max: number };
  tax: number;
  total: number;
  taxRate: number;
  taxIncluded: boolean;
};

function roundMoney(amount: number) {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

export function convertFromBaseCurrency(
  amount: number,
  currency: CurrencyCode,
  exchangeRates: Record<string, number>,
) {
  if (currency === baseCurrency) {
    return roundMoney(amount);
  }

  return roundMoney(amount * (exchangeRates[currency] ?? 1));
}

function includedTaxAmount(grossAmount: number, taxRate: number) {
  if (taxRate <= 0) return 0;
  return roundMoney(grossAmount - grossAmount / (1 + taxRate));
}

export async function calculateOrderPricing(
  subtotal: number,
  currency?: CurrencyCode,
  promoCode?: string,
  country = "MT",
): Promise<OrderPricing> {
  const settings = await getStoreSettings();
  const selectedCurrency = currency ?? (settings.defaultCurrency as CurrencyCode);
  if (!acceptsDelivery(country)) throw new Error("Delivery destination unavailable");
  const code = findDestination(country)?.code;
  const rate =
    code && hasDatabase()
      ? (
          await getPool().query(
            "select amount_cents,min_days,max_days from shipping_rates where country=$1",
            [code],
          )
        ).rows[0]
      : undefined;
  // Never silently fall through to the old store-wide €0 default in production.
  if (hasDatabase() && !rate) throw Object.assign(new Error("Delivery rate unavailable"), { statusCode: 503 });
  const delivery = rate ? { min: rate.min_days, max: rate.max_days } : undefined;
  const promo = promoCode ? await getPromoCode(promoCode) : undefined;
  const promotion = promoCode
    ? evaluatePromo(
        promo,
        subtotal,
        convertFromBaseCurrency(promo?.minimumSubtotal ?? 0, selectedCurrency, settings.exchangeRates),
      )
    : { discount: 0 };
  const merchandise = roundMoney(subtotal - promotion.discount);
  const threshold = convertFromBaseCurrency(maltaFreeDeliveryEUR, selectedCurrency, settings.exchangeRates);
  const shipping = code === "MT" && merchandise >= threshold
    ? 0
    : convertFromBaseCurrency(
        rate ? rate.amount_cents / 100 : settings.defaultShippingAmount,
        selectedCurrency,
        settings.exchangeRates,
      );
  const taxableAmount = roundMoney(merchandise + shipping);

  if (settings.vatIncluded) {
    return {
      currency: selectedCurrency,
      subtotal: roundMoney(subtotal),
      ...promotion,
      ...(delivery ? { delivery } : {}),
      shipping,
      freeDeliveryThreshold: threshold,
      tax: includedTaxAmount(taxableAmount, settings.vatRate),
      total: roundMoney(taxableAmount),
      taxRate: settings.vatRate,
      taxIncluded: true,
    };
  }

  const tax = roundMoney(taxableAmount * settings.vatRate);

  return {
    currency: selectedCurrency,
    subtotal: roundMoney(subtotal),
    ...promotion,
    ...(delivery ? { delivery } : {}),
    shipping,
    freeDeliveryThreshold: threshold,
    tax,
    total: roundMoney(taxableAmount + tax),
    taxRate: settings.vatRate,
    taxIncluded: false,
  };
}
