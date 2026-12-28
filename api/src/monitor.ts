import { config } from "./config.js";
const reporter = config.SENTRY_DSN ? await import("@sentry/node") : null;
reporter?.init({
  dsn: config.SENTRY_DSN,
  defaultIntegrations: false,
  sendDefaultPii: false,
  environment: config.NODE_ENV,
  release: process.env.RENDER_GIT_COMMIT,
  beforeSend(event) {
    // Scope fields can contain identifiers even with default integrations disabled.
    if (event.message !== "Service failure" || typeof event.tags?.route !== "string") return null;
    const { type, event_id, timestamp, platform, environment, release, level, message } = event;
    return { type, event_id, timestamp, platform, environment, release, level, message, tags: { route: event.tags.route } };
  },
});
export function reportFailure(route: string) {
  reporter?.captureMessage("Service failure", { level: "error", tags: { route } });
}
