import { performance } from "node:perf_hooks";
import { readFileSync } from "node:fs";
import { checkBrowserAccess } from "./activate-api.mjs";
import { checkPreview } from "./check-preview.mjs";
import { monitorFetch, waitForRelease } from "./monitor-http.mjs";
const policy = readFileSync(new URL("../render.yaml", import.meta.url), "utf8")
  .match(/name: Content-Security-Policy\s+value: "([^"]+)"/)?.[1];
if (!policy) throw Error("Missing storefront security policy in render.yaml");
const web = process.env.WEB_ORIGIN || "https://sekanae.co";
const api = process.env.API_PUBLIC_URL || "https://api.sekanae.co";
let failed = false;
let firstProduct;
const probe = monitorFetch();
if (process.env.DEPLOYED_SHA) await waitForRelease(api, web, process.env.DEPLOYED_SHA);
// A healthy API alone cannot detect a stale Vite build pointing at a different host.
const entries = new Set();
function pageIsValid(html) {
  const entry = html.match(/<script\b[^>]*\bsrc="(\/assets\/index-[\w-]+\.js)"/)?.[1];
  if (!entry || !html.includes('id="root"')) return false;
  entries.add(entry);
  return true;
}
for (const [url, valid] of [
  [api + "/ready", (r) => {
    if (r.storefront) {
      const age = Date.now() - Date.parse(r.storefront.checkedAt);
      if (!Number.isFinite(age) || age > 40 * 60000 || age < -60000)
        console.warn("::warning::The secondary storefront check has no recent result.");
      else if (r.storefront.status !== "ok")
        console.warn("::warning::The latest secondary storefront check failed. Review Render logs.");
      else console.log("Secondary storefront check passed", Math.round(age / 1000), "seconds ago.");
    }
    return r.status === "ready";
  }],
  [
    api + "/api/products?limit=1",
    (r) => {
      if (!Array.isArray(r.data) || !Number.isInteger(r.meta.total)) return false;
      if (r.meta.total === 0) return r.meta.planned === true && r.data.length === 0;
      firstProduct = r.data[0];
      return r.meta.total > 0 && Boolean(firstProduct);
    },
  ],
  [web + "/", pageIsValid],
  [web + "/shop", pageIsValid],
  [web + "/sekanae-studio", pageIsValid],
]) {
  let start;
  const timed = monitorFetch((url, options) => {
    start = performance.now();
    return fetch(url, options);
  });
  try {
    const response = await timed(url);
    const body = response.headers.get("content-type")?.includes("application/json")
      ? await response.json()
      : await response.text();
    const ms = Math.round(performance.now() - start);
    console.log(url, response.status, ms + " ms");
    if (typeof body === "string" && response.headers.get("content-security-policy") !== policy) {
      console.error("The enforced Content-Security-Policy differs from render.yaml on", url);
      failed = true;
    }
    if (!response.ok || !valid(body) || ms > 10000) {
      console.error("Failed response, content or 10-second latency check on", url);
      failed = true;
    }
  } catch {
    console.error("Unavailable", url);
    failed = true;
  }
}
for (const entry of entries) {
  const response = await probe(web + entry);
  const js = await response.text();
  if (!response.ok || !response.headers.get("content-type")?.includes("javascript") ||
      !['"', "'", "`"].some(quote => js.includes(quote + api + quote)) ||
      (api === "https://api.sekanae.co" && js.includes("https://sekanae-api.onrender.com")))
    throw Error("Unexpected storefront API in deployed JavaScript");
  console.log(entry, "uses", api);
}
const origins = web === "https://sekanae.co" ? [web, "https://www.sekanae.co"] : [web];
await Promise.all(origins.map(origin => checkBrowserAccess(api, origin, probe)));
console.log("Customer and Studio CORS and anonymous sessions passed for", origins.join(", "));
if (firstProduct) await checkPreview(web, firstProduct, probe);
if (failed) throw Error("Check service readiness, latency and Studio publication status");
