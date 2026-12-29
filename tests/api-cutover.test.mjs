import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { activate, checkDomain } from "../scripts/activate-api.mjs";

const blueprint = readFileSync(new URL("../render.yaml", import.meta.url), "utf8");
const revision = "1".repeat(40);
function probe(change) {
  return async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.ok(["GET", "OPTIONS", "POST"].includes(options.method));
    if (options.method === "POST") {
      assert.ok(url.endsWith("/customer/auth/session"));
      assert.equal(options.body, undefined);
      assert.equal(options.headers["X-Sekanae-Client"], "storefront");
    }
    const origin = options.headers.Origin;
    const headers = new Headers({
      "access-control-allow-origin": origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET, POST",
      "access-control-allow-headers": "Content-Type,X-Sekanae-Client",
      "cache-control": "private, no-store",
    });
    const customer = url.endsWith("/customer/auth/session");
    const body = { status: "ready", revision, data: [], error: { code: customer ? "SESSION_NOT_FOUND" : "UNAUTHORIZED" } };
    if (url.startsWith("https://api.sekanae.co/")) change?.({ headers, body, origin, url, method: options.method });
    if (options.method === "OPTIONS") return new Response(null, { status: 204, headers });
    return Response.json(body, { headers, status: url.endsWith("/session") ? 401 : 200 });
  };
}

test("switching requires matching releases and credentialed sessions for both storefront origins", async () => {
  assert.equal(await checkDomain(probe()), revision);
  await assert.rejects(checkDomain(probe(({ body }) => { body.revision = "2".repeat(40); })), /revisions/);
  await assert.rejects(checkDomain(probe(({ headers, origin }) => {
    if (origin.includes("www.")) headers.delete("access-control-allow-credentials");
  })), /credentials/);
  await assert.rejects(checkDomain(probe(({ headers }) => {
    headers.set("access-control-allow-headers", "Content-Type");
  })), /preflight/);
  await assert.rejects(checkDomain(probe(({ headers }) => headers.delete("cache-control"))), /session/);
});

test("the customer session response and Studio preflight must work in a browser", async () => {
  await assert.rejects(checkDomain(probe(({ body, method }) => {
    if (method === "POST") body.error.code = "UNAUTHORIZED";
  })), /session/);
  await assert.rejects(checkDomain(probe(({ headers, method, url }) => {
    if (method === "OPTIONS" && url.endsWith("/admin/session")) headers.set("access-control-allow-methods", "POST");
  })), /preflight/);
  await assert.rejects(checkDomain(probe(({ headers }) => headers.set("cache-control", "private, x-no-store"))), /session/);
});

test("the cutover updates only three URLs and the cookie mode and refuses partial changes", () => {
  const current = blueprint.replaceAll("value: https://api.sekanae.co", "value: https://sekanae-api.onrender.com")
    .replace(/(key: CROSS_SITE_COOKIES\s+value: )"false"/, '$1"true"');
  const next = activate(current);
  assert.equal(blueprint, next, "production must use the same-site API and cookie settings");
  assert.match(blueprint, /connect-src [^"]*https:\/\/api\.sekanae\.co(?: |")/);
  assert.equal(next.match(/value: https:\/\/api\.sekanae\.co/g)?.length, 3);
  assert.match(next, /CROSS_SITE_COOKIES\s+value: "false"/);
  assert.equal(next.split("\n").filter((line, i) => line !== current.split("\n")[i]).length, 4);
  assert.throws(() => activate(next), /Blueprint/);
  assert.throws(() => activate(current.replace("key: VITE_API_URL", "key: OTHER")), /Blueprint/);
  assert.throws(() => activate(current.replace("key: VITE_API_URL", "key: API_PUBLIC_URL")), /Blueprint/);
  assert.throws(() => activate(current.replace("- key: CROSS_SITE_COOKIES", "# - key: CROSS_SITE_COOKIES")), /Blueprint/);
  assert.throws(() => activate(current.replace("name: sekanae-api", "name: different-service")), /Blueprint/);
  assert.throws(() => activate(current.replace("- api.sekanae.co", "# - api.sekanae.co")), /Blueprint/);
});
