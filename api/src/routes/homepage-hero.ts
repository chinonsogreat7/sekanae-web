import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defaultHero, heroLimits, heroLinks, heroVideoBytes, type HeroRecord } from "../../../packages/catalog/src/hero.js";
import { getAdminActorEmail, requireAdmin } from "../auth/admin.js";
import { config } from "../config.js";
import { getPool, hasDatabase } from "../db/pool.js";
import { ok } from "../http.js";
import { recordAuditLog } from "../repositories/audit-repository.js";
import { uploadToCloudinary } from "./admin-media.js";

const key = "homepage_hero";
const initial: HeroRecord = { revision: 0, live: defaultHero, draft: null };

// Accept versioned originals from this store's media account only, without redirects or transformations.
function hosted(kind: "video" | "image") {
  return z.string().max(1024).refine(value => {
    if (!value) return true;
    const cloud = config.CLOUDINARY_CLOUD_NAME;
    const origin = `https://res.cloudinary.com/${cloud}/${kind}/upload/`;
    if (!cloud || !value.startsWith(origin)) return false;
    const path = value.slice(origin.length);
    return /^v\d+\/(?:[\w-]+\/)*[\w-]+\.[a-z0-9]+$/i.test(path) &&
      (kind === "video" ? /\.mp4$/i : /\.(?:png|webp|jpe?g|avif)$/i).test(path);
  });
}

const linkSchema = z.enum(Object.keys(heroLinks) as [keyof typeof heroLinks]);
const heroSchema = z.strictObject({
  title: z.string().trim().min(1).max(heroLimits.title),
  description: z.string().trim().max(heroLimits.description),
  primaryLabel: z.string().trim().min(1).max(heroLimits.primaryLabel),
  primaryPath: linkSchema,
  secondaryLabel: z.string().trim().max(heroLimits.secondaryLabel),
  secondaryPath: linkSchema,
  image: hosted("image"),
  imageAlt: z.string().trim().max(heroLimits.imageAlt),
  desktopVideo: hosted("video"),
  mobileVideo: hosted("video"),
}).refine(hero => !hero.image || hero.imageAlt.length > 0, { path: ["imageAlt"], message: "Describe the banner image." });

const revisionSchema = z.number().int().nonnegative();
const changeSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("discard"), revision: revisionSchema }),
  z.strictObject({ action: z.enum(["save", "publish"]), revision: revisionSchema, hero: heroSchema }),
]);

async function readHero(): Promise<HeroRecord> {
  if (!hasDatabase()) return initial;
  const { rows } = await getPool().query<{ value: HeroRecord }>("select value from store_settings where key=$1", [key]);
  return rows[0]?.value ?? initial;
}

export async function registerHeroRoutes(app: FastifyInstance) {
  app.get("/homepage-hero", async () => ok((await readHero()).live));

  app.get("/admin/content/hero", { onRequest: requireAdmin }, async () => ok(await readHero()));

  app.post("/admin/content/hero", { onRequest: requireAdmin, bodyLimit: 16384 }, async (request, reply) => {
    const change = changeSchema.parse(request.body);
    const { revision, action } = change;
    const actorEmail = getAdminActorEmail(request);
    const client = await getPool().connect();
    try {
      await client.query("begin");
      // Seed only on first edit. The row lock also serializes two first-time editors.
      await client.query("insert into store_settings (key, value) values ($1,$2) on conflict (key) do nothing", [key, initial]);
      const { rows: [{ value }] } = await client.query<{ value: HeroRecord }>(
        "select value from store_settings where key=$1 for update", [key],
      );
      if (revision !== value.revision) {
        await client.query("rollback");
        return reply.status(409).send({ error: { code: "HERO_CHANGED", message: "The banner changed in another session. Reload the latest version before saving." } });
      }
      const next: HeroRecord = {
        revision: revision + 1,
        live: change.action === "publish" ? change.hero : value.live,
        draft: change.action === "save" ? change.hero : null,
      };
      await client.query("update store_settings set value=$2, updated_by=$3, updated_at=now() where key=$1", [key, next, actorEmail]);
      await recordAuditLog({
        actorEmail, action, entityType: key, entityId: key,
        summary: { save: "Saved homepage banner draft", publish: "Published homepage banner", discard: "Discarded homepage banner draft" }[action],
        metadata: { revision: next.revision },
      }, client);
      await client.query("commit");
      return ok(next);
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  });

  app.addContentTypeParser("video/mp4", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
  app.post("/admin/content/hero/video", { onRequest: requireAdmin, bodyLimit: heroVideoBytes }, async (request, reply) => {
    const buffer = request.body;
    if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.toString("ascii", 4, 8) !== "ftyp") {
      return reply.status(400).send({ error: { code: "INVALID_VIDEO", message: "Choose a valid MP4 video." } });
    }
    const upload = await uploadToCloudinary({ buffer, fileName: "hero.mp4", contentType: "video/mp4" }, "video");
    return ok({ url: hosted("video").parse(upload.url) });
  });
}
