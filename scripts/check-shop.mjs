import { performance } from "node:perf_hooks";
import { readFileSync } from "node:fs";
const policy = readFileSync(new URL("../render.yaml", import.meta.url), "utf8")
  .match(/name: Content-Security-Policy\s+value: "([^"]+)"/)?.[1];
if (!policy) throw Error("Missing storefront security policy in render.yaml");
const web = process.env.WEB_ORIGIN || "https://sekanae.co";
const api = process.env.API_PUBLIC_URL || "https://sekanae-api.onrender.com";
let failed = false;
if (process.env.DEPLOYED_SHA) {
  const expected = process.env.DEPLOYED_SHA;
  const deadline = Date.now() + 12 * 60_000;
  for (;;) {
    const releases = await Promise.all(
      [api + "/ready", web + "/release.json"].map(async (url) => {
        try {
          return (await (await fetch(url, { signal: AbortSignal.timeout(15000), cache: "no-cache" })).json())
            .revision;
        } catch {
          return undefined;
        }
      }),
    );
    if (releases.every((id) => id === expected)) break;
    if (Date.now() >= deadline)
      throw Error("The API and storefront did not both report the expected release");
    await new Promise((done) => setTimeout(done, 20000));
  }
}
for (const [url, valid] of [
  [api + "/ready", (r) => r.status === "ready"],
  [
    api + "/api/products?limit=1",
    (r) =>
      Array.isArray(r.data) &&
      Number.isInteger(r.meta.total) &&
      (r.meta.total > 0 || r.meta.planned === true),
  ],
  [web + "/shop", (html) => html.includes('id="root"')],
  [web + "/sekanae-studio", (html) => html.includes('id="root"')],
]) {
  const start = performance.now();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(40000), redirect: "error" });
    const body = response.headers.get("content-type")?.includes("application/json")
      ? await response.json()
      : await response.text();
    const ms = Math.round(performance.now() - start);
    console.log(url, response.status, ms + " ms");
    if (typeof body === "string" && response.headers.get("content-security-policy") !== policy) {
      console.error("The enforced Content-Security-Policy differs from render.yaml on", url);
      failed = true;
    }
    if (!response.ok || !valid(body) || ms > 10000) failed = true;
  } catch {
    console.error("Unavailable", url);
    failed = true;
  }
}
if (failed) throw Error("Check service readiness, latency and Studio publication status");
