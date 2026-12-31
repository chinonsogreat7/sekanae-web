import { reportFailure } from "./monitor.js";
import type { StorefrontResult } from "./storefront-monitor.js";
import { getPool } from "./db/pool.js";
import { registerAdminWorkflowRoutes } from "./routes/admin-workflows.js";
import { registerAdminPromoRoutes } from "./routes/admin-promos.js";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import Fastify from "fastify";
import { searchLimits } from "../../packages/catalog/src/product-search.js";
import { config } from "./config.js";
import { registerErrorHandler } from "./http.js";
import {registerPasskeys} from "./routes/passkeys.js";
import { registerAdminAuthRoutes } from "./routes/admin-auth.js";
import { registerAdminAuditRoutes } from "./routes/admin-audit.js";
import { registerAdminCatalogRoutes } from "./routes/admin-catalog.js";
import { registerAdminConciergeRoutes } from "./routes/admin-concierge.js";
import { registerAdminContentRoutes } from "./routes/admin-content.js";
import { registerAdminCustomerRoutes } from "./routes/admin-customers.js";
import { registerAdminDashboardRoutes } from "./routes/admin-dashboard.js";
import { registerAdminMediaRoutes } from "./routes/admin-media.js";
import { registerAdminNewsletterRoutes } from "./routes/admin-newsletter.js";
import { registerAdminOrderRoutes } from "./routes/admin-orders.js";
import { registerAdminSecurityRoutes } from "./routes/admin-security.js";
import { registerAdminSettingsRoutes } from "./routes/admin-settings.js";
import { registerCartReminderRoutes } from "./routes/cart-reminders.js";
import { registerCartRoutes } from "./routes/cart.js";
import {registerCommerce} from "./routes/commerce.js";
import { registerCatalogRoutes } from "./routes/catalog.js";
import { registerHeroRoutes } from "./routes/homepage-hero.js";
import { registerConciergeRoutes } from "./routes/concierge.js";
import { registerCustomerAuthRoutes } from "./routes/customer-auth.js";
import { registerCustomerCartRoutes } from "./routes/customer-cart.js";
import { registerCustomerWishlistRoutes } from "./routes/customer-wishlist.js";
import { registerNewsletterRoutes } from "./routes/newsletter.js";
import { registerOrderRoutes } from "./routes/orders.js";
import { registerPaymentRoutes } from "./routes/payments.js";
import { registerStripeWebhookRoutes } from "./routes/stripe-webhook.js";
import { registerResendWebhook } from "./routes/resend-webhook.js";
import { registerEmailDelivery } from "./routes/admin-email-delivery.js";

import { browserPolicy, webOrigins } from "./auth/browser.js";

export async function buildServer(latestStorefront?: () => StorefrontResult | undefined) {
  const app = Fastify({
    // Studio also generates IDs with a "p-" prefix from the same slug.
    routerOptions: { maxParamLength: searchLimits.slug + 2 },
    logger: {
      level: config.NODE_ENV === "production" ? "info" : "debug",
      serializers: {
        req: (request) => ({ method: request.method, route: request.routeOptions?.url }),
      },
      redact: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]'],
    },
  });

  await app.register(cors, {
    origin: webOrigins,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-Sekanae-Client", "Authorization","If-None-Match"],
    credentials: true,
  });

  app.addHook("onRequest", browserPolicy);

  await app.register(swagger, {
    openapi: {
      info: {
        title: "Sekanae Commerce API",
        description: "Backend API for the Sekanae storefront, catalog, cart validation, checkout, and admin workflows.",
        version: "0.1.0",
      },
      servers: [
        { url: "http://localhost:4000", description: "Local development" },
        { url: config.API_PUBLIC_URL, description: "Configured API" },
      ],
      tags: [
        { name: "System", description: "Service status and operational endpoints" },
        { name: "Catalog", description: "Products, collections, and storefront catalog data" },
        { name: "Cart", description: "Cart validation and checkout preparation" },
        { name: "Orders", description: "Guest order creation and customer order lookup" },
        { name: "Payments", description: "Stripe checkout and payment webhook workflows" },
        { name: "Newsletter", description: "Newsletter subscription and unsubscribe workflows" },
        { name: "Client Care", description: "Concierge and client support workflows" },
        { name: "Customer Auth", description: "Passwordless customer sign-in workflows" },
        { name: "Admin", description: "Protected catalog and inventory management workflows" },
      ],
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
          },
        },
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: "/docs",
    uiConfig: {
      docExpansion: "list",
      deepLinking: true,
    },
  });

  registerErrorHandler(app);
  app.setNotFoundHandler((_request, reply) => reply.status(404).send({
    error: { code: "NOT_FOUND", message: "Route not found." },
  }));

  app.addHook("onResponse",async(request,reply)=>{
    const route=request.routeOptions.url??"unknown";
    if(reply.statusCode>=500)reportFailure(route);
    if(reply.elapsedTime>2000)request.log.warn({route,durationMs:Math.round(reply.elapsedTime)},"Slow response");
  });
  app.get("/ready",async(_request,reply)=>{
    reply.header("Cache-Control","no-store");
    try {
      const probe = {
        text: `select orders.checkout_request_hash, payment_events.extra_payment_reference, products.sku, studio_email_delivery.outcome, cart_reminder_suppressions.opted_in_at
          from shop_notices, available_inventory, studio_passkeys, shop_returns, product_views, orders, payment_events, products, studio_email_delivery, cart_reminder_suppressions limit 0`,
        query_timeout: 3000,
      };
      await getPool().query(probe);
      // A storefront incident must never make Render restart a healthy API.
      return { status: "ready", revision: process.env.RENDER_GIT_COMMIT, storefront: latestStorefront?.() };
    } catch {return reply.code(503).send({status:"unavailable"});}
  });

  app.get("/health", {
    schema: {
      tags: ["System"],
      summary: "Check API health",
      response: {
        200: {
          type: "object",
          required: ["status", "service", "timestamp"],
          properties: {
            status: { type: "string", enum: ["ok"] },
            service: { type: "string" },
            timestamp: { type: "string", format: "date-time" },
          },
        },
      },
    },
  }, async () => ({
    status: "ok",
    service: "sekanae-api",
    timestamp: new Date().toISOString(),
  }));

  app.get("/openapi.json", {
    schema: {
      hide: true,
    },
  }, async () => app.swagger());

  await app.register(registerCommerce,{prefix:"/api"});
  await app.register(registerCatalogRoutes, { prefix: "/api" });
  await app.register(registerHeroRoutes, { prefix: "/api" });
  await app.register(registerCartRoutes, { prefix: "/api" });
  await app.register(registerOrderRoutes, { prefix: "/api" });
  await app.register(registerNewsletterRoutes, { prefix: "/api" });
  await app.register(registerConciergeRoutes, { prefix: "/api" });
  await app.register(registerCustomerAuthRoutes, { prefix: "/api" });
  await app.register(registerCustomerCartRoutes, { prefix: "/api" });
  await app.register(registerCustomerWishlistRoutes, { prefix: "/api" });
  await app.register(registerCartReminderRoutes, { prefix: "/api" });
  await app.register(registerPaymentRoutes, { prefix: "/api" });
  await app.register(registerStripeWebhookRoutes, { prefix: "/api" });
  await app.register(registerResendWebhook, { prefix: "/api" });
  await app.register(registerEmailDelivery, { prefix: "/api" });
  await app.register(registerPasskeys,{prefix:"/api"});
  await app.register(registerAdminAuthRoutes, { prefix: "/api" });
  await app.register(registerAdminWorkflowRoutes, { prefix: "/api" });
  await app.register(registerAdminDashboardRoutes, { prefix: "/api" });
  await app.register(registerAdminCatalogRoutes, { prefix: "/api" });
  await app.register(registerAdminContentRoutes, { prefix: "/api" });
  await app.register(registerAdminCustomerRoutes, { prefix: "/api" });
  await app.register(registerAdminConciergeRoutes, { prefix: "/api" });
  await app.register(registerAdminOrderRoutes, { prefix: "/api" });
  await app.register(registerAdminMediaRoutes, { prefix: "/api" });
  await app.register(registerAdminNewsletterRoutes, { prefix: "/api" });
  await app.register(registerAdminPromoRoutes, { prefix: "/api" });
  await app.register(registerAdminSettingsRoutes, { prefix: "/api" });
  await app.register(registerAdminSecurityRoutes, { prefix: "/api" });
  await app.register(registerAdminAuditRoutes, { prefix: "/api" });

  return app;
}
