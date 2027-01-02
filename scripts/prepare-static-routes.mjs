import { checkIndexing, escapeMeta as escape } from "./check-indexing.mjs";
import {catalogSignature} from "./catalog-signature.mjs";
import { legacyProductPaths } from "./product-routes.mjs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import "tsx/esm";
const {
  pages, siteUrl, defaultImage, defaultImageDimensions, metadata, productMetadata, productSchema, productSocialTags,
} = await import("../src/utils/metadata.ts");

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const published=[];
const verification = process.env.GOOGLE_SITE_VERIFICATION?.trim();
if (verification && !/^[a-zA-Z0-9_-]{1,256}$/.test(verification)) throw new Error("Expected only the Search Console verification token.");
const template = (await readFile(join(dist, "index.html"), "utf8"))
  .replace(/<meta name="google-site-verification"[^>]*>/g, "");
const studioRoutes = [
  "admin",
  "admin/products",
  "admin/products/new",
  "admin/collections",
  "admin/orders",
  "admin/customers",
  "admin/concierge",
  "admin/newsletter",
  "admin/content",
  "admin/markets",
  "admin/settings",
  "admin/audit",
  "admin/security",
  "sekanae-studio",
  "sekanae-studio/products",
  "sekanae-studio/products/new",
  "sekanae-studio/collections",
  "sekanae-studio/orders",
  "sekanae-studio/customers",
  "sekanae-studio/concierge",
  "sekanae-studio/newsletter",
  "sekanae-studio/content",
  "sekanae-studio/markets",
  "sekanae-studio/settings",
  "sekanae-studio/audit",
  "sekanae-studio/security",
].map(route => "/" + route);
const sitemap = new Set();


async function publish(path, product) {
  const meta = product ? productMetadata(product) : metadata(path);
  let html = template.replace(/<title>.*?<\/title>/, () => "<title>" + escape(meta.title) + "</title>")
    .replace(/<link rel="canonical"[^>]*>/, () => `<link rel="canonical" href="${escape(meta.url)}" />`);
  const fields = {
    description: meta.description,
    robots: meta.robots,
    "og:type": product ? "product" : "website",
    "og:title": meta.title,
    "og:description": meta.description,
    "og:url": meta.url,
    "og:image": meta.image,
    "og:image:alt": meta.imageAlt,
    ...defaultImageDimensions,
    "twitter:image:alt": meta.imageAlt,
    "twitter:title": meta.title,
    "twitter:description": meta.description,
    "twitter:image": meta.image,
  };
  html = html.replace(/<meta\s+(name|property)="([^"]+)"[^>]*>/g, (tag, attr, key) => {
    if (meta.image !== defaultImage && Object.hasOwn(defaultImageDimensions, key)) return "";
    if (!Object.hasOwn(fields, key)) return tag;
    return `<meta ${attr}="${key}" content="${escape(fields[key])}" />`;
  });
  if (path === "/" && verification) html = html.replace("</head>", `<meta name="google-site-verification" content="${verification}" /></head>`);
  if (product) {
    const tags = Object.entries(productSocialTags(product)).map(([key,value]) =>
      `<meta property="${key}" content="${escape(value)}" />`).join("\n");
    html = html.replace("</head>", () => tags + "</head>");
  }
  if (product) html = html.replace("</head>", () => `<script id="product-schema" type="application/ld+json">${productSchema(product)}</script></head>`);
  const output = path === "/404" ? dist : join(dist, path.slice(1));
  await mkdir(output, { recursive: true });
  await writeFile(join(output, path === "/404" ? "404.html" : "index.html"), html);
  if (meta.robots === "index,follow") sitemap.add(meta.url);
}

const routes = [...new Set([...Object.keys(pages), ...studioRoutes])];
for (const path of routes) await publish(path);

// Use the public API at build time. Never advertise fixture products on a live site.
const api = process.env.SEKANAE_CATALOG_ORIGIN || process.env.VITE_API_URL;
if (api) {
  for (let offset = 0; ; offset += 100) {
    const url = new URL(`/api/products?limit=100&offset=${offset}`, api);
    const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error("Product metadata request failed (" + response.status + ")");
    const { data, meta } = await response.json();
    for (const product of data) {
      if (product.status === "draft" || !/^[a-z0-9][a-z0-9_-]*$/i.test(product.slug)) continue;
      published.push(product);
      await publish("/product/" + product.slug, product);
    }
    if (data.length < 100 || offset + data.length >= meta?.total) break;
  }
}
// An archived or renamed legacy product must still load the noindex SPA shell.
// Without a destination Render returns an empty 200 response for that rewrite.
for (const path of legacyProductPaths) {
  if (published.some(product => path === "/product/" + product.slug)) continue;
  const directory = join(dist, path.slice(1));
  await mkdir(directory, { recursive: true });
  await copyFile(join(dist, "404.html"), join(directory, "index.html"));
}
await writeFile(join(dist,"release.json"),JSON.stringify({revision:process.env.RENDER_GIT_COMMIT??"local",catalog:api?catalogSignature(published):undefined}));
const entries = [...sitemap].sort().map(url => `  <url><loc>${escape(url)}</loc></url>`);
await writeFile(join(dist, "sitemap.xml"), [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...entries, "</urlset>", "",
].join("\n"));
await writeFile(join(dist, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${siteUrl}/sitemap.xml\n`);

const privateRoute = /^\/(404|wishlist|cart|checkout|sekanae-studio|admin)(\/|$)/;
await checkIndexing({
  dist, site: siteUrl, products: published, productMetadata,
  publicPages: routes.filter(path => !privateRoute.test(path)),
  privatePages: routes.filter(path => privateRoute.test(path)),
});
