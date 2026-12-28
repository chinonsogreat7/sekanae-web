import type { Product } from "../data/catalog";

type ImageFile = Pick<File, "name" | "size" | "type">;

export function planPhotos<T extends ImageFile>(products: Product[], files: T[]) {
  const drafts = new Map(
    products.filter((p) => p.sku && p.status === "draft").map((p) => [p.sku!.toUpperCase(), p]),
  );
  const groups = new Map<string, { product: Product; shots: Map<number, T> }>();
  const problems: string[] = [];
  for (const file of files) {
    const match = /^(.+?)(?:__(\d{1,3}))?\.(?:jpe?g|png|webp|avif)$/i.exec(file.name);
    if (
      !match ||
      !/^image\/(jpeg|png|webp|avif)$/.test(file.type) ||
      !file.size ||
      file.size > 8 * 1024 * 1024
    ) {
      problems.push(file.name + " — use a JPEG, PNG, WebP or AVIF file up to 8 MB.");
      continue;
    }
    const sku = match[1].toUpperCase();
    const product = drafts.get(sku);
    const index = Number(match[2] ?? 1);
    if (
      !product ||
      !product.stockVersion ||
      !index ||
      (match[2] && products.some((p) => p.sku === sku + "__" + match[2]))
    ) {
      problems.push(file.name + " — no unambiguous draft match. Check the SKU and photo number.");
      continue;
    }
    const group = groups.get(sku) ?? { product, shots: new Map<number, T>() };
    if (group.shots.has(index)) {
      problems.push(file.name + " — duplicate photo number for " + sku);
      continue;
    }
    if (group.shots.size >= 50) {
      problems.push("Select at most 50 photos at a time for " + sku);
      continue;
    }
    group.shots.set(index, file);
    groups.set(sku, group);
  }
  return {
    problems,
    matches: Array.from(groups.values(), ({ product, shots }) => ({
      product,
      files: Array.from(shots)
        .sort(([a], [b]) => a - b)
        .map(([, file]) => file),
    })),
  };
}
