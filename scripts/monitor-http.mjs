import { setTimeout as delay } from "node:timers/promises";

const transient = new Set(["ECONNRESET", "EAI_AGAIN", "ETIMEDOUT", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"]);

// Used only for public, signed-out probes. Never replay a form or credentialed request.
export function monitorFetch(request = fetch, sleep = delay) {
  return async (url, options = {}) => {
    const { method = "GET", body, headers } = options;
    const fields = new Headers(headers);
    const safe = ["GET", "OPTIONS"].includes(method) && body == null &&
      !fields.has("authorization") && !fields.has("cookie");
    const attempt = () => request(url, {
      ...options, redirect: "error", signal: AbortSignal.timeout(15000),
    });
    let reason;
    try {
      const response = await attempt();
      if (!safe || ![408, 500, 502, 503, 504].includes(response.status) ||
          response.headers.has("retry-after")) return response;
      reason = "HTTP " + response.status;
      await response.body?.cancel();
    } catch (error) {
      if (!safe || (error.name !== "TimeoutError" && !transient.has(error.cause?.code))) throw error;
      reason = error.name === "TimeoutError" ? "timeout" : error.cause.code;
    }
    console.warn("Retrying", new URL(url).pathname, "after", reason);
    await sleep(1500);
    return attempt();
  };
}

// Allow time for a real rollout, but report a sustained outage much sooner.
export async function waitForRelease(api, web, expected, { request = fetch, now = Date.now, sleep = delay } = {}) {
  const endpoints = [api + "/ready", web + "/release.json"];
  const deadline = now() + 12 * 60000;
  const missingSince = new Map();
  for (;;) {
    const revisions = await Promise.all(endpoints.map(async url => {
      const started = now();
      try {
        const response = await request(url, {
          signal: AbortSignal.timeout(15000), cache: "no-cache", redirect: "error",
        });
        if (response.ok) {
          const { revision } = await response.json();
          if (typeof revision === "string" && revision) {
            missingSince.delete(url);
            return revision;
          }
        }
      } catch {
        // A sleeping API may need more than one request to start.
      }
      if (!missingSince.has(url)) missingSince.set(url, started);
      if (now() - missingSince.get(url) >= 90000)
        throw Error("Unavailable release endpoint for at least 90 seconds: " + url);
    }));
    if (revisions.every(id => id === expected)) return;
    if (now() >= deadline) throw Error("The API and storefront did not both report the expected release");
    await sleep(20000);
  }
}
