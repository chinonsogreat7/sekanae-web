import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

class ExportError extends Error {}

// Render keeps the archive. Never follow, print or persist a signed download URL.
export async function ensureDailyExport({ key, database, request = fetch, now = Date.now, sleep = delay }) {
  if (!key || /\s/.test(key) || !/^dpg-[a-z0-9-]+$/.test(database ?? ""))
    throw new ExportError("Check the render-backups environment secrets");

  const endpoint = "https://api.render.com/v1/postgres/" + database + "/export";
  const headers = { Authorization: "Bearer " + key, Accept: "application/json" };
  async function call(method, expected) {
    const response = await request(endpoint, {
      method, headers, redirect: "error", signal: AbortSignal.timeout(15000),
    }).catch(() => { throw new ExportError("Render export request failed"); });
    if (response.status !== expected)
      throw new ExportError("Render export " + method + " returned HTTP " + response.status);
    return response;
  }
  async function list() {
    const response = await call("GET", 200);
    const entries = await response.json().catch(() => null);
    if (!Array.isArray(entries)) throw new ExportError("Invalid Render export list");
    return entries.map(entry => {
      const { id, createdAt, url } = entry ?? {};
      const time = typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
      if (typeof id !== "string" || !id || !Number.isFinite(time) || time > now() + 60000)
        throw new ExportError("Invalid Render export metadata");
      return { id, time, ready: typeof url === "string" && url.startsWith("https://") };
    });
  }

  const start = now();
  const midnight = new Date(start).setUTCHours(0, 0, 0, 0);
  const before = await list();
  const today = before.filter(item => item.time >= midnight);
  const completed = today.find(item => item.ready);
  if (completed) return { createdAt: new Date(completed.time).toISOString(), requested: false };

  // A retry can join a pending export. Never retry a POST with an ambiguous result.
  const pending = today.find(item => !item.ready);
  const previous = new Set(before.map(item => item.id));
  if (!pending) await call("POST", 202);
  const deadline = start + 12 * 60000;
  while (now() < deadline) {
    await sleep(15000);
    const result = (await list()).find(item => item.ready &&
      ((pending && item.id === pending.id) ||
       (!previous.has(item.id) && item.time >= start - 60000)));
    if (result) return { createdAt: new Date(result.time).toISOString(), requested: !pending };
  }
  throw new ExportError("No completed export appeared within 12 minutes. Check Render Recovery");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { createdAt, requested } = await ensureDailyExport({
      key: process.env.RENDER_EXPORT_KEY, database: process.env.RENDER_POSTGRES_ID,
    });
    console.log(requested ? "New export ready on Render" : "Existing export ready on Render", createdAt);
  } catch (error) {
    // Do not log provider response bodies, network diagnostics or thrown input.
    console.error(error instanceof ExportError ? error.message : "Unexpected Render export failure");
    process.exitCode = 1;
  }
}
