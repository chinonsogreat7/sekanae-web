import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { promisify } from "node:util";
import { monitorFetch, waitForRelease } from "../scripts/monitor-http.mjs";

const api = "https://api.example.test";
const web = "https://example.test";

test("a temporary network error or gateway failure gets one retry with a fresh timeout", async () => {
  for (const first of [new Error("reset", { cause: { code: "ECONNRESET" } }),
    new DOMException("timeout", "TimeoutError"), new Response(null, { status: 503 })]) {
    const attempts = [], waits = [];
    const probe = monitorFetch(async (url, options) => {
      assert.equal(url, api + "/ready");
      assert.equal(options.redirect, "error");
      attempts.push(options.signal);
      if (attempts.length > 1) return new Response(null, { status: 502 });
      if (first instanceof Error) throw first;
      return first;
    }, async ms => waits.push(ms));
    assert.equal((await probe(api + "/ready")).status, 502);
    assert.deepEqual(waits, [1500]);
    assert.equal(attempts.length, 2);
    assert.notEqual(attempts[0], attempts[1]);
  }
});

test("authentication failures, redirects, throttling and POSTs never get replayed", async () => {
  for (const [status, options, headers] of [
    [401], [403], [302], [429], [503, {}, { "Retry-After": "30" }],
    [503, { method: "POST" }], [502, { headers: { Cookie: "fixture" } }],
    [504, { headers: { Authorization: "fixture" } }],
  ]) {
    const probe = monitorFetch(async () => new Response(null, { status, headers }), assert.fail);
    assert.equal((await probe(api + "/session", options)).status, status);
  }
  const blocked = monitorFetch(async () => { throw new TypeError("redirect blocked"); }, assert.fail);
  await assert.rejects(blocked(api), /redirect blocked/);
});

test("the release check allows a cold start and a rollout but fails a sustained outage early", async () => {
  let time = 0;
  const wait = request => waitForRelease(api, web, "current", {
    request, now: () => time, sleep: async ms => { time += ms; },
  });
  await wait(async (url, options) => {
    assert.equal(options.redirect, "error");
    if (url.startsWith(api) && time < 60000) throw Error("starting");
    return Response.json({ revision: time < 180000 ? "previous" : "current" });
  });
  assert.equal(time, 180000);
  time = 0;
  await assert.rejects(wait(async url => url.startsWith(api)
    ? new Response(null, { status: 503 })
    : Response.json({ revision: "current" })), /Unavailable release endpoint.*\/ready/);
  assert.ok(time >= 90000 && time <= 110000);
  time = 0;
  await assert.rejects(wait(async () => Response.json({ revision: "previous" })), /expected release/);
  assert.equal(time, 12 * 60000);
});

test("the monitor requires a direct response and the enforced policy on home, shop and Studio", async () => {
  const policy = readFileSync("render.yaml", "utf8").match(/name: Content-Security-Policy\s+value: "([^"]+)"/)[1];
  let reportOnly, redirect, stale, denyCredentials, missingEntry;
  const server = createServer((req, res) => {
    if (req.url === "/ready" || req.url === "/api/products?limit=1") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ status: "ready", data: [], meta: { total: 0, planned: true } }));
    } else if (req.url.endsWith("/session")) {
      const customer = req.url.includes("/customer/");
      res.setHeader("access-control-allow-origin", req.headers.origin);
      if (!denyCredentials) res.setHeader("access-control-allow-credentials", "true");
      res.setHeader("access-control-allow-methods", customer ? "POST" : "GET");
      res.setHeader("access-control-allow-headers", "Content-Type,X-Sekanae-Client");
      if (req.method === "OPTIONS") return res.writeHead(204).end();
      res.writeHead(401, { "cache-control": "private, no-store", "content-type": "application/json" });
      res.end(JSON.stringify({ error: { code: customer ? "SESSION_NOT_FOUND" : "UNAUTHORIZED" } }));
    } else if (req.url === redirect) {
      res.writeHead(302, { location: "/" }).end();
    } else if (req.url === "/assets/index-shop.js") {
      res.setHeader("content-type", "text/javascript");
      res.end(JSON.stringify(stale ? "https://wrong.example" : "http://" + req.headers.host));
    } else {
      res.setHeader("content-type", "text/html");
      res.setHeader(req.url === reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy", policy);
      res.end('<div id="root"></div>' + (missingEntry ? "" : '<script type="module" src="/assets/index-shop.js"></script>'));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    const check = () => promisify(execFile)(process.execPath, ["scripts/check-shop.mjs"], {
      env: { WEB_ORIGIN: origin, API_PUBLIC_URL: origin }, timeout: 10000,
    });
    await check();
    for (const path of ["/", "/shop", "/sekanae-studio"]) {
      reportOnly = path;
      await assert.rejects(check(), /enforced Content-Security-Policy differs/);
    }
    reportOnly = undefined;
    redirect = "/sekanae-studio";
    await assert.rejects(check(), /Unavailable/);
    redirect = "/assets/index-shop.js";
    await assert.rejects(check(), /fetch failed/);
    redirect = undefined;
    stale = true;
    await assert.rejects(check(), /Unexpected storefront API/);
    stale = false;
    missingEntry = true;
    await assert.rejects(check(), /Check service readiness/);
    missingEntry = false;
    denyCredentials = true;
    await assert.rejects(check(), /credentials policy/);
  } finally {
    server.close();
  }
});
