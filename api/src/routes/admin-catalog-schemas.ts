import { publicationGaps } from "../../../packages/admin/src/readiness.js";
import { z } from "zod";
import { productSkuSchema } from "../../../packages/admin/src/workflows.js";

import { searchLimits, slugPattern } from "../../../packages/catalog/src/product-search.js";

const stockVersion = z.string().min(1).max(64).optional();

export const productBodySchema = z.object({
  id: z.string().min(1),
  sku: productSkuSchema.optional(),
  slug: z.string().trim().max(searchLimits.slug).regex(slugPattern, "Use lowercase letters, numbers and single hyphens for the product URL."),
  seoTitle: z.string().trim().max(searchLimits.title).optional(),
  metaDescription: z.string().trim().max(searchLimits.description).optional(),
  imageAlt: z.record(z.string().url(), z.string().trim().max(searchLimits.alt)).optional(),
  name: z.string().min(1),
  category: z.string().min(1),
  collection: z.string().min(1),
  price: z.number().min(0),
  colors: z.array(z.string().min(1)).min(1),
  material: z.string().min(1),
  occasion: z.array(z.string().min(1)).min(1),
  images: z.array(z.string().url()).min(1),
  description: z.string().min(1),
  details: z.object({
    materials: z.string().min(1),
    dimensions: z.string().min(1),
    care: z.string().min(1),
    shipping: z.string().min(1),
  }),
  rating: z.number().min(0).max(5).default(0),
  reviews: z.number().int().min(0).default(0),
  stock: z.number().int().min(0).default(0),
  stockVersion,
  tags: z.array(z.string().min(1)).default([]),
  isNew: z.boolean().optional(),
  isBridalPreview: z.boolean().optional(),
  status: z.enum(["draft", "published"]),
});

// Draft CSV rows need only name, category, price, stock and an explicit status.
// Missing merchandising facts stay empty rather than becoming invented copy.
const flexibleProduct = productBodySchema.extend({
  price: z.number().finite().min(0).max(21474836.47).refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, "Price must have at most two decimal places."),
  stock: z.number().int().min(0).max(2147483647),
  colors: z.array(z.string().min(1)).default([]),
  material: z.string().default(""),
  occasion: z.array(z.string().min(1)).default([]),
  images: z.array(z.string().url()).default([]),
  details: z.object({
    materials: z.string().default(""),
    dimensions: z.string().default(""),
    care: z.string().default(""),
    shipping: z.string().default(""),
  }),
});

function requireCompleteProduct(product: z.infer<typeof flexibleProduct>, ctx: z.RefinementCtx) {
  const photos = new Set(product.images);
  if (photos.size !== product.images.length) {
    ctx.addIssue({ code: "custom", message: "Each photo can only appear once." });
  }
  if (Object.keys(product.imageAlt ?? {}).some(url => !photos.has(url))) {
    ctx.addIssue({ code: "custom", message: "Alt text must belong to a photo on this product." });
  }
  if (product.status !== "published") return;
  const gaps = publicationGaps(product);
  if (gaps.length) ctx.addIssue({code: "custom", message: "Required to publish — " + gaps.join(", ")});
}

export const productImportBodySchema = flexibleProduct.superRefine(requireCompleteProduct);
export const productSaveSchema = z.union([
  flexibleProduct.extend({ status: z.literal("draft") }),
  productBodySchema.extend({ status: z.literal("published") }),
]).superRefine(requireCompleteProduct);

export const collectionBodySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  image: z.string().url(),
  cta: z.string().min(1),
  sortOrder: z.number().int().min(0).default(0),
});

export const categoryBodySchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1),
  image: z.string().url().optional(),
  sortOrder: z.number().int().min(0).default(0),
});

export const idParamSchema = z.object({
  id: z.string().min(1),
});

export const inventoryBodySchema = z.object({
  quantity: z.number().int().min(0),
  stockVersion,
});
