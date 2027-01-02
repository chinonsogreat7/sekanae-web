import { draftChecklist, matchesReview, legacyMatches } from "../src/admin/catalog-review";
import { draftUpdates } from "../packages/admin/src/draft-specs";
import { cartLineLimit, colourStock, preferredColour } from "../src/utils/product-display";
import { homeCategories } from "../src/utils/storefront-collections";
import { stockForecast } from "../src/admin/stock-report";
import { DeliveryProgress } from "../src/components/QuoteSummary";
import { productSocialTags } from "../src/utils/metadata";
import { colorLabel } from "../packages/catalog/src/color-label";
import { PreviewPiece } from "../src/components/Piece";
import { ProductReadiness } from "../src/admin/ProductReadiness";
import { createProductDraft, draftToProduct, productUrlError } from "../src/admin/product-draft";
import { resolveWishlist, wishlistLink } from "../src/utils/wishlist-link";
import { recommendPieces } from "../src/utils/pairings";
import { collectionProducts, isGift } from "../src/utils/storefront-collections";
import { giftDetails } from "../src/utils/gift-details";
import { economics, stockCsv } from "../src/admin/stock-report";

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CatalogFeedback } from "../src/components/CatalogFeedback";
import { products } from "../packages/catalog/src/index";
import { deliveryDestinations, destinations, findDestination } from "../packages/catalog/src/destinations";
import { getAttemptKey, rememberOrder, resumableOrder, finishAttempt, discardAttempt } from "../src/utils/checkout";
import { QuoteSummary } from "../src/components/QuoteSummary";
import { defaultImage, defaultImageAlt, metadata, productMetadata, productSchema } from "../src/utils/metadata";
import { CustomSelect } from "../src/components/CustomSelect";
import { ProductImage } from "../src/components/ProductImage";
import { TrustBrowserField } from "../src/admin/SecurityPanel";
import { RecoveryCodesDialog } from "../src/admin/RecoveryCodesDialog";
import { CheckoutEvidencePanel } from "../src/admin/CheckoutEvidencePanel";
import { AdminGlobalSearch } from "../src/admin/AdminGlobalSearch";
import { defaultHero, featuredProduct, heroVideo, isHero, validHeroVideo } from "../packages/catalog/src/hero";

test("the original hero stays image-only until an appropriate video is selected", () => {
  assert.equal(defaultHero.image, "");
  assert.equal(heroVideo(defaultHero, false), "");
  assert.equal(heroVideo(defaultHero, true), "");
  assert.equal(defaultHero.primaryPath, "/shop?collection=New%20Arrivals");
  const desktop = { ...defaultHero, desktopVideo: "landscape.mp4" };
  assert.equal(heroVideo(desktop, true), "landscape.mp4");
  const both = { ...desktop, mobileVideo: "portrait.mp4" };
  assert.equal(heroVideo(both, true), "portrait.mp4");
  assert.equal(heroVideo(both, false), "landscape.mp4");
  assert.equal(heroVideo({ ...defaultHero, mobileVideo: "portrait.mp4" }, false), "");
});

test("malformed banners cannot replace the storefront fallback", () => {
  const image = "https://res.cloudinary.com/fixture/image/upload/v1/banner.jpg";
  assert.ok(isHero(defaultHero));
  assert.ok(isHero({ ...defaultHero, image, imageAlt: "A bracelet on silk" }));
  for (const invalid of [null, [], { title: "Partial" }, { ...defaultHero, title: " " },
    { ...defaultHero, primaryLabel: 123 }, { ...defaultHero, secondaryPath: "toString" },
    { ...defaultHero, primaryPath: "//other.example" }, { ...defaultHero, image },
    { ...defaultHero, desktopVideo: "https://res.cloudinary.com.example/clip.mp4" }]) {
    assert.equal(isHero(invalid), false);
  }
});

test("the fallback photo comes from a published piece with an image", () => {
  const first = { ...products[0], category: "Bracelets" };
  const second = { ...products[1], category: "Jewelry" };
  const draft = { ...second, status: "draft" as const };
  const noPhoto = { ...second, images: [] };
  assert.equal(featuredProduct([draft, noPhoto]), undefined);
  assert.equal(featuredProduct([draft, noPhoto, first]), first);
  assert.equal(featuredProduct([first, second]), second);
});

test("Studio and the API enforce the same video track and duration limits", () => {
  assert.ok(validHeroVideo(1920, 1080, 30));
  assert.ok(validHeroVideo(1080, 1920, 8.5));
  for (const duration of [0, -1, 30.01, Infinity, NaN]) assert.equal(validHeroVideo(1920, 1080, duration), false);
  assert.equal(validHeroVideo(0, 0, 10), false);
  assert.equal(validHeroVideo(1080, -1, 10), false);
});

const bracelet = {
  ...products[0], category: "Bracelets", collection: "Bracelets", occasion: ["Everyday", "Gifting"],
  tags: [], isNew: false, status: "published" as const,
};

test("Gifting accepts legacy gifts and Studio labels but not partial words", () => {
  assert.ok(isGift(bracelet));
  const plain = { ...bracelet, occasion: [] };
  assert.ok(isGift({ ...plain, category: "Gift Shop" }));
  assert.ok(isGift({ ...plain, occasion: ["Gift"] }));
  assert.ok(isGift({ ...plain, tags: [" GIFTING "] }));
  assert.ok(isGift({ ...plain, tags: ["Gift"] }));
  assert.equal(isGift({ ...plain, tags: ["Gift wrapping"] }), false);
});

test("Everyday Pieces includes direct assignments, occasions and tags without changing other collections", () => {
  const direct = { ...bracelet, id: "direct", collection: "Everyday Pieces", occasion: [] };
  const tagged = { ...bracelet, id: "tagged", occasion: [], tags: [" everyday "] };
  const evening = { ...bracelet, id: "evening", occasion: ["Evening"] };
  const catalog = [direct, bracelet, tagged, evening, { ...bracelet, status: "draft" as const }];
  assert.deepEqual(collectionProducts(catalog, "Everyday Pieces"), [direct, bracelet, tagged]);
  assert.deepEqual(collectionProducts(catalog, "Bracelets"), [bracelet, tagged, evening]);
  assert.deepEqual(collectionProducts(catalog, "Everyday"), []);
});

test("New Arrivals falls back to the five newest public pieces without marking products new", () => {
  const catalog = Array.from({ length: 7 }, (_, i) => ({ ...bracelet, id: String(i) }));
  const draft = { ...bracelet, status: "draft" as const, isNew: true };
  assert.deepEqual(collectionProducts([draft], "New Arrivals"), []);
  assert.deepEqual(collectionProducts([bracelet], "New Arrivals"), [bracelet]);
  assert.deepEqual(collectionProducts([...catalog, draft], "New Arrivals").map(p => p.id), ["6", "5", "4", "3", "2"]);
  assert.deepEqual(collectionProducts(catalog, null, true).map(p => p.id), ["6", "5", "4", "3", "2", "1", "0"]);
  assert.deepEqual(catalog.map(p => p.id), ["0", "1", "2", "3", "4", "5", "6"]);
  assert.ok(catalog.every(p => !p.isNew));
});

test("curated arrivals take precedence across the catalog, including published sold-out pieces", () => {
  const flagged = { ...bracelet, id: "flag", isNew: true };
  const tagged = { ...bracelet, id: "tag", tags: ["New arrival"] };
  const direct = { ...bracelet, id: "direct", collection: "New Arrivals", stock: 0 };
  const catalog = [flagged, tagged, direct, bracelet];
  assert.deepEqual(collectionProducts(catalog, "New Arrivals"), [direct, tagged, flagged]);
  assert.deepEqual(collectionProducts(catalog, null, true), [direct, tagged, flagged, bracelet]);
  assert.deepEqual(collectionProducts(catalog, null), catalog);
});

test("Studio suggests readable URLs, preserves custom paths and rejects reserved links", () => {
  const draft = { ...createProductDraft(), name: "  Éclat & Or  " };
  assert.equal(draftToProduct(draft).slug, "eclat-or");
  assert.equal(draftToProduct({ ...draft, name: "星", slug: "star" }).id, "p-star");
  assert.equal(draftToProduct({ ...draft, name: "a".repeat(127) + " gold" }).slug, "a".repeat(127));
  const existing = { ...products[0], slug: "eclat-or", previousSlugs: ["or"] };
  assert.match(productUrlError(draft, [existing], true), /Another product/);
  for (const slug of ["", "two--parts", "A", "../admin", "a?b", "a".repeat(129)]) {
    assert.match(productUrlError({ ...draft, slug }, [], false), /lowercase/);
  }
  const edited = { ...draft, slug: "or", id: existing.id };
  assert.equal(productUrlError(edited, [existing], false), "");
  assert.match(productUrlError(edited, [existing], true), /Another product/);
  assert.equal(draftToProduct({ ...edited, name: "Changed" }).slug, "or");
});

test("SEO overrides and photo descriptions follow the cover without changing the product name", () => {
  const cover = "https://example.test/w_400,h_500/piece.jpg";
  const draft = { ...createProductDraft(), name: "Éclat", description: "A fine chain.",
    images: [cover, "https://example.test/side.jpg"],
    imageAlt: { [cover]: "  Clasp in detail  ", "https://example.test/deleted.jpg": "Removed" },
    seoTitle: "  Chain & clasp  ", metaDescription: "  View the clasp.  " };
  const product = draftToProduct(draft);
  assert.deepEqual(product.imageAlt, { [cover]: "Clasp in detail" });
  const preview = productMetadata(product);
  assert.equal(preview.url, "https://sekanae.co/product/eclat/");
  assert.equal(JSON.parse(productSchema(product)).offers.url, preview.url);
  assert.equal(preview.title, "Chain & clasp");
  assert.equal(preview.description, "View the clasp.");
  assert.equal(preview.imageAlt, "Clasp in detail");
  assert.equal(preview.robots, "noindex,nofollow");
  assert.equal(JSON.parse(productSchema(product)).name, "Éclat");
  assert.match(renderToStaticMarkup(createElement(ProductImage, {
    images: product.images, imageAlt: product.imageAlt, alt: product.name,
  })), /alt="Clasp in detail"/);
  const fallback = productMetadata({ ...product, images: [...product.images].reverse(), seoTitle: "", metaDescription: "" });
  assert.equal(fallback.imageAlt, product.name);
  assert.equal(fallback.title, "Éclat | SEKANAE");
  assert.equal(fallback.description, product.description);
});

test("Studio search has a native label and references results only while they exist", () => {
  const html = renderToStaticMarkup(createElement(AdminGlobalSearch, {
    adminBase: "/sekanae-studio", role: "owner", products: [],
    request: async () => { throw new Error("An empty search should not fetch results"); },
  }));
  assert.match(html, /type="search"/);
  assert.match(html, /aria-label="Search products, orders, customers"/);
  assert.doesNotMatch(html, /aria-expanded|aria-controls|id="admin-search-results"/);
});

test("Studio keeps browser returns, Stripe events and email acceptance distinct", () => {
  const at = "2026-01-10T12:00:00Z";
  const missing = renderToStaticMarkup(createElement(CheckoutEvidencePanel, {
    browserReturn: true, webhooks: [], confirmations: [],
  }));
  assert.match(missing, /Browser return · Recorded/);
  assert.match(missing, /No matching webhook recorded/);
  assert.match(missing, /No matching confirmation email recorded/);
  const html = renderToStaticMarkup(createElement(CheckoutEvidencePanel, {
    browserReturn: false, webhooks: [{ id: "evt_123", type: "checkout.session.async_payment_succeeded", at }],
    confirmations: [
      { status: "sent", at, providerIdPresent: true },
      { status: "sent", at, providerIdPresent: false },
      { status: "skipped", at, providerIdPresent: false },
      { status: "failed", at, providerIdPresent: false },
    ],
  }));
  assert.match(html, /checkout\.session\.async_payment_succeeded · evt_123/);
  assert.equal(html.match(/Accepted by Resend/g)?.length, 1);
  assert.match(html, /Sent status without a provider ID/);
  assert.match(html, /Skipped/);
  assert.match(html, /Failed/);
  assert.doesNotMatch(html, /delivered/i);
});

test("Studio shows mail server delivery only with a matching event and distinguishes exceptions", () => {
  const at = "2026-01-10T12:00:00Z";
  const occurredAt = "2026-01-10T12:01:00Z";
  const outcomes = ["delivered", "delivery_delayed", "bounced", "suppressed", "failed", "complained"] as const;
  const html = renderToStaticMarkup(createElement(CheckoutEvidencePanel, {
    browserReturn: false, webhooks: [],
    confirmations: outcomes.map(outcome => ({ status: "sent", at, providerIdPresent: true, outcome, occurredAt })),
  }));
  assert.equal(html.match(/Delivered to mail server/g)?.length, 1);
  for (const state of ["Delivery delayed", "Bounced", "Suppressed", "Delivery failed", "Spam complaint", occurredAt])
    assert.ok(html.includes(state));
});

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
    label: "Country", name: "country", options: deliveryDestinations.map(item => item.name),
    required: true, autoComplete: "country-name",
  }));
  assert.match(html, /<select[^>]+required=""/);
  assert.match(html, /autoComplete="country-name"/i);
  for (const option of destinations) {
    assert.equal(findDestination(option.code), option);
    assert.equal(findDestination(option.name), option);
    assert.equal(html.includes(option.name), option.code === "MT");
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

test("a private draft preview uses storefront detail, care and gallery without checkout or public links",()=>{
  const html=renderToStaticMarkup(createElement(PreviewPiece,{product:{...products[1],status:"draft"}}));
  assert.match(html,/Jewellery sizing/);
  assert.match(html,/aria-label="Zoom in"/);
  assert.match(html,/disabled="">Add to cart/);
  assert.match(html,/Avoid perfume/);
  assert.doesNotMatch(html,/href="\/product|<form|<script/);
});
test("an unfinished SKU stays editable in preview and a held draft keeps its ID and units", () => {
  const draft = { ...createProductDraft(), name: "Clover set", id: "p-original", sku: "SK ?", stock: "2", tags: "Publication hold" };
  const piece = draftToProduct(draft);
  assert.equal(piece.id, draft.id);
  assert.equal(piece.stock, 2);
  assert.deepEqual(piece.colors, []);
  const html = renderToStaticMarkup(createElement(ProductReadiness, { product: piece }));
  assert.match(html, /Correct or clear the SKU/);
  assert.match(html, /Publication hold/);
  assert.doesNotMatch(html, /Ready to publish/);
  assert.doesNotThrow(() => renderToStaticMarkup(createElement(PreviewPiece, { product: piece })));
});
test("wishlist fragments round-trip identifiers only and exclude withdrawn or draft pieces",()=>{
  const special = {...products[1],id:"one & two/ü"};
  const link=new URL(wishlistLink("https://example.com", [special,special,products[2],products[3], {id:"held-draft",status:"draft"}]));
  assert.equal(link.href.includes("held-draft"), false);
  assert.equal(link.search,"");
  assert.equal(link.pathname,"/wishlist");
  assert.equal(metadata(link.pathname).robots,"noindex,nofollow");
  assert.equal(link.href.includes(special.name),false);
  assert.deepEqual(resolveWishlist(link.hash,[special,{...products[2],status:"draft"}]),{pieces:[special],missing:2});
});
test("recommendations prioritise complementary pieces and omit the current piece, sold out and draft items",()=>{
  const base = products[1];
  const necklace={...base, name:"Moon necklace",category:"Necklaces",id:"match"};
  const hoops={...base,id:"other"};
  assert.deepEqual(recommendPieces(base,[base,hoops,necklace,{...necklace,id:"out",stock:0},{...necklace,id:"draft",status:"draft"}],[]).map(p=>p.id),["match","other"]);
});
test("only selected gift quantities and colours appear in fulfilment notes",()=>{
  const item={product:products[1],productId:products[1].id,color:"Gold",quantity:2,giftWrap:true};
  assert.equal(giftDetails([{...item,giftWrap:false}],"A private message","Sender"),"");
  const text=giftDetails([item,{...item,color:"Silver",giftWrap:false}]," Congratulations! "," Alex ");
  assert.match(text,/2 × Aure Line Gold Hoops \(Gold\)/);
  assert.match(text,/Congratulations!\nFrom Alex/);
  assert.doesNotMatch(text,/Silver/);
});
test("inventory export guards text cells, distinguishes reserved units and does not impute missing costs",()=>{
  const row={id:"one",sku:"SK-1",name:' =SUM(1,2)"',status:"draft",quantity:5,available:3,cost_cents:300,price_cents:1180,updated:"date",colors:[],variants:null};
  assert.deepEqual(economics(row,.18),{profit:"7.00",margin:"70.0"});
  assert.deepEqual(economics({...row,cost_cents:null},.18),{profit:null,margin:null});
  const csv=stockCsv([row],.18);
  assert.ok(csv.includes(`"' =SUM(1,2)"""`));
  assert.ok(csv.includes('"5","3","2"'));
});

test("categories feature available photography and variants without hiding a requested colour", () => {
  const piece = {...products[0], variantStock: { Espresso: 0, Ivory: 1, Black: 0 }};
  const groups = homeCategories([{...piece, stock:0}, {...products[1],status:"draft"}, {...products[2],images:[]}, piece]);
  assert.deepEqual(groups,[{title:piece.category,product:piece}]);
  assert.equal(preferredColour(piece), "Ivory");
  assert.equal(preferredColour(piece,"Espresso"), "Espresso");
  assert.equal(preferredColour(piece,"Missing"), "Ivory");
  assert.equal(colourStock({...piece,variantStock:{Black:1}},"Ivory"),0);
  assert.equal(cartLineLimit(piece,"Ivory",[]),1);
  assert.equal(colourStock({...piece,stock:0},"Ivory"),0);
  assert.equal(colourStock({...piece,colors:["constructor"]},"constructor"),0);
  assert.equal(cartLineLimit({...products[0],stock:2},"Black",[{productId:piece.id,color:"Ivory",quantity:2}]),0);
  assert.deepEqual(recommendPieces(products[1],[{...piece, images:[]}, {...piece,variantStock:{Espresso:0,Ivory:0,Black:0}}],[]), []);
});

test("delivery progress uses quoted currency and post-discount cents and disappears for blocked baskets", () => {
  const quote = {currency:"EUR" as const, total:69.49,subtotal:70,discount:5.01,shipping:4.5, tax:0,taxIncluded:true,
    taxRate:0,canCheckout:true,items:[],freeDeliveryThreshold:65};
  const html = renderToStaticMarkup(createElement(DeliveryProgress, {quote}));
  assert.match(html, /0\.01 more/);
  assert.match(html, /value="6499" max="6500"/);
  assert.match(renderToStaticMarkup(createElement(DeliveryProgress, {quote:{...quote,discount:5,shipping:0}})), /qualifies/);
  assert.match(renderToStaticMarkup(createElement(DeliveryProgress, {quote:{...quote,currency:"USD",freeDeliveryThreshold:75}})), /10\.01 more/);
  assert.equal(renderToStaticMarkup(createElement(DeliveryProgress, {quote:{...quote,canCheckout:false}})), "");
});

test("draft filters separate holds, legacy matches and a single missing detail", () => {
  const piece = {...products[0],status:"draft" as const, sku:"SK-A", id:"a"};
  const older = {...piece, sku:undefined, id:"b", name:piece.name.toUpperCase()};
  assert.equal(matchesReview(piece,"ready"),true);
  const unmeasured = {...piece,details:{...piece.details,dimensions:""}};
  assert.equal(matchesReview(unmeasured,"ready"),true);
  assert.equal(matchesReview(unmeasured,"one"),false);
  assert.equal(matchesReview(unmeasured,"dimensions"),true);
  const one = {...unmeasured, images:[]};
  assert.equal(matchesReview(one,"one"),true);
  assert.equal(matchesReview(one,"dimensions"),true);
  assert.equal(matchesReview({...piece,material:"",details:{...piece.details,materials:""}},"one"),true);
  assert.equal(matchesReview({...one,tags:["Publication hold"]},"one"),false);
  assert.equal(matchesReview({...piece,status:"published"},"ready"),false);
  assert.deepEqual(legacyMatches([older,piece]),[{draft:older, matches:[piece]}]);
  const report = draftChecklist([older,one,{...piece,status:"published",name:"Private supply note"}]);
  assert.match(report.split("\r\n")[1], /SK-A.*Photo/);
  assert.match(report.split("\r\n")[2], /Check identity.*SK-A/);
  assert.doesNotMatch(report,/Private supply note/);
  const row = {id:"one",sku:"SK-A",version:"date",colors:["Gold"]};
  assert.ok(draftUpdates.safeParse([row]).success);
  for(const rows of [[row,row],[{...row,stock:12}],[{...row,status:"published"}],[{...row,colors:["Gold","gold"]}]])
    assert.equal(draftUpdates.safeParse(rows).success,false);
});

test("reports use available units, known costs and physical count differences without changing inventory", () => {
  const row={id:"a",sku:null,name:"A",status:"draft",quantity:5,available:3,cost_cents:300,price_cents:1180,updated:"date",colors:[],variants:null};
  assert.deepEqual(stockForecast([row,{...row,id:"b",cost_cents:null}],.18),{counted:3,unknown:3,profit:"21.00",margin:"70.0"});
  assert.match(stockCsv([row],.18,{a:"0"}), /"0","Difference -5"/);
  assert.doesNotMatch(stockCsv([row],.18,{a:"-1"}), /Difference/);
  assert.equal(row.quantity,5);
});

test("social previews match the public price, canonical URL and sold-out state", () => {
  const piece = {...products[0],price:12.9,stock:0};
  const tags = productSocialTags(piece);
  assert.equal(tags["product:price:amount"], "12.90");
  assert.equal(tags["product:availability"],"out of stock");
  const schema = JSON.parse(productSchema(piece));
  assert.equal(schema.url, productMetadata(piece).url);
  assert.equal(schema.material, piece.material);
  assert.deepEqual(JSON.parse(productSchema({...piece, colors:["#d4af37", "Gold", "Silver"]})).color, ["Gold","Silver"]);
  assert.equal(schema.offers.availability,"https://schema.org/OutOfStock");
});

test("measurements can be deferred without losing the publication safeguards or showing empty details", () => {
  const piece = products[1];
  for (const dimensions of ["", "   "]) {
    const product = { ...piece, details: { ...piece.details, dimensions } };
    const ready = renderToStaticMarkup(createElement(ProductReadiness, { product }));
    assert.match(ready, /Ready to publish/);
    const html = renderToStaticMarkup(createElement(PreviewPiece, { product }));
    assert.doesNotMatch(html, /Dimensions included|<summary>Dimensions/);
    const blocked = renderToStaticMarkup(createElement(ProductReadiness, {
      product: { ...product, images: [], material: "", tags: ["Publication hold"] },
    }));
    assert.match(blocked, /Publication hold/);
    assert.match(blocked, /Photo/);
    assert.match(blocked, /Material/);
  }
  const measured = renderToStaticMarkup(createElement(PreviewPiece, { product: piece }));
  assert.match(measured, /Dimensions included/);
  assert.match(measured, /<summary>Dimensions/);
});

test("gold swatches keep their stock key but show readable labels through checkout", () => {
  const color = "#d4af37";
  assert.equal(colorLabel("#D4AF37"), "Gold");
  assert.equal(colorLabel("Rose Gold"), "Rose Gold");
  assert.equal(colorLabel("#abcdef"), "#abcdef");
  const product = { ...products[1], colors: [color], variantStock: { [color]: 1 } };
  const preview = renderToStaticMarkup(createElement(PreviewPiece, { product }));
  assert.match(preview, /background:#d4af37/);
  assert.match(preview, />Gold<\/button>/);
  assert.match(preview, />Add to cart<\/button>/);
  const item = { product, productId: product.id, color, quantity: 1, giftWrap: true };
  assert.match(giftDetails([item], "", ""), /\(Gold\)/);
  const markup = renderToStaticMarkup(createElement(QuoteSummary, {
    loading: false, error: null, retry() {},
    quote: {
      canCheckout: true, currency: "EUR", subtotal: 22, discount: 0, shipping: 4.5, tax: 0,
      taxIncluded: true, taxRate: 0, total: 26.5,
      items: [{ ...item, name: "Earrings", isAvailable: true, lineTotal: 22, unitPrice: 22 }],
    },
  }));
  assert.match(markup, /Earrings \/ Gold × 1/);
  assert.doesNotMatch(markup, /#d4af37/);
  assert.equal(item.color, color);
});

test("jewellery pages describe the current range and keep existing lookbook links valid", () => {
  for (const path of ["/", "/collections", "/about", "/shop", "/bridal", "/lookbook"]) {
    const page = metadata(path);
    assert.equal(page.url, "https://sekanae.co" + path);
    assert.doesNotMatch(page.description, /handbags|scarves|clutches|leather goods/i);
    if (path !== "/lookbook") assert.match(page.title + page.description, /jewellery/i);
  }
  assert.match(metadata("/").description, /Malta/);
  assert.equal(metadata("/collections").image, "https://sekanae.co/collections-jewellery.jpg");
});

test("social previews use the banner description only when the banner is displayed", () => {
  assert.equal(metadata("/about").imageAlt, defaultImageAlt);
  const missing = productMetadata({ ...products[0], images: [] });
  assert.equal(missing.image, defaultImage);
  assert.equal(missing.imageAlt, defaultImageAlt);
  const cover = "https://example.test/necklace.jpg";
  const photo = productMetadata({ ...products[0], images: [cover], imageAlt: { [cover]: "A lariat necklace" } });
  assert.equal(photo.image, cover);
  assert.equal(photo.imageAlt, "A lariat necklace");
});

test("an in-flight Client Care request disables the native topic field", () => {
  const render = (disabled: boolean) => renderToStaticMarkup(createElement(CustomSelect, {
    label: "Topic", name: "topic", options: ["Product guidance"], disabled,
  }));
  assert.match(render(true), /<select[^>]+disabled=""/);
  assert.doesNotMatch(render(false), /<select[^>]+disabled/);
});
