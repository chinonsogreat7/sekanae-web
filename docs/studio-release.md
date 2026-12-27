# Sekanae Studio rollout

## Deploy the API and browser together

1. Back up PostgreSQL and verify the [storefront prerequisites](storefront-release.md). Use a staging database first. Keep the configured owner email stable. Use the existing `ADMIN_LOGIN_EMAIL` and password hash or the current database password override.
2. Generate a different `ADMIN_MFA_KEY` for each environment with `openssl rand -hex 32` in a secure terminal. Store the 64 hex characters in the API service's secret manager. All instances of that environment must use the same value across deploys. Back it up separately from the database. Never put it in client variables, logs or version control. Losing or replacing it without migrating the encrypted authenticator secrets prevents enrolled accounts from signing in.
3. Run `npm run db:migrate`. The Render API start command also runs migrations. Migration 020 adds order revisions, private notes, refund fields and paid totals. Migration 021 adds sessions, accounts and stable customer references, including a backfill for guests and subscribers. Migration 022 clears a planned holding page when a product goes live. Skip example seeding for an existing store.
4. Deploy the migrated API, verify `/health`, then publish the matching web build and reload Studio. Verify both services use the intended revision. Dashboard data, customer IDs, the login challenge and order updates changed together. If the previous release predates MFA or role checks, keep Studio restricted during recovery. Preserve the database and encryption key and restore a compatible API and web pair before reopening access.
5. Follow the Stripe and access checks below before inviting staff. Verify the owner can sign back in with a fresh authenticator code. Check sign-in, reload, sign-out and session revocation on the deployed origins, including Safari.

## Set up access

An existing owner can still sign in before enrollment. Adding the server key makes setup available. Open **Account & access** and select **Set up authenticator**. Enter the current password, add a time-based account to the authenticator using the private setup key, and confirm a six-digit code in the same session within ten minutes. Enrollment signs out previous sessions. Store a protected backup of the authenticator credential before completing setup. There is no self-service owner reset. Arrange recovery with the service operator if both the device and its backup are lost.

Team administration requires an MFA-verified owner session. Create an activation for the individual staff email and role. Share the temporary password through a secure channel after confirming the recipient. Studio shows it once and sends no email. Within 24 hours the recipient signs in, connects their authenticator, chooses a different password of at least 12 characters and enters a fresh code. For an expired activation or lost staff authenticator, verify the person's identity, disable the account and use **Prepare reactivation**. For recovery guidance see the [OWASP MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html).

| Role | Access |
| --- | --- |
| Owner | All sections, Stripe status checks, audit history and settings. Team management requires MFA. |
| Catalog | Products, inventory, CSV reviews, collections, categories and media. |
| Fulfillment | Orders, saved order views, private order notes and permitted fulfillment changes. |
| Support | Customers, Concierge, order lookup, saved order views and private order notes. |

Everyone can change their own password and revoke other sessions under **Account & access**. Changing a password replaces the current session and invalidates the previous ones. Changing a role, disabling an account or selecting **Sign out all** revokes that staff member's sessions. A used authenticator code cannot be reused. Repeated failed checks may require a ten-minute wait.

The optional server integration key remains privileged for store operations. Keep it out of browser builds and staff sign-ins. It cannot manage team accounts or personal security. Audit entries distinguish the integration, staff emails and system activity.

## Verify Stripe in test mode

- On the API, configure the matching Stripe key and webhook signing secret. Subscribe `/api/stripe/webhook` to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `refund.created`, `refund.updated`, `refund.failed` and `charge.refunded`. See [Stripe event types](https://docs.stripe.com/api/events/types).
- Use a paid test order and confirm the link opens its payment in the correct Stripe environment. Issue refunds in Stripe. **Check Stripe status** reads [refunds for that payment](https://docs.stripe.com/api/refunds/list) and updates Studio. It cannot issue refunds, send mail or restock products.
- Verify partial and full refunds, delayed confirmation, failure and duplicate event delivery. Only successful refund amounts reduce paid revenue and customer spend in the original currency. A pending refund pauses fulfillment and removes the order from both processing and shipping queues. A full refund leaves fulfillment history intact. Check any failed refund in Stripe before acting.
- For older orders or a refund event received before the payment was linked, use **Check Stripe status** to verify the saved Checkout session and reconcile. Investigate mismatches against the Stripe record. Previously edited payment labels alone do not establish that a refund was issued.

## Check daily workflows

- Open the same order twice. Save a private note in one tab. A stale edit in the other should return a conflict. Reload before reapplying changes. The API accepts the current `revision` and changed fields only. Paid orders can advance to processing, then to fulfilled. Confirm a note leaves payment state unchanged and its text stays out of receipts and audit entries.
- Compare the dashboard with the public shop. When both counts are zero, **Mark holding page as planned** records the owner's intent in Studio. Publishing a product clears it. A failed public check has its own message. Verify product filters, stock changes, preview and unsaved draft warnings.
- On a phone and with a keyboard, open the second filtered order. Check that its heading receives focus and **Back to orders** returns to the same row. Test the menu, product preview, forms and status announcements with a screen reader.
- Open **Customers** and rebookmark profiles using their new IDs. Old email-based profile links are retired. Dashboard revenue and customer spend now return objects keyed by currency in major units. Check two currencies on a single customer.
- Open **Awaiting a reply**. Check the oldest request first. **Open email draft** opens the mail client with the address and subject. Send from the mail client and save the reply status separately. Private notes stay in Studio.

## Automated checks

Run `npm run lint`, `npm run typecheck`, `npm run api:build`, `npm run build`, `npm run smoke` and `npm run test:storefront`. With lifecycle hooks disabled, run `node scripts/prepare-static-routes.mjs` after building. Follow the [commerce workflow](../.github/workflows/commerce.yml) for `npm test` using all eight isolated database copies, including `STUDIO_TEST_DATABASE_URL`. These tests modify fixtures. Keep live databases, email services and Stripe credentials out of the test environment. The refund tests simulate provider responses. Verify the actual webhook and dashboard integration separately in Stripe test mode.
