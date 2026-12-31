# Sekanae Studio rollout

## Deploy the API and browser together

1. Back up PostgreSQL and verify the [storefront prerequisites](storefront-release.md). Use a staging database first. Keep the configured owner email stable. Use the existing `ADMIN_LOGIN_EMAIL` and password hash or the current database password override.
2. Generate a different `ADMIN_MFA_KEY` for each environment with `openssl rand -hex 32` in a secure terminal. Store the 64 hex characters in the API service's secret manager. All instances of that environment must use the same value across deploys. Back it up separately from the database. Never put it in client variables, logs or version control. Losing or replacing it without migrating the encrypted authenticator secrets prevents enrolled accounts from signing in.
3. Run `npm run db:migrate`. The Render API start command also runs migrations. Migration 020 adds order revisions, private notes, refund fields and paid totals. Migration 021 adds sessions, accounts and stable customer references, including a backfill for guests and subscribers. Migration 022 clears a planned holding page when a product goes live. Migration 023 adds recovery code hashes, pending authenticator replacements and trusted browser records. It uses the existing MFA key and preserves enrollments. Skip example seeding for an existing store.
4. Deploy the migrated API, verify `/health`, then publish the matching web build and reload Studio. Verify both services use the intended revision. Dashboard data, customer IDs, the login challenge and order updates changed together. If the previous release predates MFA or role checks, keep Studio restricted during recovery. Preserve the database and encryption key and restore a compatible API and web pair before reopening access.
5. Follow the Stripe and access checks below before inviting staff. Verify the owner can sign back in with a fresh authenticator code. Check sign-in, reload, sign-out and session revocation on the deployed origins, including Safari.

## Set up access

An existing owner can still sign in before enrollment. Adding the server key makes setup available. Open **Account & access** and select **Set up authenticator**. Enter the current password, add a time-based account to the authenticator using the private setup key, and confirm a six-digit code in the same session within ten minutes. Enrollment signs out previous sessions.

Team administration requires an MFA-verified owner session. Create an activation for the individual staff email and role. Share the temporary password through a secure channel after confirming the recipient. Studio shows it once and sends no email. Within 24 hours the recipient signs in, connects their authenticator, chooses a different password of at least 12 characters and enters a fresh code.

| Role | Access |
| --- | --- |
| Owner | All sections, Stripe status checks, audit history and settings. Team management requires MFA. |
| Catalog | Products, inventory, CSV reviews, collections, categories and media. |
| Fulfillment | Orders, saved order views, private order notes and permitted fulfillment changes. |
| Support | Customers, Concierge, order lookup, saved order views and private order notes. |

Everyone can change their own password and revoke other sessions under **Account & access**. Changing a password replaces the current session and invalidates the previous ones. Changing a role, disabling an account or selecting **Sign out all** revokes that staff member's sessions. These actions also remove browser trust and cancel any pending recovery for that account. Disabling staff invalidates their recovery codes. A used authenticator code cannot be reused. Repeated failed checks may require a ten-minute wait.

The optional server integration key remains privileged for store operations. Keep it out of browser builds and staff sign-ins. It cannot manage team accounts or personal security. Audit entries distinguish the integration, staff emails and system activity.

## Keep recovery codes safe

Owners and staff see ten single-use codes once after enrollment. Save them in a password manager or print and store them securely. **Download codes** saves a plain text file. Remove any extra copies from Downloads. Studio stores only the hashes and displays the unused count.

Already enrolled users should open **Account & access → Generate recovery codes** after rollout. Generating or replacing a set requires the current password and a fresh authenticator code. It invalidates the old set immediately.

If you lose your authenticator, have a replacement app ready and choose **Use a recovery code** on the sign-in screen. Enter your email, password and one unused code. This consumes the code, ends all sessions and removes all trusted browsers. Pair the new authenticator and confirm its six-digit code in the same browser within ten minutes. Access resumes only after confirmation. Save the new codes and discard all old ones. If interrupted, the previous authenticator and remaining unused codes still work.

If the owner loses both the authenticator and all recovery codes, contact the service operator for identity verification. For expired activations or staff without a usable recovery method, verify their identity, disable the account and use **Prepare reactivation**. See the [OWASP MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html).

## Manage trusted browsers

Select **Trust this browser for 30 days** only on a private device when entering an authenticator code. Signing out keeps the browser trusted. Signing back in requires a password. The browser credential rotates at each use and expires 30 days after it was issued. Clearing cookies, changing profiles or switching storefront domains may require a fresh authenticator code.

In **Account & access**, select **Verify authenticator** to unlock password changes and owner team management after a trusted sign-in. Use **Revoke trust** or **Revoke all** to end linked sessions and require the authenticator next time. Signing out an individual session alone keeps the browser trusted.

Before rollout, use a disposable staging account to test enrollment, sign-out and trusted sign-in, verification for team access, and revocation from another browser. Test recovery and confirm that a used code and the previous authenticator fail after replacement. Check that staff keep their original role. Never include setup keys, codes or cookies in screenshots or logs.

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

## Manage the homepage banner

The owner can open **Content → Homepage banner → Edit banner**. Until a banner is published, shoppers see the original headline, shopping links and featured product photo. An empty store continues to show the launch page.

1. Choose a landscape MP4 for desktop and optionally a portrait MP4 for phones. A short, silent H.264 loop of 8–15 seconds works well. Each file can be up to 20 MB and 30 seconds. Phones use the desktop clip if the portrait slot is empty.
2. Keep the featured product image or upload a JPG, PNG or WebP up to 8 MB and describe it. The image stays visible if video playback fails. Visitors who prefer reduced motion or data saving can start playback manually.
3. Edit the headline, supporting text and shopping links. Leave the second button label empty to hide it. Check both preview sizes and press Play to review each clip.
4. **Save draft** stores the edit in Studio. **Publish banner** asks for confirmation and updates the homepage without changing product visibility. **Restore original banner** loads the defaults into the editor for review before publishing.

Uploads go to Cloudinary immediately. The public banner API excludes drafts, but anyone with a media URL can access its file. Removing a file from the banner leaves the hosted asset intact.

For release, match the storefront's enforced Content-Security-Policy to the appropriate Render YAML, including `media-src 'self' blob: https://res.cloudinary.com`. On sites managed manually, update the header in Render as part of rollout. Check that a draft video plays in both Studio previews before publishing it. The banner uses the existing Cloudinary configuration and the `homepage_hero` key in `store_settings`.

## Automated checks

Run `npm run lint`, `npm run typecheck`, `npm run api:build`, `npm run build`, `npm run smoke` and `npm run test:storefront`. With lifecycle hooks disabled, run `node scripts/prepare-static-routes.mjs` after building. Follow the [commerce workflow](../.github/workflows/commerce.yml) for `npm test` using all eight isolated database copies, including `STUDIO_TEST_DATABASE_URL`. These tests modify fixtures. Keep live databases, email services and Stripe credentials out of the test environment. The refund tests simulate provider responses. Verify the actual webhook and dashboard integration separately in Stripe test mode.
