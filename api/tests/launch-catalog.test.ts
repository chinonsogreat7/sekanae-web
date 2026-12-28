import { test } from "node:test";
import assert from "node:assert/strict";
import { products } from "../../packages/catalog/src/index.js";
import { publicationGaps } from "../../packages/admin/src/readiness.js";
import { productImportBodySchema, productSaveSchema } from "../src/routes/admin-catalog-schemas.js";
import { productCsvRowErrors, productImportRowsFromCsv } from "../../src/admin/product-csv.js";
import { planPhotos } from "../../src/admin/sku-photos.js";

const piece = { ...products[1], sku: "SK-EAR-002", stockVersion: "v1", status: "draft" as const };
const file = (name: string) => ({ name, type: "image/jpeg", size: 123 });

test("photo plans target only versioned drafts and sort cover before numbered images", () => {
  const files = ["SK-EAR-002__10.jpg", "sk-ear-002.jpeg", "SK-EAR-002__2.JPG"].map(file);
  const result = planPhotos([piece], files);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.matches[0].files, [files[1], files[2], files[0]]);
  for (const patch of [{ status: "published" as const }, { stockVersion: undefined }, { sku: "OTHER" }]) {
    assert.equal(planPhotos([{ ...piece, ...patch }], files).matches.length, 0);
  }
  assert.ok(planPhotos([piece], [files[1], file("SK-EAR-002__1.jpg")]).problems.length);
  assert.ok(planPhotos([piece, { ...piece, sku: "SK-EAR-002__2" }], [files[2]]).problems.length);
  assert.equal(
    planPhotos([piece], [file("SK-EAR-002.svg"), { ...files[1], size: 8388609 }]).problems.length,
    2,
  );
});
test("publication checklist, CSV and manual saves distinguish incomplete drafts from sold-out products", () => {
  for (const schema of [productImportBodySchema, productSaveSchema]) {
    assert.ok(schema.safeParse({ ...piece, status: "published", stock: 0 }).success);
    for (const patch of [
      { colors: [] },
      { images: [] },
      { material: "  " },
      { price: 0 },
      { tags: ["Publication hold"] },
      { tags: ["New arrival", "  PUBLICATION HOLD  "] },
      { details: { ...piece.details, care: "" } },
    ]) {
      const draft = { ...piece, ...patch };
      assert.ok(publicationGaps(draft).length);
      assert.ok(schema.safeParse(draft).success);
      assert.equal(schema.safeParse({ ...draft, status: "published" }).success, false);
    }
  }
  const rows = productImportRowsFromCsv("name,category,price,stock,status\nPiece,Earrings,10,4,published");
  assert.match(productCsvRowErrors(rows[0], rows, [], []).join(), /Photo.*Colour.*Care/);
  rows[0].values.tags = "New arrival|Publication hold";
  assert.match(productCsvRowErrors(rows[0], rows, [], []).join(), /Publication hold/);
  rows[0].values.status = "draft";
  assert.deepEqual(productCsvRowErrors(rows[0], rows, [], []), []);
});
