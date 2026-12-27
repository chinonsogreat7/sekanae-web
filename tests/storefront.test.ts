import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CatalogFeedback } from "../src/components/CatalogFeedback";
import { products } from "../packages/catalog/src/index";
import { destinations, findDestination } from "../packages/catalog/src/destinations";
import { getAttemptKey, rememberOrder, resumableOrder, finishAttempt, discardAttempt } from "../src/utils/checkout";
import { QuoteSummary } from "../src/components/QuoteSummary";
import { metadata, productSchema } from "../src/utils/metadata";
import { CustomSelect } from "../src/components/CustomSelect";
import { ProductImage } from "../src/components/ProductImage";
import { TrustBrowserField } from "../src/admin/SecurityPanel";
import { RecoveryCodesDialog } from "../src/admin/RecoveryCodesDialog";

test("Studio browser trust is an explicit choice and recovery codes have a labelled save dialog", () => {
  const trust = renderToStaticMarkup(createElement(TrustBrowserField, { checked: false, onChange() {} }));
  assert.match(trust, /type="checkbox"/);
  assert.doesNotMatch(trust, /checked/);
  assert.match(trust, /30 days/);
  assert.match(trust, /Signing out keeps this browser trusted/);
  const codes = ["EXAMPLE-ONE", "EXAMPLE-TWO"];
  const dialog = renderToStaticMarkup(createElement(RecoveryCodesDialog, { codes, onDismiss() {} }));
  assert.match(dialog, /<dialog[^>]+aria-labelledby="recovery-heading"/);
  assert.match(dialog, /id="recovery-heading"/);
  assert.match(dialog, /Download codes/);
  assert.equal(dialog.match(/<code>/g)?.length, codes.length);
  assert.doesNotMatch(dialog, /href=|<input/);
});

const base = { loading: false, error: null, total: 0, matches: 0, retry() {}, clearFilters() {} };
const feedback = (props: Partial<Omit<typeof base, "error">> & { error?: string | null }) => renderToStaticMarkup(createElement(CatalogFeedback, { ...base, ...props }));

test("a failed collection request provides retry, never a zero-results explanation", () => {
  const html = feedback({ error: "Network unavailable" });
  assert.match(html, /The collection couldn’t load/);
  assert.match(html, /Try again/);
  assert.doesNotMatch(html, /No pieces match|Clear filters|new edit is on/);
});

test("a background failure distinguishes saved products from an initial outage",()=>{
 const html=feedback({error:"timeout",matches:4,total:4});
 assert.match(html,/last available collection/);
 assert.match(html,/Try again/);
 assert.doesNotMatch(html,/new edit is on/);
});

test("retrying an empty collection shows loading without stale error or empty-result messages", () => {
  const html = feedback({ loading: true, error: "Network unavailable" });
  assert.match(html, /collection is loading/);
  assert.doesNotMatch(html, /couldn’t load|No pieces match|Try again/);
  assert.equal(feedback({ loading: true, total: 8, matches: 8 }), "");
});

test("an empty catalog and a filtered-out collection have different recovery guidance", () => {
  const empty = feedback({});
  assert.match(empty, /new edit is on its way/);
  assert.doesNotMatch(empty, /Clear filters/);
  const filtered = feedback({ total: 8 });
  assert.match(filtered, /No pieces match your selection/);
  assert.match(filtered, /Clear filters/);
  assert.equal(feedback({ total: 8, matches: 3 }), "");
});

test("missing product photography is disclosed without a broken or unrelated image", () => {
  const missing = renderToStaticMarkup(createElement(ProductImage, { images: [], alt: "Silk scarf" }));
  assert.match(missing, /Silk scarf: photograph unavailable/);
  assert.doesNotMatch(missing, /<img|unsplash/);
  const present = renderToStaticMarkup(createElement(ProductImage, { images: ["", "/actual-scarf.jpg"], alt: "Silk scarf" }));
  assert.match(present, /src="\/actual-scarf.jpg"/);
});

test("checkout retries keep a key only for an unchanged quote and destination", async () => {
  discardAttempt();
  const input = {
    currency: "EUR" as const,
    expectedTotal: 640,
    items: [{ productId: "p-001", color: "Ivory", quantity: 1 }],
    shippingAddress: { country: "Malta", city: "Valletta", line1: "1 Test Street" },
    customer: { name: "Example", email: "customer@example.test" },
  };
  const first = await getAttemptKey(input);
  assert.equal(await getAttemptKey(input), first);
  const changed = await getAttemptKey({ ...input, expectedTotal: 650 });
  assert.notEqual(first, changed);
  const moved = await getAttemptKey({ ...input, expectedTotal: 650, shippingAddress: { ...input.shippingAddress, country: "France" } });
  assert.notEqual(changed, moved);
  const cart = [{ ...input.items[0], giftWrap: false }];
  rememberOrder("current", cart);
  assert.equal(finishAttempt("previous", cart), false);
  assert.equal(finishAttempt("current", [{ ...cart[0], color: "Espresso" }]), false);
  await getAttemptKey(input);
  rememberOrder("paid", cart);
  assert.equal(finishAttempt("paid", cart), true);
  assert.equal(finishAttempt("paid", cart), false);
});

test("a last-unit quote offers the previous payment only for the matching cart", async () => {
  discardAttempt();
  const cart = [{ productId: "p-001", color: "Ivory", quantity: 1, giftWrap: false }];
  await getAttemptKey({
    currency: "EUR", items: cart, expectedTotal: 640,
    customer: { name: "Tester", email: "tester@example.test" },
    shippingAddress: { country: "Malta", city: "Valletta", line1: "1 Test Street" },
  });
  rememberOrder("reserved", cart);
  const summary = (resumeOrderId?: string) => renderToStaticMarkup(createElement(QuoteSummary, {
    loading: false, error: null, retry() {}, resumeOrderId,
    quote: {
      canCheckout: false, currency: "EUR", total: 0, tax: 0, taxRate: 0, taxIncluded: true,
      subtotal: 0, shipping: 0, discount: 0,
      items: [{ ...cart[0], name: "Scarf", unitPrice: 640, lineTotal: 0, isAvailable: false }],
    },
  }));
  assert.match(summary(resumableOrder(cart)), /resuming payment/);
  assert.doesNotMatch(summary(resumableOrder([{ ...cart[0], quantity: 2 }])), /resuming payment/);
  discardAttempt();
});

test("delivery uses a required native field and consistent country names and codes", () => {
  const html = renderToStaticMarkup(createElement(CustomSelect, {
    label: "Country", name: "country", options: destinations.map(item => item.name),
    required: true, autoComplete: "country-name",
  }));
  assert.match(html, /<select[^>]+required=""/);
  assert.match(html, /autoComplete="country-name"/i);
  for (const option of destinations) {
    assert.equal(findDestination(option.code), option);
    assert.equal(findDestination(option.name), option);
    assert.ok(html.includes(option.name));
  }
  assert.equal(findDestination("XX"), undefined);
});

test("private pages opt out of indexing and product previews use the public listing", () => {
  for (const path of ["/admin", "/sekanae-studio/products", "/cart", "/checkout", "/checkout/success", "/404"]) {
    assert.equal(metadata(path).robots, "noindex,nofollow");
  }
  assert.notEqual(metadata("/shop").title, metadata("/").title);
  const item = { ...products[0], stock: 0, description: "Design </script> & details" };
  const schema = productSchema(item);
  assert.ok(!schema.includes("<"));
  assert.equal(JSON.parse(schema).description, item.description);
  assert.equal(JSON.parse(schema).offers.availability, "https://schema.org/OutOfStock");
  assert.equal(JSON.parse(schema).offers.price, item.price);
});

test("responsive catalog photography preserves the original fallback URL", () => {
  const source = "https://images.unsplash.com/photo-test?w=1000";
  const html = renderToStaticMarkup(createElement(ProductImage, { images: [source], alt: "Bag", sizes: "50vw" }));
  assert.ok(html.includes(source));
  assert.match(html, /480w/);
  assert.doesNotMatch(html, /1280w/);
});
