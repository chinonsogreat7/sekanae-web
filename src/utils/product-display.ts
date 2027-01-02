import type { Product } from "../data/catalog";

export function getProductTags(product: Product) {
  const tags = product.tags ?? [];
  return tags.length ? tags : [
    ...(product.isNew ? ["New"] : []),
    ...(product.isBridalPreview ? ["Bridal Preview"] : []),
  ];
}

export function getSwatchStyle(color: string) {
  return color.startsWith("#") ? { background: color } : undefined;
}

export function getSwatchClassName(color: string) {
  return color.startsWith("#") ? "swatch" : `swatch swatch-${color.toLowerCase().replaceAll(" ", "-")}`;
}

export function colourStock(product: Product, colour: string) {
  if (product.colors.length ? !product.colors.includes(colour) : colour !== "Default") return 0;
  if (!product.variantStock) return product.stock;
  const units = Object.hasOwn(product.variantStock, colour) ? product.variantStock[colour] : 0;
  return Math.min(product.stock, units);
}

export function cartLineLimit(product: Product, colour: string, items: Array<{productId:string; color:string; quantity:number}>) {
  const otherColours = items.reduce((sum, item) =>
    item.productId === product.id && item.color !== colour ? sum + item.quantity : sum, 0);
  return Math.max(0, Math.min(99, colourStock(product, colour), product.stock - otherColours));
}

export function preferredColour(product: Product, choice?: string) {
  if (choice && product.colors.includes(choice)) return choice;
  return product.colors.find(colour => colourStock(product, colour) > 0)
    ?? product.colors[0] ?? "Default";
}
