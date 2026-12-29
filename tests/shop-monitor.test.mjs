import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { promisify } from "node:util";

test("the monitor requires a direct response and the enforced policy on both storefront pages", async () => {
  const policy = readFileSync("render.yaml", "utf8").match(/name: Content-Security-Policy\s+value: "([^"]+)"/)[1];
  let reportOnly, redirect;
  const server = createServer((req, res) => {
    if (req.url === "/ready" || req.url === "/api/products?limit=1") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ status: "ready", data: [], meta: { total: 0, planned: true } }));
    } else if (req.url === redirect) {
      res.writeHead(302, { location: "/" }).end();
    } else {
      res.setHeader("content-type", "text/html");
      res.setHeader(req.url === reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy", policy);
      res.end('<div id="root"></div>');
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
  } finally {
    server.close();
  }
});
