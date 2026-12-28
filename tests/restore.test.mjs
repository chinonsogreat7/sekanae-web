import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { dumpSource } from "../scripts/dump-source.mjs";

test("remote dumps always verify TLS, use a read-only session and isolate credentials", () => {
  for (const container of [undefined, "postgres-service"]) {
    const source = {
      DATABASE_URL: "postgres://reader:private%40value@db.example.test:5433/orders?sslmode=disable",
      PG_CONTAINER: container,
      AWS_SECRET_ACCESS_KEY: "unrelated",
      PGHOSTADDR: "192.0.2.1",
    };
    let called = false;
    dumpSource(source, (cmd, args, { env, stdio }) => {
      called = true;
      assert.equal(cmd, container ? "docker" : "pg_dump");
      assert.equal(env.PGSSLMODE, "verify-full");
      assert.equal(env.PGSSLROOTCERT, "system");
      assert.equal(env.PGPASSWORD, "private@value");
      assert.equal(env.PGPORT, "5433");
      assert.equal(env.PGDATABASE, "orders");
      assert.equal(env.PGHOST, "db.example.test");
      assert.match(env.PGOPTIONS, /default_transaction_read_only=on/);
      assert.equal(env.PGHOSTADDR, undefined);
      assert.equal(env.AWS_SECRET_ACCESS_KEY, undefined);
      assert.equal(env.DATABASE_URL, undefined);
      assert.deepEqual(stdio, ["ignore", "inherit", "ignore"]);
      assert.doesNotMatch(args.join(" "), /private|reader|db\.example|unrelated/);
      if (container) {
        assert.ok(args.includes("PGPASSWORD") && args.includes("PGSSLROOTCERT"));
        assert.equal(args[args.indexOf(container) + 1], "pg_dump");
      }
      return { status: 0 };
    });
    assert.ok(called);
  }
});

test("source errors are fatal and unsupported options never reach pg_dump", () => {
  const url = "postgres://reader:secret@127.0.0.1/fixtures";
  for (const option of ["?hostaddr=example", "?sslmode=prefer&sslmode=disable", "#fragment", "/second"]) {
    assert.throws(() => dumpSource({ DATABASE_URL: url + option }, () => assert.fail()), /Unsupported/);
  }
  assert.throws(() => dumpSource({ DATABASE_URL: url }, () => ({ status: 1 })), /Export failed/);
  const invalid = spawnSync(process.execPath, ["scripts/dump-source.mjs"], {
    env: { DATABASE_URL: "secret-invalid-input" }, encoding: "utf8",
  });
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout + invalid.stderr, "");
});

test("restore refuses non-loopback targets and address or service overrides before connecting", () => {
  for (const overrides of [{ PGHOST: "db.example.test" }, { PGHOSTADDR: "127.0.0.1" }, { PGSERVICE: "other" }]) {
    const result = spawnSync("bash", ["scripts/restore-drill.sh"], {
      env: { PGHOST: "127.0.0.1", PGUSER: "local", DATABASE_URL: "unused", ...overrides },
      encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Restore target must be loopback/);
  }
});
