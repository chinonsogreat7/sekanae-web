import { colorLabel } from "../../packages/catalog/src/color-label";
import type { CartItem } from "../context/store-types";
import type { Product } from "../data/catalog";

export function giftDetails(items: (CartItem & { product: Product })[], message: string, signed: string) {
  const gifts = items.filter((item) => item.giftWrap);
  if (!gifts.length) return "";
  const labels = gifts.map((item) => item.quantity + " × " + item.product.name + " (" + colorLabel(item.color) + ")");
  return [
    "Gift packaging requested for " + labels.join(", ") + ".",
    message.trim() && "Gift card — " + message.trim(),
    signed.trim() && "From " + signed.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}
