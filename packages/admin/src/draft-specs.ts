import { z } from "zod";
import { productSkuSchema } from "./workflows.js";

const fact = z.string().trim().min(1).max(240).refine(value => !/[\p{Cc}]/u.test(value), "Use one line per value.");
const row = z.strictObject({
  id: z.string().min(1).max(300),
  sku: productSkuSchema.refine(Boolean),
  version: z.string().min(1).max(64),
  material: fact.optional(),
  materialDetails: fact.optional(),
  dimensions: fact.optional(),
  colors: z.array(fact).min(1).max(20)
    .refine(values => new Set(values.map(value => value.toLowerCase())).size === values.length).optional(),
}).refine(value => Boolean(value.material || value.materialDetails || value.dimensions || value.colors));
export const draftUpdates = z.array(row).min(1).max(50)
  .refine(rows => new Set(rows.map(r => r.id)).size === rows.length &&
    new Set(rows.map(r => r.sku)).size === rows.length, "Use one row per draft.");
export type DraftUpdate = z.infer<typeof row>;
