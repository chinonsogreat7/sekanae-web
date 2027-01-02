import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { config } from "../config.js";
import { ok } from "../http.js";
import { hasDatabase } from "../db/pool.js";
import { createConciergeRequestInDatabase } from "../repositories/concierge-repository.js";
import { baseEmailHtml, escapeHtml, sendEmail } from "../services/email-service.js";

const conciergeRequestSchema = z.object({
  requestId: z.uuidv4().toLowerCase().optional(),
  name: z.string().trim().min(2).max(140),
  email: z.string().trim().email().max(254),
  topic: z.string().trim().min(2).max(120).regex(/^[^\r\n]+$/),
  message: z.string().trim().min(10).max(3000),
});

export async function registerConciergeRoutes(app: FastifyInstance) {
  app.post("/concierge/request", {
    schema: {
      tags: ["Client Care"],
      summary: "Send concierge request",
      body: {
        type: "object",
        required: ["name", "email", "topic", "message"],
        properties: {
          requestId: { type: "string", format: "uuid" },
          name: { type: "string", minLength: 2, maxLength: 140 },
          email: { type: "string", format: "email", maxLength: 254 },
          topic: { type: "string", minLength: 2, maxLength: 120 },
          message: { type: "string", minLength: 10, maxLength: 3000 },
        },
      },
    },
  }, async (request, reply) => {
    const payload = conciergeRequestSchema.parse(request.body);
    const recipient = config.ADMIN_EMAIL ?? config.ADMIN_LOGIN_EMAIL;
    const savedRequest = hasDatabase()
      ? await createConciergeRequestInDatabase(payload)
      : undefined;
    if (savedRequest === null) {
      return reply.status(409).send({
        error: { code: "REQUEST_ID_CONFLICT", message: "This request ID is already in use." },
      });
    }

    // Once Studio has the request, a notification failure must not prompt a second submission.
    const received = (status: "saved" | "sent") => ok({
      id: savedRequest?.id,
      status,
      message: "Concierge request received.",
    });

    if (savedRequest && !savedRequest.created) return received("saved");
    if (!recipient) {
      request.log.warn("Client Care notification recipient is not configured");
      if (savedRequest) return received("saved");
      return reply.status(503).send({
        error: {
          code: "CONCIERGE_EMAIL_NOT_CONFIGURED",
          message: "Concierge email is not configured.",
        },
      });
    }

    const result = await sendEmail({
      to: recipient,
      idempotencyKey: payload.requestId && "concierge/" + payload.requestId,
      subject: `SEKANAE concierge request: ${payload.topic}`,
      template: "concierge_request",
      html: baseEmailHtml("Concierge request", `
        <p><strong>Name:</strong> ${escapeHtml(payload.name)}</p>
        <p><strong>Email:</strong> ${escapeHtml(payload.email)}</p>
        <p><strong>Topic:</strong> ${escapeHtml(payload.topic)}</p>
        <p><strong>Message:</strong></p>
        <p>${escapeHtml(payload.message).replaceAll("\n", "<br />")}</p>
      `),
      text: [
        `Name: ${payload.name}`,
        `Email: ${payload.email}`,
        `Topic: ${payload.topic}`,
        "",
        payload.message,
      ].join("\n"),
    }).catch(() => ({ status: "failed" as const }));

    if (result.status !== "sent") {
      request.log.warn({ status: result.status }, "Client Care notification unavailable");
      if (savedRequest) return received("saved");
      return reply.status(503).send({
        error: {
          code: "CONCIERGE_SEND_FAILED",
          message: "Unable to send concierge request.",
        },
      });
    }

    return received("sent");
  });
}
