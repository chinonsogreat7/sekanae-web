import type { Product } from "../data/catalog";
import { searchLimits, slugPattern, slugify } from "../../packages/catalog/src/product-search";

export { slugify };

export type ProductDraft = {
  id: string;
  sku: string;
  slug: string;
  name: string;
  category: string;
  collection: string;
  price: string;
  colors: string;
  material: string;
  occasion: string;
  images: string[];
  imageAlt: Record<string, string>;
  seoTitle: string;
  metaDescription: string;
  description: string;
  detailsMaterials: string;
  detailsDimensions: string;
  detailsCare: string;
  detailsShipping: string;
  rating: string;
  reviews: string;
  stock: string;
  stockVersion?: string;
  isNew: boolean;
  isBridalPreview: boolean;
  tags: string;
  status: "draft" | "published";
};

export function productIdFromName(value: string) {
  const slug = slugify(value);
  return slug ? `p-${slug}` : "";
}

export function parseList(value: string) {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function createProductDraft(): ProductDraft {
  return {
    id: "",
    sku: "",
    slug: "",
    name: "",
    category: "Jewelry",
    collection: "",
    price: "",
    colors: "",
    material: "",
    occasion: "",
    images: [],
    imageAlt: {},
    seoTitle: "",
    metaDescription: "",
    description: "",
    detailsMaterials: "",
    detailsDimensions: "",
    detailsCare: "",
    detailsShipping: "",
    rating: "0",
    reviews: "0",
    stock: "0",
    isNew: false,
    isBridalPreview: false,
    tags: "",
    status: "draft",
  };
}

export function draftToProduct(draft: ProductDraft): Product {
  const tags = parseList(draft.tags);
  const slug = draft.slug.trim() || slugify(draft.name);

  return {
    id: draft.id.trim() || productIdFromName(draft.name) || productIdFromName(slug),
    sku: draft.sku,
    slug,
    name: draft.name.trim(),
    category: draft.category,
    collection: draft.collection.trim(),
    price: Number(draft.price),
    colors: parseList(draft.colors),
    material: draft.material.trim(),
    occasion: parseList(draft.occasion),
    images: draft.images,
    imageAlt: Object.fromEntries(draft.images.flatMap(url => {
      const alt = draft.imageAlt[url]?.trim();
      return alt ? [[url, alt]] : [];
    })),
    seoTitle: draft.seoTitle.trim(),
    metaDescription: draft.metaDescription.trim(),
    description: draft.description.trim(),
    details: {
      materials: draft.detailsMaterials.trim(),
      dimensions: draft.detailsDimensions.trim(),
      care: draft.detailsCare.trim(),
      shipping: draft.detailsShipping.trim(),
    },
    rating: Number(draft.rating),
    reviews: Number(draft.reviews),
    stock: Number(draft.stock),
    stockVersion: draft.stockVersion,
    tags,
    isNew: draft.isNew || tags.includes("New arrival") || undefined,
    isBridalPreview: draft.isBridalPreview || tags.includes("Bridal preview") || undefined,
    status: draft.status,
  };
}

export function productUrlError(draft: ProductDraft, products: Product[], creating: boolean) {
  const slug = draft.slug.trim() || (creating ? slugify(draft.name) : "");
  if (!slug && creating && !draft.name.trim()) return "";
  if (!slug || slug.length > searchLimits.slug || !slugPattern.test(slug)) {
    return "Use lowercase letters, numbers and single hyphens, up to " + searchLimits.slug + " characters.";
  }
  const conflict = products.some(product => (creating || product.id !== draft.id)
    && (product.slug === slug || product.previousSlugs?.includes(slug)));
  return conflict ? "Another product uses this URL or has a previous link here. Choose a different URL." : "";
}
