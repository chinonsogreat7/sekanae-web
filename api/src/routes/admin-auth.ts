import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { setSessionCookie } from "../auth/browser.js";
import { hasDatabase } from "../db/pool.js";
import { issueAdminSession, revokeAdminSession, authenticateAdminCredentials, requireAdminToken } from "../auth/admin.js";
import { openApiSchemas } from "../openapi/schemas.js";
import { ok } from "../http.js";

const adminLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function registerAdminAuthRoutes(app: FastifyInstance) {
  app.get("/admin/session", {
    preValidation: requireAdminToken,
    schema: {
      tags: ["Admin"],
      summary: "Validate admin session",
      description: "Validates the admin session or server API key.",
      security: [{ bearerAuth: [] }],
      response: {
        200: {
          type: "object",
          required: ["data"],
          properties: {
            data: {
              type: "object",
              required: ["authenticated"],
              properties: {
                authenticated: { type: "boolean" },
              },
            },
          },
        },
      },
    },
  }, async () => ok({ authenticated: true }));

  app.post("/admin/session", {
    schema: {
      tags: ["Admin"],
      summary: "Create admin session",
      description: "Validates admin email and password credentials and sets an HttpOnly session cookie.",
      body: {
        type: "object",
        required: ["email", "password"],
        properties: {
          email: { type: "string", format: "email" },
          password: { type: "string", minLength: 1 },
        },
      },
      response: {
        200: {
          type: "object",
          required: ["data"],
          properties: {
            data: {
              type: "object",
              required: ["authenticated", "email", "expiresAt"],
              properties: {
                authenticated: { type: "boolean" },
                email: { type: "string" },
                expiresAt: { type: "string" },
              },
            },
          },
        },
        401: openApiSchemas.error,
        503: openApiSchemas.error,
        500: openApiSchemas.error,
      },
    },
  }, async (request, reply) => {
    const credentials = adminLoginSchema.parse(request.body);
    const result = await authenticateAdminCredentials(credentials.email, credentials.password);

    if (!result.ok) {
      return reply.status(result.statusCode >= 500 ? 500 : 401).send({
        error: {
          code: result.code,
          message: result.message,
        },
      });
    }

    if (!hasDatabase()) {
      return reply.status(503).send({ error: { code: "DATABASE_REQUIRED", message: "Admin sign-in requires a database." } });
    }
    await revokeAdminSession(request);
    const session = await issueAdminSession(result.email);
    setSessionCookie(reply, "admin", session.token);
    return ok({
      authenticated: true,
      email: result.email,
      expiresAt: session.expiresAt,
    });
  });

  app.delete("/admin/session", async (request, reply) => {
    await revokeAdminSession(request);
    setSessionCookie(reply, "admin");
    return ok({ signedOut: true });
  });
}
