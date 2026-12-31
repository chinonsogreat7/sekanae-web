import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const escapeMeta = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");

// Read the emitted files. Catch template or canonical changes before a static deployment.
export async function checkIndexing({ dist, site, publicPages, privatePages, products, productMetadata }) {
  const read = name => readFile(join(dist, name), "utf8");
  const robots = await read("robots.txt");
  if (!robots.includes("Sitemap: " + site + "/sitemap.xml") || /^Disallow:\s*\/\s*$/m.test(robots))
    throw Error("Check crawler access and the sitemap address");
  const sitemap = await read("sitemap.xml");
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  const expected = new Set(publicPages.map(path => site + path));
  const lookup = new Map(products.map(p => [site + "/product/" + p.slug + "/", p]));
  if (lookup.size !== products.length) throw Error("Duplicate product URL in public catalogue");
  for (const url of lookup.keys()) expected.add(url);
  if (urls.length !== expected.size || urls.some(url => !expected.delete(url)))
    throw Error("Unexpected, private, missing or duplicate sitemap URL");
  for (const url of urls) {
    const html = await read(join(new URL(url).pathname.slice(1), "index.html"));
    const requireText = snippet => {
      if (!html.includes(snippet)) throw Error("Missing search or sharing metadata for " + url + " (" + snippet + ")");
    };
    requireText('<meta name="robots" content="index,follow"');
    requireText('<link rel="canonical" href="' + url + '"');
    requireText('<meta property="og:url" content="' + url + '"');
    requireText('<meta property="og:image" content="https://');
    requireText('<meta name="twitter:image" content="https://');
    if (!/<title>[^<]+<\/title>/.test(html) || !/<meta name="description" content="[^"]+"/.test(html))
      throw Error("Missing search title or description for " + url);
    const piece = lookup.get(url);
    if (!piece) continue;
    const preview = productMetadata(piece);
    requireText("<title>" + escapeMeta(preview.title) + "</title>");
    requireText('<meta name="description" content="' + escapeMeta(preview.description) + '"');
    for (const [key, value] of Object.entries({
      title: preview.title, description: preview.description, image: preview.image, "image:alt": preview.imageAlt,
    })) {
      requireText('<meta property="og:' + key + '" content="' + escapeMeta(value) + '"');
      requireText('<meta name="twitter:' + key + '" content="' + escapeMeta(value) + '"');
    }
    requireText('<meta property="og:type" content="product"');
    requireText('<meta property="product:availability" content="' + (piece.stock > 0 ? "in stock" : "out of stock") + '"');
    requireText('<meta property="product:price:currency" content="EUR"');
    requireText('<meta property="product:price:amount" content="' + piece.price.toFixed(2) + '"');
    const json = html.match(/<script id="product-schema" type="application\/ld\+json">([^<]+)<\/script>/)?.[1];
    const schema = json && JSON.parse(json);
    const offer = schema?.offers;
    if (schema?.["@type"] !== "Product" || schema.url !== url || schema.name !== piece.name ||
        offer?.url !== url || offer.price !== piece.price || offer.priceCurrency !== "EUR" ||
        offer.availability !== "https://schema.org/" + (piece.stock > 0 ? "InStock" : "OutOfStock"))
      throw Error("Incorrect product structured data for " + url);
  }
  for (const path of privatePages) {
    const file = path === "/404" ? "404.html" : path.slice(1) + "/index.html";
    if (!(await read(file)).includes('<meta name="robots" content="noindex,nofollow"'))
      throw Error("Private page missing noindex at " + path);
  }
  console.log("Checked " + urls.length + " sitemap URLs including " + products.length + (products.length === 1 ? " product preview." : " product previews."));
}
