// A check is always read-only. Applying edits only the reviewed Blueprint.
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const domain = "https://api.sekanae.co";
const legacy = "https://sekanae-api.onrender.com";
const storefront = "https://sekanae.co";

async function probe(request, host, path, origin, expected = 200, method = "GET", headers = {}) {
  const response = await request(host + path, {
    method, headers: { Origin: origin, ...headers }, redirect: "error",
    signal: AbortSignal.timeout(15000), cache: "no-store",
  });
  if (response.status !== expected ||
      response.headers.get("access-control-allow-origin") !== origin ||
      response.headers.get("access-control-allow-credentials") !== "true") {
    throw Error("Unexpected response or credentials policy for " + origin + " on " + path);
  }
  return response;
}

export async function checkBrowserAccess(host, origin, request = fetch) {
  async function checkSession(path, method, expectedCode) {
    const preflight = await probe(request, host, path, origin, 204, "OPTIONS", {
      "Access-Control-Request-Method": method,
      "Access-Control-Request-Headers": "content-type,x-sekanae-client",
    });
    const permits = (header, name) =>
      preflight.headers.get("access-control-allow-" + header)?.split(",").some(v => v.trim().toLowerCase() === name);
    if (!permits("methods", method.toLowerCase()) || !permits("headers", "content-type") ||
        !permits("headers", "x-sekanae-client")) throw Error("Incomplete session preflight on " + path);
    // The customer POST only validates an existing cookie. No credentials are sent.
    const anonymous = await probe(request, host, path, origin, 401, method, { "X-Sekanae-Client": "storefront" });
    const noStore = anonymous.headers.get("cache-control")?.split(",").some(v => v.trim().toLowerCase() === "no-store");
    if (!noStore || (await anonymous.json()).error?.code !== expectedCode)
      throw Error("Unexpected anonymous session response on " + path);
  }
  await Promise.all([
    checkSession("/api/customer/auth/session", "POST", "SESSION_NOT_FOUND"),
    checkSession("/api/admin/session", "GET", "UNAUTHORIZED"),
  ]);
}

export async function checkDomain(request = fetch) {
  const revisions = await Promise.all([legacy, domain].map(async host => {
    const { status, revision } = await (await probe(request, host, "/ready", storefront)).json();
    if (status !== "ready" || !/^[a-f0-9]{40}$/.test(revision)) throw Error("Missing ready revision");
    return revision;
  }));
  if (revisions[0] !== revisions[1]) throw Error("API revisions differ");
  for (const origin of [storefront, "https://www.sekanae.co"]) {
    const products = await (await probe(request, domain, "/api/products?limit=1", origin)).json();
    if (!Array.isArray(products.data)) throw Error("Unexpected catalog");
    await checkBrowserAccess(domain, origin, request);
  }
  return revisions[0];
}

export function activate(current) {
  // Match the reviewed services and their exact settings while preserving comments and formatting.
  const expected = new Map([
    ["sekanae-web/VITE_API_URL", legacy],
    ["sekanae-api/API_PUBLIC_URL", legacy],
    ["sekanae-api/CROSS_SITE_COOKIES", '"true"'],
    ["sekanae-cart-reminders/API_PUBLIC_URL", legacy],
  ]);
  const lines = current.split("\n");
  const mismatch = () => { throw Error("Review the current Blueprint before switching"); };
  let service, attached = false;
  for (const [i, line] of lines.entries()) {
    if (line.startsWith("  - type: ")) service = lines[i + 1]?.match(/^    name: (\S+)$/)?.[1];
    if (service === "sekanae-api" && line === "      - api.sekanae.co" && lines[i - 1] === "    domains:")
      attached = true;
    const key = line.match(/^      - key: (VITE_API_URL|API_PUBLIC_URL|CROSS_SITE_COOKIES)$/)?.[1];
    if (!key) continue;
    const setting = service + "/" + key;
    const before = expected.get(setting);
    if (!before || lines[i + 1] !== "        value: " + before) mismatch();
    lines[i + 1] = "        value: " + (before === legacy ? domain : '"false"');
    expected.delete(setting);
  }
  if (!attached || expected.size) mismatch();
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2] ?? "--check";
  if (!["--check", "--apply"].includes(mode) || process.argv.length > 3)
    throw Error("Choose --check or --apply");
  try {
    console.log("API, TLS, credentialed CORS and anonymous customer and Studio checks passed for", await checkDomain());
    if (mode === "--apply") {
      await writeFile("render.yaml", activate(await readFile("render.yaml", "utf8")));
      console.log("Review the local diff, Render settings and Stripe endpoint before deployment.");
    }
  } catch (error) {
    console.error("API cutover stopped.", error.cause?.code ?? error.message);
    process.exitCode = 1;
  }
}
