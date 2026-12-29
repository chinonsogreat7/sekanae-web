import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { z } from "zod";

// Local API scripts share the ignored development configuration. Exported
// environment variables retain precedence; production uses its host settings.
if ((!process.env.NODE_ENV || process.env.NODE_ENV === "development") && existsSync(".env.local")) {
  loadEnvFile(".env.local");
}

const defaultWebOrigin = process.env.WEB_ORIGIN
  ?? (process.env.NODE_ENV === "production" ? "https://sekanae.co" : "http://localhost:5173");

const rawEnv = {
  ...process.env,
  API_PORT: process.env.API_PORT ?? process.env.PORT,
  WEB_ORIGIN: defaultWebOrigin,
  STRIPE_SUCCESS_URL: process.env.STRIPE_SUCCESS_URL ?? `${defaultWebOrigin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
  STRIPE_CANCEL_URL: process.env.STRIPE_CANCEL_URL ?? `${defaultWebOrigin}/cart`,
};

const envSchema = z.object({
  CROSS_SITE_COOKIES: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  API_HOST: z.string().default("0.0.0.0"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  API_PUBLIC_URL: z.string().url().default("http://localhost:4000"),
  ADMIN_MFA_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/).optional(),
  ADMIN_API_KEY: z.string().min(16).optional(),
  DATABASE_URL: z.string().url().optional(),
  SENTRY_DSN: z.string().url().optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  RESEND_WEBHOOK_SECRET: z.string().trim().optional(),
  RESEND_TEST_EMAIL: z.string().trim().email().optional(),
  DEPLOYMENT_STAGE: z.string().optional(),
  STAGING_AUTH_EMAIL: z.string().trim().email().toLowerCase().optional(),
  STAGING_AUTH_RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().default("Sekanae <orders@sekanae.co>"),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_LOGIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD_HASH: z.string().min(1).optional(),
  ADMIN_PASSWORD: z.string().min(12).optional(),
  ADMIN_SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 8),
  CUSTOMER_LOGIN_CODE_TTL_SECONDS: z.coerce.number().int().positive().default(10 * 60),
  CUSTOMER_SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24 * 30),
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  STRIPE_SUCCESS_URL: z.string().url(),
  STRIPE_CANCEL_URL: z.string().url(),
  CLOUDINARY_CLOUD_NAME: z.string().min(1).optional(),
  CLOUDINARY_API_KEY: z.string().min(1).optional(),
  CLOUDINARY_API_SECRET: z.string().min(1).optional(),
  CLOUDINARY_UPLOAD_FOLDER: z.string().min(1).default("sekanae/products"),
  DEFAULT_CURRENCY: z.enum(["USD", "GBP", "EUR", "NGN", "AED"]).default("EUR"),
  DEFAULT_MARKET_COUNTRY: z.string().length(2).default("MT"),
  DEFAULT_SHIPPING_AMOUNT: z.coerce.number().min(0).default(0),
  VAT_RATE: z.coerce.number().min(0).max(1).default(0.18),
  VAT_INCLUDED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  WEB_ORIGIN: z.string().url(),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export const config = envSchema.parse(rawEnv);
if (config.DEPLOYMENT_STAGE === "staging") {
  if (
    config.NODE_ENV !== "production" ||
    (config.STRIPE_SECRET_KEY && !config.STRIPE_SECRET_KEY.startsWith("sk_test_")) ||
    config.RESEND_API_KEY ||
    ["sekanae.co", "www.sekanae.co"].includes(new URL(config.WEB_ORIGIN).hostname)
  ) {
    throw new Error("Staging requires production mode, test Stripe credentials, no general email key and a separate web origin.");
  }
  if (!config.STAGING_AUTH_EMAIL || !config.STAGING_AUTH_RESEND_API_KEY) {
    throw new Error("Set STAGING_AUTH_EMAIL and STAGING_AUTH_RESEND_API_KEY for the staging tester.");
  }
}
