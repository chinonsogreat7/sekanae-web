import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { gunzipSync } from "node:zlib";

test("API sends a release and route template to a loopback Sentry receiver without account context", async () => {
  const reports: string[] = [];
  const receiver = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      reports.push((req.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body).toString());
      res.end("{}");
    });
  });
  receiver.listen(0, "127.0.0.1");
  await once(receiver, "listening");
  try {
    const address = receiver.address();
    assert.ok(address && typeof address === "object");
    process.env.NODE_ENV = "test";
    process.env.SENTRY_DSN = `http://abc@127.0.0.1:${address.port}/123`;
    process.env.RENDER_GIT_COMMIT = "synthetic-release";
    const { reportFailure } = await import("../src/monitor.js");
    const sentry = await import("@sentry/node");
    sentry.withScope(scope => {
      scope.setUser({ email: "sentinel@example.test" });
      scope.setExtra("customer", "sentinel");
      scope.setContext("example", { note: "sentinel" });
      scope.setTag("customer", "sentinel");
      scope.setTransactionName("/orders/sentinel");
      scope.setFingerprint(["sentinel"]);
      reportFailure("/api/admin/orders/:id");
    });
    await sentry.close(3000);
    assert.equal(reports.length, 1);
    assert.match(reports[0], /Service failure/);
    assert.match(reports[0], /synthetic-release/);
    assert.ok(reports[0].includes("/api/admin/orders/:id"));
    assert.doesNotMatch(reports[0], /sentinel/);
  } finally {
    receiver.close();
  }
});
