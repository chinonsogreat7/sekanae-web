import { createHash } from "node:crypto";
import { productPath } from "../../../packages/catalog/src/product-search.js";
import { config } from "../config.js";
import {
  cartReminderToken,
  listSavedCartProductSummaries,
  listSavedCartsReadyForReminder,
  recordCartReminderSent,
  type SavedCart,
  type SavedCartProductSummary,
} from "../repositories/customer-cart-repository.js";
import { sendEmail } from "./email-service.js";
import { buildCartReminderEmail } from "../emails/templates.js";
import { convertFromBaseCurrency } from "./pricing-service.js";
import { getStoreSettings } from "./settings-service.js";

type ReminderResult = {
  checked: number;
  sent: number;
  failed: number;
  skipped: number;
};

export function availableReminderItems(items: SavedCart["items"], products: Map<string, SavedCartProductSummary>) {
  const remaining = new Map<string, number>();
  const byColour = new Map<string, number>();
  return items.filter(item => {
    const product = products.get(item.productId);
    if (!product || !product.colors.includes(item.color) || !Number.isInteger(item.quantity) || item.quantity < 1) return false;
    const key = JSON.stringify([item.productId, item.color]);
    const total = remaining.get(product.id) ?? product.quantity;
    const stock = byColour.get(key) ?? (product.variants ? product.variants[item.color] : total);
    if (!(stock >= item.quantity && total >= item.quantity)) return false;
    remaining.set(product.id, total - item.quantity);
    byColour.set(key, stock - item.quantity);
    return true;
  });
}

function buildReminderEmail(
  cart: SavedCart,
  products: Map<string, SavedCartProductSummary>,
  unsubscribeToken: string,
  exchangeRates: Record<string, number>,
) {
  return buildCartReminderEmail({
    email: cart.email,
    final: cart.reminderCount > 0,
    currency: cart.currency,
    webOrigin: config.WEB_ORIGIN,
    unsubscribeUrl: `${config.API_PUBLIC_URL}/api/cart/reminders/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`,
    items: cart.items.flatMap(item => {
      const product = products.get(item.productId);
      return product ? [{ ...item, name: product.name, image: product.image, href: config.WEB_ORIGIN + productPath(product.slug) + "?color=" + encodeURIComponent(item.color), lineTotal: convertFromBaseCurrency(product.price, cart.currency, exchangeRates) * item.quantity }] : [];
    }),
  });
}

export async function sendAbandonedCartReminders(input: { limit?: number } = {}): Promise<ReminderResult> {
  const carts = await listSavedCartsReadyForReminder(input.limit ?? 50);
  const settings = await getStoreSettings();
  const result: ReminderResult = {
    checked: carts.length,
    sent: 0,
    failed: 0,
    skipped: 0,
  };

  for (const cart of carts) {
    const products = await listSavedCartProductSummaries(cart.items.map((item) => item.productId));
    const sendableItems = availableReminderItems(cart.items, products);

    if (sendableItems.length === 0) {
      result.skipped += 1;
      continue;
    }

    const unsubscribeToken = await cartReminderToken(cart);
    if (!unsubscribeToken) {
      result.skipped += 1;
      continue;
    }
    const email = buildReminderEmail(
      { ...cart, items: sendableItems },
      products,
      unsubscribeToken,
      settings.exchangeRates,
    );
    const reminderId = createHash("sha256").update(JSON.stringify([cart.email, cart.updatedAt, cart.reminderCount])).digest("hex");
    const sendResult = await sendEmail({ ...email, idempotencyKey: "cart/" + reminderId });

    if (sendResult.status === "sent") {
      await recordCartReminderSent(cart);
      result.sent += 1;
    } else if (sendResult.status === "skipped") {
      result.skipped += 1;
    } else {
      result.failed += 1;
    }
  }

  return result;
}
