import type { Product } from "../data/catalog";

// A snapshot of public product IDs only. Fragments never reach the web server.
export function wishlistLink(origin: string, items: Pick<Product, "id" | "status">[]) {
  const params = new URLSearchParams();
  const ids = items.filter((item) => item.status !== "draft").map((item) => item.id);
  for (const id of new Set(ids)) params.append("piece", id);
  const link = new URL("/wishlist", origin);
  link.hash = params.toString();
  return link.href;
}

export function resolveWishlist(hash: string, products: Product[]) {
  const ids = new Set(new URLSearchParams(hash.replace(/^#/, "")).getAll("piece").filter(Boolean));
  const publicItems = new Map(products.filter((p) => p.status !== "draft").map((p) => [p.id, p]));
  const pieces = Array.from(ids, (id) => publicItems.get(id)).filter((p): p is Product => !!p);
  return { pieces, missing: ids.size - pieces.length };
}
