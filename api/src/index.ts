import { reportFailure } from "./monitor.js";
import { checkShop, deliverNotices } from "./services/notices.js";
import { config } from "./config.js";
import { buildServer } from "./server.js";
import { createStorefrontMonitor, isProductionStore } from "./storefront-monitor.js";

const storefront = isProductionStore(config) ? createStorefrontMonitor() : undefined;
const app = await buildServer(storefront?.latest);
let storefrontTimer: NodeJS.Timeout | undefined;
app.addHook("onClose", async () => clearInterval(storefrontTimer));

try {
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
  if (storefront) {
    const pollStorefront = async () => {
      const result = await storefront.tick();
      if (!result) return;
      if (result.status === "ok") app.log.info(result, "Storefront check passed");
      else if (result.consecutiveFailures === 1) app.log.warn(result, "Retrying storefront check in one minute");
      else {
        app.log.error(result, "Storefront check failed");
        if (result.consecutiveFailures === 2) reportFailure("storefront");
      }
    };
    storefrontTimer = setInterval(pollStorefront, 60_000);
    storefrontTimer.unref();
    void pollStorefront();
  }
  if (config.DATABASE_URL) {
    let running = false;
    const poll = async () => {
      if (running) return;
      running = true;
      try {
        await checkShop();
        await deliverNotices();
      } catch {
        reportFailure("notices");
        app.log.error("Shop notification check failed");
      } finally {
        running = false;
      }
    };
    const timer = setInterval(poll, 60_000);
    timer.unref();
    void poll();
  }
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
