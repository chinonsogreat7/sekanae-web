import type { Product } from "../../catalog/src/index.js";

export const publicationHold = "Publication hold";

export function isOnHold(product: Pick<Product, "tags">) {
  return product.tags?.some((tag) => tag.trim().toLowerCase() === publicationHold.toLowerCase()) ?? false;
}

// Zero inventory is allowed: sold-out pieces can still receive availability requests.
export function publicationGaps(
  product: Pick<
    Product,
    | "name"
    | "category"
    | "collection"
    | "price"
    | "colors"
    | "material"
    | "occasion"
    | "images"
    | "description"
    | "details"
    | "tags"
  >,
) {
  const { price, details } = product;
  const populated = (values: string[]) => values.length && values.every((value) => value.trim());
  const checks = {
    "Remove the Publication hold tag after review": !isOnHold(product),
    Name: product.name.trim(),
    Category: product.category.trim(),
    Collection: product.collection.trim(),
    "Positive EUR price with at most two decimals":
      Number.isFinite(price) &&
      price > 0 &&
      price <= 21474836.47 &&
      Math.abs(price * 100 - Math.round(price * 100)) < 0.000001,
    Photo: populated(product.images),
    Colour: populated(product.colors),
    Material: product.material.trim(),
    Occasion: populated(product.occasion),
    Description: product.description.trim(),
    "Material details": details.materials.trim(),
    Dimensions: details.dimensions.trim(),
    Care: details.care.trim(),
    Shipping: details.shipping.trim(),
  };
  return Object.entries(checks)
    .filter(([, ready]) => !ready)
    .map(([label]) => label);
}
