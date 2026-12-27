import { config } from "./config.js";
const reporter = config.SENTRY_DSN ? await import("@sentry/node") : null;
reporter?.init({
  dsn: config.SENTRY_DSN,
  defaultIntegrations: false,
  sendDefaultPii: false,
  environment: config.NODE_ENV,
  release: process.env.RENDER_GIT_COMMIT,
});
export function reportFailure(route: string) {
  reporter?.captureMessage("Service failure", { level: "error", tags: { route } });
}
