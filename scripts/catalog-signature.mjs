import { createHash } from "node:crypto";
// Include the fields used in previews. Ignore short-lived inventory reservations.
export function catalogSignature(products) {
  const entries = products
    .map((p) => [p.slug, p.name, p.description, p.images?.[0], p.price])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}
