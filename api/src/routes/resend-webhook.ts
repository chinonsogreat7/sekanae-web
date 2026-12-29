import type { FastifyInstance } from "fastify";
import { Webhook } from "svix";
import { z } from "zod";
import { deliveryOutcomes } from "../../../packages/admin/src/workflows.js";
import { config } from "../config.js";
import { getPool, hasDatabase } from "../db/pool.js";

const envelope = z.object({
  type: z.string(),
  created_at: z.string().datetime({ offset: true }),
  data: z.object({ email_id: z.string().uuid() }),
});

export function resendVerifier() {
  const secret = config.RESEND_WEBHOOK_SECRET;
  if (!secret || !/^whsec_[A-Za-z0-9+/]{24,}={0,2}$/.test(secret)) return;
  try {
    return new Webhook(secret);
  } catch {
    return;
  }
}

export async function registerResendWebhook(app: FastifyInstance) {
  // Scope raw bodies to this plugin. Preserve the exact signed JSON bytes.
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  app.post("/resend/webhook", {
    bodyLimit: 128 * 1024,
    schema: { summary: "Receive signed Resend delivery events" },
  }, async (request, reply) => {
    const verifier = resendVerifier();
    if (!verifier || !hasDatabase()) return reply.code(503).send({ received: false });
    const { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": signature } = request.headers;
    if (!Buffer.isBuffer(request.body) || typeof id !== "string" || !/^[\w-]{1,200}$/.test(id) ||
        typeof timestamp !== "string" || typeof signature !== "string") {
      return reply.code(400).send({ received: false });
    }
    let raw: unknown;
    try {
      verifier.verify(request.body, { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": signature });
      raw = JSON.parse(request.body.toString("utf8"));
    } catch {
      return reply.code(400).send({ received: false });
    }
    const type = z.object({ type: z.string() }).safeParse(raw);
    if (!type.success) return reply.code(400).send({ received: false });
    const outcome = deliveryOutcomes.find(value => type.data.type === "email." + value);
    if (!outcome) return { received: true };
    const event = envelope.safeParse(raw);
    if (!event.success) return reply.code(400).send({ received: false });

    // Never persist the signed payload, addresses, subject or diagnostic text.
    // Let database failures propagate so Resend retries an uncommitted event.
    await getPool().query(
      `insert into resend_delivery_events(event_id, message_id, outcome, occurred_at)
       values ($1,$2,$3,$4) on conflict (event_id) do nothing`,
      [id, event.data.data.email_id, outcome, event.data.created_at],
    );
    return { received: true };
  });
}
