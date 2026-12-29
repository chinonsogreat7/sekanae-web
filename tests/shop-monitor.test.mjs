import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { promisify } from "node:util";

test("the monitor requires a direct response and the enforced policy on both storefront pages", async () => {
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
    for (const path of ["/shop", "/sekanae-studio"]) {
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
