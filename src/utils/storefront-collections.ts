import type { Product } from "../data/catalog";

export const arrivalsPreviewSize = 5;
export const arrivalsTitle = "New Arrivals";

function hasLabel(product: Product, ...labels: string[]) {
  const matches = (value: string) => labels.includes(value.trim().toLowerCase());
  return product.occasion.some(matches) || Boolean(product.tags?.some(matches));
}

export function isGift(product: Product) {
  return product.category === "Gift Shop" || hasLabel(product, "gift", "gifting");
}

function isArrival(product: Product) {
  return Boolean(product.isNew) || product.collection === arrivalsTitle || hasLabel(product, "new arrival");
}

// Select the edit before applying shopper filters so a search can't change what's new.
export function collectionProducts(products: Product[], title: string | null, sortByNew = false) {
  const published = products.filter(product => product.status !== "draft");
  // The public catalog is paged oldest first, with product ID breaking ties.
  if (title === arrivalsTitle) {
    const selected = published.filter(isArrival);
    return selected.length ? selected.reverse() : published.slice(-arrivalsPreviewSize).reverse();
  }
  const matches = !title ? published : published.filter(product =>
    product.collection === title || (title === "Everyday Pieces" && hasLabel(product, "everyday"))
  );
  if (!sortByNew) return matches;
  const newest = matches.reverse();
  return [...newest.filter(isArrival), ...newest.filter(product => !isArrival(product))];
}
