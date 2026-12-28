import { orderFiltersSchema, orderStatuses, paymentStatuses } from "../../../packages/admin/src/workflows.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getAdminActorEmail, identity, requireAdmin } from "../auth/admin.js";
import { ok } from "../http.js";
import { editStudioOrder, getStudioOrder } from "../repositories/studio-order-repository.js";
import { syncOrderRefunds } from "../services/stripe-refunds.js";
import { openApiSchemas } from "../openapi/schemas.js";
import { listOrders } from "../services/order-service.js";

const orderListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const idParamSchema = z.object({
  id: z.string().uuid(),
});

const orderUpdateSchema = z.object({
  revision: z.number().int().positive(),
  status: z.enum(["processing", "fulfilled"]).optional(),
  carrier:z.string().trim().min(1).max(80).optional(),
  tracking:z.string().trim().min(1).max(120).optional(),
  adminNotes: z.string().max(1000).optional(),
}).strict().refine(p=>(!p.carrier&&!p.tracking)||(p.status==="fulfilled"&&!!p.carrier&&!!p.tracking)).refine(p => p.status !== undefined || p.adminNotes !== undefined);

export async function registerAdminOrderRoutes(app: FastifyInstance) {
  app.addHook("preValidation", requireAdmin);

  app.get("/admin/orders", {
    schema: {
      tags: ["Admin"],
      summary: "List orders",
      security: [{ bearerAuth: [] }],
      querystring: {
        type: "object",
        properties: {
          q: { type: "string", maxLength: 200 },
          refund: { type: "string", enum: ["pending", "exclude_pending"] },
          paymentStatus: { type: "string", enum: paymentStatuses },
          from: { type: "string", format: "date" },
          to: { type: "string", format: "date" },
          status: { type: "string", enum: orderStatuses },
          email: { type: "string", format: "email" },
          limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          offset: { type: "integer", minimum: 0, default: 0 },
        },
      },
      response: {
        200: openApiSchemas.orderListResponse,
        400: openApiSchemas.error,
        401: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request) => {
    const query = orderListQuerySchema.parse(request.query);
    const filters = orderFiltersSchema.parse(request.query);
    const { items, total } = await listOrders({
      ...query, ...filters,
      status: filters.status || undefined,
      paymentStatus: filters.paymentStatus || undefined,
    });

    return ok(items, { total, limit: query.limit, offset: query.offset });
  });

  app.get("/admin/orders/:id", {
    schema: {
      tags: ["Admin"],
      summary: "Get order",
      security: [{ bearerAuth: [] }],
      params: openApiSchemas.idParams,
      response: {
        200: openApiSchemas.studioOrderResponse,
        401: openApiSchemas.error,
        404: openApiSchemas.error,
        409: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const order = await getStudioOrder(id, identity(request).role === "owner");

    if (!order) {
      return reply.status(404).send({
        error: {
          code: "ORDER_NOT_FOUND",
          message: "Order not found.",
        },
      });
    }

    return ok(order);
  });

  app.patch("/admin/orders/:id", {
    schema: {
      tags: ["Admin"],
      summary: "Update order status",
      security: [{ bearerAuth: [] }],
      params: openApiSchemas.idParams,
      body: openApiSchemas.adminOrderUpdateBody,
      response: {
        200: openApiSchemas.studioOrderResponse,
        400: openApiSchemas.error,
        401: openApiSchemas.error,
        404: openApiSchemas.error,
        409: openApiSchemas.error,
        503: openApiSchemas.error,
      },
    },
  }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const payload = orderUpdateSchema.parse(request.body);
    if (!await editStudioOrder(id, payload, getAdminActorEmail(request))) {
      return reply.code(409).send({ error: {
        code: "ORDER_CONFLICT", message: "This order changed or the action is unavailable. Reload the order before saving.",
      } });
    }
    return ok(await getStudioOrder(id, identity(request).role === "owner"));
  });

  app.post("/admin/orders/:id/sync-stripe", {
    schema: { tags: ["Admin"], summary: "Read refund status from Stripe", response: { 200: openApiSchemas.studioOrderResponse, 409: openApiSchemas.error, 503: openApiSchemas.error } },
  }, async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const order = await getStudioOrder(id);
    if (!order || order.paymentProvider !== "stripe" || !order.paymentReference || !["paid","refunded"].includes(order.paymentStatus)) {
      return reply.code(409).send({ error: { code: "UNAVAILABLE", message: "This order has no confirmed Stripe payment." } });
    }
    try {
      await syncOrderRefunds(order, getAdminActorEmail(request));
    } catch {
      return reply.code(503).send({ error: { code: "STRIPE_UNAVAILABLE", message: "Could not verify this payment. Check Stripe and reload before trying again." } });
    }
    return ok(await getStudioOrder(id, identity(request).role === "owner"));
  });
}
