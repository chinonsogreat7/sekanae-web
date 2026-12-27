import Stripe from "stripe";
import { config } from "../config.js";

export class PaymentServiceError extends Error {
  constructor(
    public readonly code:
      | "STRIPE_UNAVAILABLE"
      | "STRIPE_NOT_CONFIGURED"
      | "ORDER_NOT_FOUND"
      | "ORDER_NOT_PAYABLE"
      | "CHECKOUT_SESSION_NOT_FOUND"
      | "CHECKOUT_SESSION_NOT_PAID"
      | "CHECKOUT_SESSION_EXPIRED"
      | "WEBHOOK_SECRET_REQUIRED"
      | "WEBHOOK_VERIFICATION_FAILED",
    message: string,
    public readonly statusCode: number,
  ) {
    super(message);
  }
}

export function getStripe() {
  if (!config.STRIPE_SECRET_KEY) {
    throw new PaymentServiceError("STRIPE_NOT_CONFIGURED", "STRIPE_SECRET_KEY is not configured.", 503);
  }

  return new Stripe(config.STRIPE_SECRET_KEY, {
    apiVersion: "2026-04-22.dahlia",
  });
}
