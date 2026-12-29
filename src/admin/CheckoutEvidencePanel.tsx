import type { CheckoutEvidence } from "../../packages/admin/src/workflows";
import { deliveryLabel } from "./email-delivery";

export function CheckoutEvidencePanel({ webhooks, browserReturn, confirmations }: CheckoutEvidence) {
  return (
    <details>
      <summary>Webhook and confirmation email</summary>
      <p>Browser return · {browserReturn ? "Recorded" : "No record"}</p>
      <strong>Stripe checkout webhooks</strong>
      {!webhooks.length && <p>No matching webhook recorded.</p>}
      {webhooks.map(({ id, type, at }) => (
        <p key={id} style={{ overflowWrap: "anywhere" }}>
          {type} · {id} · <time dateTime={at}>{new Date(at).toLocaleString()}</time>
        </p>
      ))}
      <strong>Customer payment confirmation</strong>
      {!confirmations.length && <p>No matching confirmation email recorded.</p>}
      {confirmations.map((entry, i) => (
        <p key={entry.at + i}>
          {deliveryLabel(entry)} · <time dateTime={entry.occurredAt ?? entry.at}>{new Date(entry.occurredAt ?? entry.at).toLocaleString()}</time>
          {entry.outcome && <small> · Accepted by Resend {new Date(entry.at).toLocaleString()}</small>}
        </p>
      ))}
      <small>Delivery confirms that the receiving mail server accepted the message. Inbox placement and reading remain private.</small>
    </details>
  );
}
