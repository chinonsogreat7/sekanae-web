import { ZodError } from "zod";
import type { FastifyInstance } from "fastify";

export type ApiResponse<TData, TMeta = Record<string, never>> = {
  data: TData;
  meta?: TMeta;
};

export function ok<TData, TMeta = Record<string, never>>(
  data: TData,
  meta?: TMeta,
): ApiResponse<TData, TMeta> {
  return meta ? { data, meta } : { data };
}

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "The request payload or query parameters are invalid.",
          details: error.flatten(),
        },
      });
    }

    if (
      error instanceof Error &&
      (error as { code?: string }).code === "P0001" &&
      ["Update colour allocations in Studio first", "Stock is reserved"].includes(error.message)
    ) {
      return reply
        .status(409)
        .send({
          error: {
            code: "INVENTORY_CONFLICT",
            message: "Check active reservations and per-colour stock in Studio before changing the total.",
          },
        });
    }
    const maybeHttpError = error as { statusCode?: number; message?: string };
    const statusCode =
      maybeHttpError.statusCode && maybeHttpError.statusCode >= 400 ? maybeHttpError.statusCode : 500;

    if (statusCode >= 500) {
      _request.log.error(
        { statusCode, route: _request.routeOptions.url, type: error instanceof Error ? error.name : "Error" },
        "API request failed",
      );
    }

    return reply.status(statusCode).send({
      error: {
        code: statusCode >= 500 ? "INTERNAL_SERVER_ERROR" : "REQUEST_ERROR",
        message: statusCode >= 500 ? "Something went wrong." : (maybeHttpError.message ?? "Request failed."),
      },
    });
  });
}
