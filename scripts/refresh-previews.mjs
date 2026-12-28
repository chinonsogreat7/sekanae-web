import { catalogSignature } from "./catalog-signature.mjs";
const api = process.env.API_PUBLIC_URL || "https://sekanae-api.onrender.com";
const release = await fetch("https://sekanae.co/release.json", { signal: AbortSignal.timeout(40000) }).then(
  (r) => r.json(),
);
if (!release.catalog) throw Error("Missing static catalog signature");
const products = [];
for (let offset = 0; ; offset += 100) {
  const response = await fetch(api + "/api/products?limit=100&offset=" + offset, {
    signal: AbortSignal.timeout(40000),
  });
  if (!response.ok) throw Error("Catalog unavailable");
  const { data, meta } = await response.json();
  products.push(...data.filter((p) => p.status !== "draft" && /^[a-z0-9][a-z0-9_-]*$/i.test(p.slug)));
  if (data.length < 100 || offset + 100 >= meta.total) break;
}
if (release.catalog !== catalogSignature(products)) {
  if (!process.env.STATIC_DEPLOY_HOOK) throw Error("Catalog changed. Rebuild the static site.");
  const res = await fetch(process.env.STATIC_DEPLOY_HOOK, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  }).catch(() => null);
  if (!res?.ok) throw Error("Static rebuild could not start");
  console.log("Requested a catalog preview rebuild.");
}
