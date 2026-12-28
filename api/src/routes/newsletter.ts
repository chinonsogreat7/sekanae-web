import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPool } from "../db/pool.js";
import { ok } from "../http.js";
import {
  NewsletterServiceError,
  subscribeToNewsletter,
  unsubscribeFromNewsletter,
} from "../services/newsletter-service.js";

const subscribeSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1).max(140).optional(),
  source: z.string().min(1).max(80).optional(),
});

const unsubscribeQuerySchema = z.object({
  token: z.string().min(32),
});

const unsubscribeBodySchema = z.object({
  email: z.string().email().optional(),
  token: z.string().min(32).optional(),
}).refine((payload) => payload.email || payload.token, {
  message: "Email or token is required.",
});

function newsletterError(error: NewsletterServiceError) {
  return {
    error: {
      code: error.code,
      message: error.message,
    },
  };
}

export async function registerNewsletterRoutes(app: FastifyInstance) {
  app.post("/availability", async (request, reply) => {
    const { email, productId, color, collection } = z
      .object({
        email: z.string().trim().email().max(254).toLowerCase(),
        collection: z.string().min(1).max(180).optional(),
        productId: z.string().min(1).max(200).optional(),
        color: z.string().min(1).max(120).optional(),
      })
      .strict()
      .parse(request.body);
    if (collection && (productId || color))
      return reply.code(400).send({ error: { message: "Choose a single alert." } });
    const topic = collection
      ? "collection:" + collection
      : productId
        ? "stock:" + JSON.stringify([productId, color ?? null])
        : "launch";
    const result = await getPool().query(
      `insert into shop_notices(topic,recipient,product_id,color,collection)
      select $1,$2,$3,$4,$5 where ($5::text is not null and exists(select from collections where active and title=$5) and not exists(select from products p join available_inventory a on a.product_id=p.id where p.active and p.status='published' and a.quantity>0 and case when $5='New Arrivals' then p.is_new else p.collection=$5 end))
      or ($5::text is null and $3::text is null and $4::text is null and not exists(select from products where active and status='published'))
      or exists(select from products p join available_inventory a on a.product_id=p.id where p.id=$3 and p.active and p.status='published' and coalesce((a.variants->>$4::text)::int,a.quantity)=0
        and ($4::text is null or exists(select from product_colors where product_id=$3 and color=$4)))
      on conflict(topic,recipient) do update set retry_at=shop_notices.retry_at`,
      [topic, email, productId, color, collection],
    );
    if (!result.rowCount) return reply.code(409).send({ error: { message: "Refresh the shop." } });
    return ok({ saved: true });
  });

  app.post("/newsletter/subscribe", {
    schema: {
      tags: ["Newsletter"],
      summary: "Subscribe to newsletter",
      body: {
        type: "object",
        required: ["email"],
        properties: {
          email: { type: "string", format: "email" },
          name: { type: "string", minLength: 1, maxLength: 140 },
          source: { type: "string", minLength: 1, maxLength: 80 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const payload = subscribeSchema.parse(request.body);
      const subscriber = await subscribeToNewsletter(payload);

      return ok({
        email: subscriber.email,
        status: subscriber.status,
      });
    } catch (error) {
      if (error instanceof NewsletterServiceError) {
        return reply.status(error.statusCode).send(newsletterError(error));
      }

      throw error;
    }
  });

  app.post("/newsletter/unsubscribe", {
    schema: {
      tags: ["Newsletter"],
      summary: "Unsubscribe from newsletter",
      body: {
        type: "object",
        properties: {
          email: { type: "string", format: "email" },
          token: { type: "string", minLength: 32 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const payload = unsubscribeBodySchema.parse(request.body);
      const subscriber = await unsubscribeFromNewsletter(payload);

      if (!subscriber) {
        return reply.status(404).send({
          error: {
            code: "SUBSCRIBER_NOT_FOUND",
            message: "Newsletter subscription not found.",
          },
        });
      }

      return ok({
        email: subscriber.email,
        status: subscriber.status,
      });
    } catch (error) {
      if (error instanceof NewsletterServiceError) {
        return reply.status(error.statusCode).send(newsletterError(error));
      }

      throw error;
    }
  });

  app.get("/newsletter/unsubscribe", {
    schema: {
      tags: ["Newsletter"],
      summary: "Unsubscribe from newsletter link",
      querystring: {
        type: "object",
        required: ["token"],
        properties: {
          token: { type: "string", minLength: 32 },
        },
      },
    },
  }, async (request, reply) => {
    try {
      const { token } = unsubscribeQuerySchema.parse(request.query);
      const subscriber = await unsubscribeFromNewsletter({ token });

      if (!subscriber) {
        return reply
          .status(404)
          .type("text/html; charset=utf-8")
          .send("<h1>Subscription not found</h1><p>This unsubscribe link is invalid or expired.</p>");
      }

      return reply
        .type("text/html; charset=utf-8")
        .send("<h1>You are unsubscribed</h1><p>You will no longer receive SEKANAE newsletter emails.</p>");
    } catch (error) {
      if (error instanceof NewsletterServiceError) {
        return reply.status(error.statusCode).send(newsletterError(error));
      }

      throw error;
    }
  });
}
