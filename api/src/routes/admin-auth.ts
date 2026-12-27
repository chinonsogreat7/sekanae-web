import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { sessionCookie, setSessionCookie } from "../auth/browser.js";
import { recoverySeconds } from "../auth/studio-access.js";
import { identity, requireAdminToken, revokeAdminSession } from "../auth/admin.js";
import { loginStudio } from "../auth/studio-login.js";
import { ok } from "../http.js";

const credentials = z
  .object({
    email: z.string().trim().email().max(254),
    password: z.string().min(1).max(512),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    newPassword: z.string().min(12).max(512).optional(),
    recoveryCode: z
      .string()
      .trim()
      .max(64)
      .regex(/^(?:[a-f0-9]{4}[- ]?){7}[a-f0-9]{4}$/i)
      .optional(),
    finishRecovery: z.boolean().optional(),
    trustDevice: z.boolean().optional(),
  })
  .refine((value) => {
    if (value.recoveryCode)
      return !value.code && !value.newPassword && !value.finishRecovery && !value.trustDevice;
    if (value.finishRecovery) return !!value.code && !value.newPassword;
    return !value.trustDevice || !!value.code;
  }, "Choose one verification method.");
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
            recoveryCode: { type: "string" },
            finishRecovery: { type: "boolean" },
            trustDevice: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      const input = credentials.parse(request.body);
      const result = await loginStudio(input, {
        trusted: sessionCookie(request, "admin_trust"),
        recovery: sessionCookie(request, "admin_recovery"),
        agent: request.headers["user-agent"] ?? "",
      });
      if (!result)
        return reply.code(401).send({
          error: {
            code: "UNAUTHORIZED",
            message: "Check your details and use a fresh code. After repeated attempts, wait ten minutes.",
          },
        });
      if (result.kind === "database")
        return reply
          .code(503)
          .send({ error: { code: "DATABASE_REQUIRED", message: "Admin sign-in requires a database." } });
      if (result.kind === "challenge") {
        if (result.recoveryToken) {
          setSessionCookie(reply, "admin_recovery", result.recoveryToken, recoverySeconds);
          setSessionCookie(reply, "admin_trust");
        }
        return reply.code(202).send(
          ok({
            authenticated: false,
            challenge: true,
            setupKey: result.setupKey,
            recovering: !!result.recoveryToken,
          }),
        );
      }
      await revokeAdminSession(request);
      setSessionCookie(reply, "admin", result.session.token, result.session.maxAge);
      if (result.device) setSessionCookie(reply, "admin_trust", result.device.token, result.device.remaining);
      if (input.finishRecovery) setSessionCookie(reply, "admin_recovery");
      return ok({
        authenticated: true,
        email: result.email,
        role: result.role,
        mfaVerified: result.mfaVerified,
        recoveryCodes: result.recoveryCodes,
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
