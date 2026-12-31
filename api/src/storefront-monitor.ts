// This check runs inside the existing API process. Never probe the API itself,
// keep it awake, perform authenticated requests or follow a redirect.
const origin = "https://sekanae.co";
export const probeInterval = 20 * 60_000;

export function isProductionStore(env: {
  NODE_ENV: string; DEPLOYMENT_STAGE?: string; WEB_ORIGIN: string;
}) {
  return env.NODE_ENV === "production" && (!env.DEPLOYMENT_STAGE || env.DEPLOYMENT_STAGE === "production")
    && new URL(env.WEB_ORIGIN).origin === origin;
}

export async function checkStorefront(request = fetch) {
  const entries = new Set<string>();
  const signal = AbortSignal.timeout(20_000);
  for (const path of ["/", "/shop", "/sekanae-studio"]) {
    const response = await request(origin + path, { redirect: "error", signal, cache: "no-store" });
    if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/html")) {
      await response.body?.cancel();
      throw Error("Page unavailable");
    }
    const html = await response.text();
    const media = response.headers.get("content-security-policy")?.split(";")
      .map(rule => rule.trim().split(/\s+/)).find(([name]) => name === "media-src");
    if (!media || !media.includes("blob:") || !media.includes("https://res.cloudinary.com"))
      throw Error("Missing storefront media policy");
    const entry = html.match(/<script\b[^>]*\bsrc="(\/assets\/index-[\w-]+\.js)"/)?.[1];
    if (!entry || !html.includes('id="root"') ||
        !html.includes('rel="canonical" href="' + origin + path + '"')) throw Error("Unexpected page");
    entries.add(entry);
  }
  for (const entry of entries) {
    const asset = await request(origin + entry, { method: "HEAD", redirect: "error", signal });
    if (asset.status !== 200 || !asset.headers.get("content-type")?.includes("javascript"))
      throw Error("Missing storefront script");
  }
}

export type StorefrontResult = {
  status: "ok" | "failed";
  checkedAt: string;
  consecutiveFailures: number;
  lastSuccess?: string;
  lastFailure?: string;
};

export function createStorefrontMonitor(check = checkStorefront, now = Date.now) {
  let last: StorefrontResult | undefined;
  let running = false;
  let next = 0;
  return {
    latest: () => last,
    async tick() {
      const start = now();
      if (running || start < next) return;
      running = true;
      try {
        let ok = true;
        try {
          await check();
        } catch {
          // Keep exception details, response bodies and headers out of public status.
          ok = false;
        }
        const checkedAt = new Date(now()).toISOString();
        last = {
          status: ok ? "ok" : "failed",
          checkedAt,
          consecutiveFailures: ok ? 0 : (last?.consecutiveFailures ?? 0) + 1,
          lastSuccess: ok ? checkedAt : last?.lastSuccess,
          lastFailure: ok ? last?.lastFailure : checkedAt,
        };
        // Recheck a possible transient outage on the next minute tick.
        next = start + (last.consecutiveFailures === 1 ? 60_000 : probeInterval);
        return last;
      } finally {
        running = false;
      }
    },
  };
}
