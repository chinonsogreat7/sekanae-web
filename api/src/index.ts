import { reportFailure } from "./monitor.js";
import { checkShop, deliverNotices } from "./services/notices.js";
import { config } from "./config.js";
import { buildServer } from "./server.js";

const app = await buildServer();

try {
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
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
