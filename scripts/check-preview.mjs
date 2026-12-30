import { legacyProductPaths } from "./product-routes.mjs";

// Request the canonical path and any original link directly, without a browser. The SPA can hide broken link previews.
export async function checkPreview(web, product, probe) {
  if (typeof product.slug !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(product.slug))
    throw Error("Unexpected product URL");
  const slugPath = "/product/" + product.slug;
  const url = web + slugPath + "/";
  const paths = legacyProductPaths.has(slugPath) ? [url, web + slugPath] : [url];
  for (const path of paths) {
    const response = await probe(path);
    const html = await response.text();
    const json = html.match(/<script id="product-schema" type="application\/ld\+json">([^<]+)<\/script>/)?.[1];
    const schema = json && JSON.parse(json);
    if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/html") ||
        !html.includes('<link rel="canonical" href="' + url + '"') ||
        !html.includes('<meta property="og:url" content="' + url + '"') ||
        !html.includes('<meta property="og:type" content="product"') ||
        !html.includes('<meta property="og:image" content="https://') ||
        schema?.["@type"] !== "Product" || schema.offers?.url !== url || schema.name !== product.name)
      throw Error("Wrong product preview at " + path + ". Check the product rewrite and rebuild the static site.");
    console.log(path, response.status, "product preview verified");
  }
}
