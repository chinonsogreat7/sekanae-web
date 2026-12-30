import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkPreview } from "../scripts/check-preview.mjs";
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

test("Render serves the generated product page before the app fallback", () => {
  const blueprint = readFileSync("render.yaml", "utf8");
  const rules = [...blueprint.matchAll(/type: rewrite\s+source: (\S+)\s+destination: (\S+)/g)];
  const product = rules.findIndex(([, source]) => source === "/product/:slug");
  assert.ok(product >= 0 && product < rules.findIndex(([, source]) => source === "/*"));
  assert.equal(rules[product][2], "/product/:slug/index.html");
});

test("monitor catches homepage fallthrough, incorrect metadata and broken links in either URL form", async () => {
  const web = "https://example.test", product = { name: "Bracelet", slug: "bracelet" };
  const url = web + "/product/bracelet";
  const schema = { "@type": "Product", name: product.name, offers: { url } };
  const html = '<link rel="canonical" href="' + url + '" /><meta property="og:url" content="' + url +
    '" /><meta property="og:type" content="product" /><meta property="og:image" content="https://images.example.test/p.png" />' +
    '<script id="product-schema" type="application/ld+json">' + JSON.stringify(schema) + '</script>';
  const page = body => new Response(body, { headers: { "content-type": "text/html" } });
  const checked = [];
  await checkPreview(web, product, async path => { checked.push(path); return page(html); });
  assert.deepEqual(checked, [url, url + "/"]);
  for (const bad of [url, url + "/"]) {
    await assert.rejects(checkPreview(web, product, async path => page(path === bad ? "<title>Home</title>" : html)), /Wrong product preview/);
  }
  await assert.rejects(checkPreview(web, product, async () => page(html.replace("Bracelet", "Ring"))), /Wrong product preview/);
  await assert.rejects(checkPreview(web, { slug: "../admin" }, assert.fail), /Unexpected product URL/);
});
