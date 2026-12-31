import assert from "node:assert/strict";
import test from "node:test";
import { ensureDailyExport } from "../scripts/render-export.mjs";

const start = Date.parse("2026-12-29T03:36:00Z");
const today = { id: "new", createdAt: new Date(start).toISOString(), url: "https://archive.invalid/private" };
const old = { ...today, id: "previous", createdAt: "2026-12-28T23:59:00Z" };

function fixture(...responses) {
  let time = start;
  const calls = [];
  const run = (overrides = {}) => ensureDailyExport({
    key: "test-only", database: "dpg-fixture", now: () => time,
    sleep: async ms => { time += ms; },
    async request(url, options) {
      calls.push({ url, options });
      const response = responses.length > 1 ? responses.shift() : responses[0];
      if (response instanceof Error) throw response;
      if (typeof response === "number") return new Response("sensitive", { status: response });
      return Response.json(response);
    },
    ...overrides,
  });
  return { run, calls };
}

test("a new export must have a new ID, recent date and ready link on Render", async () => {
  const { run, calls } = fixture([old], 202, [old], [{ ...today, url: null }], [today, old]);
  assert.deepEqual(await run(), { createdAt: today.createdAt, requested: true });
  assert.deepEqual(calls.map(c => c.options.method), ["GET", "POST", "GET", "GET", "GET"]);
  for (const { url, options } of calls) {
    assert.equal(url, "https://api.render.com/v1/postgres/dpg-fixture/export");
    assert.equal(options.headers.Authorization, "Bearer test-only");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal);
  }
});

test("reruns reuse ready exports and join an export in progress without requesting another", async () => {
  for (const first of [today, { ...today, url: undefined }]) {
    const { run, calls } = fixture([old, first], [today]);
    assert.deepEqual(await run(), { createdAt: today.createdAt, requested: false });
    assert.ok(calls.every(c => c.options.method === "GET"));
  }
});

test("old, reused and incomplete records cannot prove a new backup", async () => {
  const { run, calls } = fixture([old], 202, [
    { ...old, id: "different" }, { ...today, id: old.id }, { ...today, url: "" },
  ]);
  await assert.rejects(run(), /No completed export/);
  assert.equal(calls.filter(c => c.options.method === "POST").length, 1);
});

test("fail closed on missing secrets, an invalid database ID or invalid metadata", async () => {
  const { run, calls } = fixture([{ ...old, createdAt: "bad-date" }]);
  for (const config of [{ key: "" }, { database: "dpg-a/../other" }, { database: "" }])
    await assert.rejects(run(config), /environment secrets/);
  assert.equal(calls.length, 0);
  await assert.rejects(run(), /Invalid Render export metadata/);
  assert.equal(calls.length, 1);
  await assert.rejects(fixture({ url: today.url }).run(), /Invalid Render export list/);
});

test("failed requests never retry a POST or include provider details in errors", async () => {
  for (const status of [302, 403, 409, 429, 500, Error("sensitive " + today.url)]) {
    const { run, calls } = fixture([], status);
    await assert.rejects(run(), error => {
      assert.match(error.message, /^Render export/);
      assert.doesNotMatch(error.message, /sensitive|private|test-only/);
      return true;
    });
    assert.equal(calls.length, 2);
  }
});

test("missed timers can catch up later without creating a second export and UTC rollover resets eligibility", async () => {
  let time = start, created = 0;
  const exports = [];
  const run = () => ensureDailyExport({
    key: "fixture", database: "dpg-fixture", now: () => time, sleep: async ms => { time += ms; },
    async request(_, { method }) {
      if (method === "GET") return Response.json(exports);
      exports.push({ ...today, id: String(++created), createdAt: new Date(time).toISOString() });
      return new Response(null, { status: 202 });
    },
  });
  time += 6 * 3600000;
  assert.equal((await run()).requested, true);
  time += 6 * 3600000;
  assert.equal((await run()).requested, false);
  time = start + 86400000;
  assert.equal((await run()).requested, true);
  assert.equal(created, 2);
});
