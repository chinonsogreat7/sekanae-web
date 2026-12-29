import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { EmailReport } from "../../../packages/admin/src/workflows.js";
import { identity, requireAdmin } from "../auth/admin.js";
import { studioTransaction } from "../auth/studio-login.js";
import { config } from "../config.js";
import { getPool } from "../db/pool.js";
import { ok } from "../http.js";
import { recordAuditLog } from "../repositories/audit-repository.js";
import { baseEmailHtml, sendEmail } from "../services/email-service.js";
import { resendVerifier } from "./resend-webhook.js";

function testReady() {
  return Boolean(config.RESEND_TEST_EMAIL && config.RESEND_API_KEY && resendVerifier() &&
    config.DEPLOYMENT_STAGE !== "staging");
}

export async function registerEmailDelivery(app: FastifyInstance) {
  app.get("/admin/email-delivery", { preValidation: requireAdmin }, async (request) => {
    const actor = identity(request);
    const { rows: [report] } = await getPool().query(`
      with recent as (
        select template, order_id as "orderId", created_at as at, status,
               provider_id_present as "providerIdPresent", outcome, occurred_at as "occurredAt"
        from studio_email_delivery where created_at >= now() - interval '30 days'
      )
      select (select max(received_at) from resend_delivery_events) as "lastEvent",
        (select row_to_json(t) from recent t where template='studio_delivery_test'
          order by at desc limit 1) as "latestTest",
        json_build_object(
          'delivered', count(*) filter (where outcome='delivered'),
          'waiting', count(*) filter (where status='sent' and outcome is null),
          'delayed', count(*) filter (where outcome='delivery_delayed'),
          'problems', count(*) filter (where status='failed' or outcome in ('failed','bounced','complained','suppressed')),
          'skipped', count(*) filter (where status='skipped')
        ) as counts,
        array(select row_to_json(r) from recent r order by at desc limit 12) as recent
      from recent`);
    return ok<EmailReport>({
      ...report,
      webhookConfigured: Boolean(resendVerifier()),
      testRecipient: actor.sessionId ? config.RESEND_TEST_EMAIL : undefined,
      testEnabled: Boolean(actor.sessionId && actor.mfaVerified && testReady()),
    });
  });

  app.post("/admin/email-delivery/test", { preValidation: requireAdmin }, async (request, reply) => {
    const actor = identity(request);
    if (!actor.sessionId || !actor.mfaVerified || actor.role !== "owner")
      return reply.code(403).send({ error: { message: "Verify your authenticator in Studio first." } });
    const to = config.RESEND_TEST_EMAIL;
    if (!to || !testReady())
      return reply.code(503).send({ error: { message: "Check the test mailbox, sending key and webhook settings." } });
    // Require the address shown to the owner to still match the server's fixed mailbox.
    const { recipient } = z.object({ recipient: z.string().email() }).strict().parse(request.body);
    if (recipient !== to)
      return reply.code(409).send({ error: { message: "The test mailbox changed. Refresh before sending." } });
    const ref = randomUUID();
    const reserved = await studioTransaction(async client => {
      await client.query("select pg_advisory_xact_lock(hashtext('sekanae:studio_delivery_test'))");
      const recent = await client.query(`select 1 from audit_logs where entity_type='studio_delivery_test'
        and created_at > now() - interval '5 minutes' limit 1`);
      if (recent.rowCount) return false;
      await recordAuditLog({
        actorEmail: actor.email, action: "request", entityType: "studio_delivery_test", entityId: ref,
        summary: "Requested a Studio delivery test",
      }, client);
      return true;
    });
    if (!reserved)
      return reply.code(429).send({ error: { message: "A test was requested recently. Allow five minutes between tests." } });
    const subject = "Sekanae Studio delivery test " + ref.slice(0, 8);
    const text = "This is a delivery check from Sekanae Studio. No order or payment was created. No action is needed.";
    const result = await sendEmail({
      template: "studio_delivery_test", subject, text, to, html: baseEmailHtml(subject, "<p>" + text + "</p>"),
      idempotencyKey: "studio-test/" + ref,
    });
    return ok({ accepted: result.status === "sent" && Boolean(result.providerMessageId), reference: ref.slice(0, 8) });
  });
}
