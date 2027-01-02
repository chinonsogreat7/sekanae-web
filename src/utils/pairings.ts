import type { Product } from "../data/catalog";
import { getProductTags } from "./product-display";

function family(product: Product) {
  const name = product.category + " " + product.name;
  return /jewellery sets?|necklace and|earrings set/i.test(name)
    ? "set"
    : /earrings?|hoops?/i.test(name)
      ? "earrings"
      : /necklace|pendant/i.test(name)
        ? "necklaces"
        : /bracelet|bangle/i.test(name)
          ? "bracelets"
          : /\brings?\b/i.test(name)
            ? "rings"
            : /brooch/i.test(name)
              ? "brooches"
              : product.category.toLowerCase();
}
const complements: Record<string, string[]> = {
  earrings: ["necklaces", "bracelets", "rings"],
  necklaces: ["earrings", "bracelets", "rings"],
  bracelets: ["rings", "necklaces", "earrings"],
  rings: ["bracelets", "earrings", "necklaces"],
  set: ["rings", "bracelets"],
  brooches: ["earrings", "rings"],
};

function uniqueOverlapScore(values: string[], candidateValues: string[], points: number) {
  const candidateSet = new Set(candidateValues.map((value) => value.toLowerCase()));
  return (
    [...new Set(values.map((value) => value.toLowerCase()))].filter((value) => candidateSet.has(value))
      .length * points
  );
}

function relatedProductScore(product: Product, candidate: Product) {
  return [
    candidate.collection === product.collection ? 5 : 0,
    candidate.category === product.category ? 4 : 0,
    candidate.material && candidate.material === product.material ? 2 : 0,
    uniqueOverlapScore(product.occasion, candidate.occasion, 2),
    uniqueOverlapScore(product.colors, candidate.colors, 1),
    uniqueOverlapScore(getProductTags(product), getProductTags(candidate), 2),
  ].reduce((total, score) => total + score, 0);
}

export function recommendPieces(product: Product, products: Product[], saved: string[]) {
  const category = family(product);
  const favourites = products.filter((p) => p.id !== product.id && saved.includes(p.id));
  const ranked = products
    .filter((item) => item.id !== product.id && item.stock > 0 && item.status !== "draft" && item.images.some(Boolean) &&
      (!item.variantStock || item.colors.some(color => item.variantStock![color] > 0)))
    .map((item) => {
      const other = family(item);
      const taste = favourites.reduce((best, p) => Math.max(best, relatedProductScore(p, item)), 0);
      const bonus = Object.hasOwn(complements, category) && complements[category].includes(other) ? 12 : 0;
      const matchingFinish = bonus && uniqueOverlapScore(product.colors, item.colors, 1) ? 3 : 0;
      return { item, other, score: relatedProductScore(product, item) + taste * 0.5 + bonus + matchingFinish };
    })
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  // Give a coordinated selection priority over three near-identical designs.
  const result: Product[] = [];
  const seen = new Set<string>();
  for (const { item, other } of ranked) {
    if (!seen.has(other)) result.push(item);
    seen.add(other);
    if (result.length === 3) break;
  }
  return [...result, ...ranked.map((row) => row.item).filter((p) => !result.includes(p))].slice(0, 3);
}
