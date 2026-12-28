import type { Product } from "../data/catalog";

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
  images: string;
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

export function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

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
    images: "",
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

  return {
    id: draft.id.trim() || productIdFromName(draft.name),
    sku: draft.sku,
    slug: draft.slug.trim() || slugify(draft.name),
    name: draft.name.trim(),
    category: draft.category,
    collection: draft.collection.trim(),
    price: Number(draft.price),
    colors: parseList(draft.colors),
    material: draft.material.trim(),
    occasion: parseList(draft.occasion),
    images: parseList(draft.images),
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
