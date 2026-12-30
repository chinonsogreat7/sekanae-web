import assert from "node:assert/strict";
import { test } from "node:test";
import { catalogSignature } from "../scripts/catalog-signature.mjs";

test("product search and social preview edits invalidate the static catalogue", () => {
  const piece = { slug: "chain", name: "Chain", images: ["cover", "side"] };
  const original = catalogSignature([piece]);
  for (const change of [
    { slug: "gold-chain" }, { seoTitle: "Chain | SEKANAE" }, { images: ["cover", "new-side"] },
    { metaDescription: "A fine chain." }, { imageAlt: { cover: "A clasp" } },
  ]) {
    assert.notEqual(catalogSignature([{ ...piece, ...change }]), original);
  }
  assert.equal(catalogSignature([{ ...piece, stock: 0 }]), original);
});
