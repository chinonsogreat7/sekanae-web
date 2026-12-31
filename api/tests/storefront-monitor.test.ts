import assert from "node:assert/strict";
import { test } from "node:test";
import { checkStorefront, createStorefrontMonitor, isProductionStore, probeInterval } from "../src/storefront-monitor.js";

test("only the production storefront is monitored", () => {
  const env = { NODE_ENV: "production", WEB_ORIGIN: "https://sekanae.co" };
  assert.ok(isProductionStore(env));
  assert.equal(isProductionStore({ ...env, NODE_ENV: "test" }), false);
  assert.equal(isProductionStore({ ...env, DEPLOYMENT_STAGE: "staging" }), false);
  assert.equal(isProductionStore({ ...env, WEB_ORIGIN: "https://sekanae.co.example.test" }), false);
});

test("the API checks home, shop and Studio pages and the shared script without credentials or self-requests", async () => {
  const paths: string[] = [];
  let invalid = "";
  const fixture: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://sekanae.co");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.headers, undefined);
    assert.ok(options?.signal);
    paths.push(url.pathname);
    if (url.pathname.startsWith("/assets/")) {
      assert.equal(options?.method, "HEAD");
      return new Response(null, { headers: { "content-type": invalid === "asset" ? "text/html" : "application/javascript" } });
    }
    if (invalid === "gateway") return new Response(null, { status: 503 });
    const canonical = invalid === "fallback" ? url.origin : url.href;
    const entry = invalid === "script" ? "https://other.test/index.js" : "/assets/index-123.js";
    return new Response('<link rel="canonical" href="' + canonical + '"><div id="root"></div><script src="' + entry + '"></script>',
      { headers: { "content-type": "text/html", "content-security-policy":
        invalid === "policy" ? "default-src 'self'" : "media-src 'self' blob: https://res.cloudinary.com" } });
  };
  await checkStorefront(fixture);
  assert.deepEqual(paths, ["/", "/shop", "/sekanae-studio", "/assets/index-123.js"]);
  for (invalid of ["fallback", "gateway", "asset", "script", "policy"]) await assert.rejects(checkStorefront(fixture));
});

test("checks every 20 minutes with no overlap, confirms failures and records recovery", async () => {
  let time = 0, attempts = 0;
  const monitor = createStorefrontMonitor(async () => {
    attempts++;
    if (attempts === 2 || attempts === 3) throw Error("private");
  }, () => time);
  assert.equal(monitor.latest(), undefined);
  const first = monitor.tick();
  assert.equal(await monitor.tick(), undefined);
  assert.equal((await first)?.status, "ok");
  time = probeInterval - 1;
  assert.equal(await monitor.tick(), undefined);
  time++;
  assert.equal((await monitor.tick())?.consecutiveFailures, 1);
  time += 59_999;
  assert.equal(await monitor.tick(), undefined);
  time++;
  const incident = await monitor.tick();
  assert.equal(incident?.consecutiveFailures, 2);
  assert.equal(incident?.lastSuccess, new Date(0).toISOString());
  assert.doesNotMatch(JSON.stringify(incident), /private/);
  time += 60_000;
  assert.equal(await monitor.tick(), undefined);
  time += probeInterval - 60_000;
  const recovered = await monitor.tick();
  assert.equal(recovered?.status, "ok");
  assert.equal(recovered?.lastFailure, incident?.checkedAt);
  assert.equal(recovered?.consecutiveFailures, 0);
  assert.equal(attempts, 4);
});
