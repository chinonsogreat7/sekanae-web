import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { defaultHero } from "../../../packages/catalog/src/hero.js";

export async function verifyHero(app: FastifyInstance, pool: Pool, headers: { authorization: string }) {
  const { config } = await import("../../src/config.js");
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_SECRET, CLOUDINARY_API_KEY } = config;
  Object.assign(config, { CLOUDINARY_CLOUD_NAME: "fixture", CLOUDINARY_API_SECRET: "mock", CLOUDINARY_API_KEY: "mock" });
  const url = "/api/admin/content/hero";
  const current = async () => {
    const response = await app.inject({ url: "/api/homepage-hero" });
    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers["cache-control"]), /no-store/);
    assert.deepEqual(Object.keys(response.json()), ["data"]);
    return response.json().data;
  };
  const edit = (payload: object) => app.inject({ url, headers, method: "POST", payload });
  const upload = (payload: Buffer) => app.inject({
    url: url + "/video", method: "POST", headers: { ...headers, "content-type": "video/mp4" }, payload,
  });
  const mp4 = Buffer.from("0000ftypisom");
  const desktopVideo = "https://res.cloudinary.com/fixture/video/upload/v123/sekanae/products/film.mp4";
  const hero = { ...defaultHero, title: "Daily favourites", desktopVideo };
  const original = global.fetch;
  try {
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.equal((await app.inject({ url, method: "POST", payload: {} })).statusCode, 401);
    assert.equal((await app.inject({ url: url + "/video", method: "POST", payload: {} })).statusCode, 401);
    assert.deepEqual(await current(), defaultHero);
    assert.equal((await edit({ action: "publish", revision: 0 })).statusCode, 400);
    assert.equal((await edit({ action: "discard", hero, revision: 0 })).statusCode, 400);
    assert.equal((await edit({ action: "save", hero, revision: -1 })).statusCode, 400);
    assert.equal((await upload(Buffer.from("invalid"))).statusCode, 400);
    let duration = 31;
    let width = 1280;
    global.fetch = async (address, options) => {
      assert.equal(address, "https://api.cloudinary.com/v1_1/fixture/video/upload");
      assert.ok(options?.body instanceof FormData);
      assert.equal(options.body.get("allowed_formats"), "mp4");
      return Response.json({ secure_url: desktopVideo, resource_type: "video", format: "mp4", duration, width, height: 720 });
    };
    assert.equal((await upload(mp4)).statusCode, 400);
    duration = 12;
    width = 0;
    assert.equal((await upload(mp4)).statusCode, 400);
    width = 1280;
    assert.deepEqual((await upload(mp4)).json().data, { url: desktopVideo });
    global.fetch = original;

    for (const invalid of [
      { title: " " }, { title: "x".repeat(81) }, { primaryLabel: " " }, { primaryPath: "//other.example" }, { secondaryPath: "/sekanae-studio" },
      { desktopVideo: desktopVideo.replace("fixture", "another") }, { desktopVideo: desktopVideo + "?token=x" },
      { mobileVideo: "https://example.test/watch.mp4" }, { image: desktopVideo.replace("video/", "image/").replace(".mp4", ".jpg") },
    ]) {
      assert.equal((await edit({ action: "save", hero: { ...hero, ...invalid }, revision: 0 })).statusCode, 400);
    }
    const first = await Promise.all([0, 1].map(() => edit({ action: "save", hero, revision: 0 })));
    assert.deepEqual(first.map(r => r.statusCode).sort(), [200, 409]);
    assert.deepEqual((await app.inject({ url, headers })).json().data, { live: defaultHero, draft: hero, revision: 1 });
    assert.deepEqual(await current(), defaultHero);
    assert.equal((await edit({ action: "publish", revision: 0, hero })).statusCode, 409);
    assert.equal((await edit({ action: "publish", revision: 1, hero })).statusCode, 200);
    assert.deepEqual(await current(), hero);
    assert.equal((await edit({ action: "save", revision: 2, hero: defaultHero })).statusCode, 200);
    assert.deepEqual(await current(), hero);
    assert.deepEqual((await edit({ action: "discard", revision: 3 })).json().data, { live: hero, draft: null, revision: 4 });
    assert.deepEqual(await current(), hero);
    assert.equal((await edit({ action: "publish", revision: 4, hero: defaultHero })).statusCode, 200);
    assert.deepEqual(await current(), defaultHero);
    assert.equal((await pool.query("select id from audit_logs where entity_type='homepage_hero'")).rowCount, 5);
  } finally {
    global.fetch = original;
    Object.assign(config, { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_SECRET, CLOUDINARY_API_KEY });
  }
}
