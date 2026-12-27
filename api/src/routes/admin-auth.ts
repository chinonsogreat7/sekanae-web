import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { setSessionCookie } from "../auth/browser.js";
import { identity, requireAdminToken, revokeAdminSession } from "../auth/admin.js";
import { loginStudio } from "../auth/studio-login.js";
import { ok } from "../http.js";

const credentials = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(512),
  code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  newPassword: z.string().min(12).max(512).optional(),
});
export async function registerAdminAuthRoutes(app: FastifyInstance) {
  app.get(
    "/admin/session",
    {
      preValidation: requireAdminToken,
      schema: { tags: ["Admin"], summary: "Validate Studio session", security: [{ bearerAuth: [] }] },
    },
    async (request) => {
      const { email, role, mfaVerified } = identity(request);
      return ok({ authenticated: true, email, role, mfaVerified });
    },
  );

  app.post(
    "/admin/session",
    {
      schema: {
        tags: ["Admin"],
        summary: "Sign in or complete authenticator verification",
        body: {
          type: "object",
          required: ["email", "password"],
          properties: {
            email: { type: "string", format: "email" },
            password: { type: "string" },
            code: { type: "string" },
            newPassword: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await loginStudio(credentials.parse(request.body));
      if (!result)
        return reply
          .code(401)
          .send({
            error: {
              code: "UNAUTHORIZED",
              message: "Check your details and use a fresh code. After repeated attempts, wait ten minutes.",
            },
          });
      if (result.kind === "database")
        return reply
          .code(503)
          .send({ error: { code: "DATABASE_REQUIRED", message: "Admin sign-in requires a database." } });
      if (result.kind === "challenge")
        return reply.code(202).send(ok({ authenticated: false, challenge: true, setupKey: result.setupKey }));
      await revokeAdminSession(request);
      setSessionCookie(reply, "admin", result.session.token);
      return ok({
        authenticated: true,
        email: result.email,
        role: result.role,
        mfaVerified: result.mfaVerified,
        expiresAt: result.session.expiresAt,
      });
    },
  );

  app.delete("/admin/session", async (request, reply) => {
    await revokeAdminSession(request);
    setSessionCookie(reply, "admin");
    return ok({ signedOut: true });
  });
}
