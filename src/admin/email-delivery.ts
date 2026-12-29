import type { EmailDelivery } from "../../packages/admin/src/workflows";

const labels = {
  delivered: "Delivered to mail server",
  delivery_delayed: "Delivery delayed",
  bounced: "Bounced",
  complained: "Spam complaint",
  failed: "Delivery failed",
  suppressed: "Suppressed",
};

export function deliveryLabel({ status, providerIdPresent, outcome }: EmailDelivery) {
  if (outcome) return labels[outcome];
  if (status === "failed") return "Failed to send";
  if (status === "skipped") return "Skipped";
  return providerIdPresent ? "Accepted by Resend · delivery unconfirmed" : "Sent status without a provider ID";
}
