# Storefront release checklist

## Prepare the environment

1. Back up the database. Apply migrations through `018_checkout_attempts.sql` and `019_admin_sessions.sql` with `npm run db:migrate`. The Render API start command also applies them. Run `npm run db:seed` only for a new example catalog. The legacy `api:start:migrated` script still seeds and is no longer used by the blueprint.
2. Verify the seven destinations in `packages/catalog/src/destinations.ts` with fulfillment. Malta follows the configured market and test orders. The other six come from the previous checkout. Shipping rates still come from server settings.
3. Set the production storefront origin, API URL, Stripe return and cancellation URLs, webhook secret, email settings and Studio credential hash in the host environment. Keep payment, email, database and admin credentials out of the Vite build.
4. Run the commerce and integrity checks. The Render blueprint waits for passing checks. Schedule the first API and frontend rollout together because browser authentication and payment confirmation contracts have changed. Deploy the migrated API first, check `/health` and publish the matching storefront promptly. Existing browser sessions require sign-in again. Roll back both builds together if necessary. The new database columns are nullable and the session table is additive.

## Browser sessions

- Production uses `https://api.sekanae.co` for `VITE_API_URL` and `API_PUBLIC_URL`. With `CROSS_SITE_COOKIES=false`, customer and Studio cookies are Secure, HttpOnly, host-only and SameSite=Lax. Existing sessions and browser trust on the Render hostname require fresh sign-in on the new host.
- Verify catalogue and session requests in a fresh browser against the custom host. Test sign-in, reload, switching accounts, two-tab sign-out and Stripe return. Keep the Render host reachable for existing signed webhooks, saved unsubscribe links and clients with a cached build.
- Browser calls to Studio and customer endpoints send credentials and the `X-Sekanae-Client` header. Login responses no longer expose tokens. Admin sign-out uses `DELETE /api/admin/session`. Customer validation and logout use empty POSTs to `/api/customer/auth/session` and `/api/customer/auth/sign-out`. The server integration key remains a separate bearer credential.
- Inspect the deployed referrer, framing, content-type and permissions headers. Review CSP report-only warnings in staging for catalog media, Studio uploads, payment navigation and sign-in before enforcing the policy. Scrub URL parameters from edge and analytics logs. The API logger records route templates.

## Payments and catalog

- Send an unchanged `checkoutKey` UUID on retries of the same `POST /api/orders`. Change it for a new cart, destination, consent or quote. Confirm with `POST /api/checkout/confirm` and a JSON `sessionId`. Guest lookup uses `POST /api/orders/:id/lookup` with a JSON `email`. Retire clients using the former query and path forms.
- In Stripe test mode, cancel and resume one order, replay a paid webhook, and reload after confirmation. Verify one paid order, one inventory deduction per line, one set of notifications and the expected receipt. Confirm a later cart is preserved.
- The static page generator reads the public catalog at build time from `VITE_API_URL` or `SEKANAE_CATALOG_ORIGIN`. When neither is set, it generates the non-product routes only. If npm lifecycle hooks are disabled, explicitly run `node scripts/prepare-static-routes.mjs` after the build. Rebuild after publishing, archiving or changing products so initial previews, availability and the sitemap reflect the latest catalog.
- For local checks use the Vite proxy and an isolated PostgreSQL database. The commerce workflow creates eight disposable database copies for mutation tests. Never use a production database or live email and payment credentials for this suite.
