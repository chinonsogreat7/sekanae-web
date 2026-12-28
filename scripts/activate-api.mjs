// Run only after the domain is attached, verified and serving the current API.
import { readFile, writeFile } from "node:fs/promises";
const domain = "https://api.sekanae.co",
  legacy = "https://sekanae-api.onrender.com";
const current = await readFile("render.yaml", "utf8");
for (const path of ["/ready", "/api/products?limit=1"]) {
  const response = await fetch(domain + path, {
    headers: { Origin: "https://sekanae.co" },
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || response.headers.get("access-control-allow-origin") !== "https://sekanae.co")
    throw Error("API or CORS validation failed");
  const body = await response.json();
  if (path === "/ready" ? body.status !== "ready" : !Array.isArray(body.data)) throw Error("Unexpected API");
}
const next = current
  .replaceAll("value: " + legacy, "value: " + domain)
  .replace(
    'key: CROSS_SITE_COOKIES\n        value: "true"',
    'key: CROSS_SITE_COOKIES\n        value: "false"',
  );
await writeFile("render.yaml", next);
console.log(
  "Review the local Render configuration diff and verify Stripe webhook delivery before deployment.",
);
