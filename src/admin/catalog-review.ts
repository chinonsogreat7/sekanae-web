import { isOnHold, publicationGaps } from "../../packages/admin/src/readiness";
import { reportCsv } from "./stock-report";
import type { Product } from "../data/catalog";

export const reviewFilters = {
  ready: "Ready to publish", one: "One detail left", material: "Missing material",
  dimensions: "Missing dimensions (optional)", photos: "Missing photos", colour: "Missing colour",
  held: "On hold", legacy: "Without SKU", incomplete: "Incomplete",
};
export type ProductFilter = "" | "draft" | "published" | keyof typeof reviewFilters;

export function matchesReview(product: Product, filter: ProductFilter) {
  if (!filter || (product.status ?? "published") === filter) return true;
  if (product.status !== "draft") return false;
  const gaps = publicationGaps(product);
  // A confirmed material can fill both the short label and the empty details field.
  const facts = new Set(gaps.map(gap => gap === "Material details" ? "Material" : gap));
  switch (filter) {
    case "ready": return gaps.length === 0;
    case "one": return facts.size === 1 && !isOnHold(product);
    case "material": return facts.has("Material");
    case "dimensions": return !product.details.dimensions.trim();
    case "colour": return gaps.includes("Colour");
    case "photos": return gaps.includes("Photo");
    case "held": return isOnHold(product);
    case "legacy": return !product.sku;
    case "incomplete": return gaps.length > 0;
    default: return false;
  }
}

export function legacyMatches(products: Product[]) {
  const normalise = (name: string) => name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
  const tokens = (p: Product) => new Set([normalise(p.name), normalise(p.slug)].filter(Boolean));
  const identified = products.filter(p => p.sku).map(product => ({product, keys: tokens(product)}));
  return products.filter(p => matchesReview(p, "legacy")).map(draft => {
    const keys = tokens(draft);
    const matches = identified.filter(({product, keys: names}) =>
      [...keys].some(k => names.has(k)) || draft.images.some(url => !!url && product.images.includes(url)));
    return { draft, matches: matches.map(entry => entry.product) };
  });
}

export function draftChecklist(products: Product[]) {
  const possible = new Map(legacyMatches(products).map(({draft, matches}) =>
    [draft.id, matches.map(match => match.sku).join(" | ")]));
  const priority = (p: Product) => !p.sku ? 4 : isOnHold(p) ? 3 : matchesReview(p,"one") ? 0 : matchesReview(p,"ready") ? 1 : 2;
  const drafts = products.filter(p => p.status === "draft").sort((a,b) => priority(a) - priority(b) || a.name.localeCompare(b.name));
  return reportCsv([
    ["SKU", "Piece", "Status", "Missing details", "Possible matching SKUs"],
    ...drafts.map(p => [
      p.sku ?? "", p.name, isOnHold(p) ? "On hold" : !p.sku ? "Check identity" : matchesReview(p,"ready") ? "Ready for review" : "Incomplete",
      publicationGaps(p).join(" | "), possible.get(p.id) ?? "",
    ]),
  ]);
}
