import type { CheckoutEvidence } from "../../packages/admin/src/workflows";

function confirmationStatus({ status, providerIdPresent }: CheckoutEvidence["confirmations"][number]) {
  if (status === "failed") return "Failed";
  if (status === "skipped") return "Skipped";
  return providerIdPresent ? "Accepted by Resend" : "Sent status without a provider ID";
}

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
          {confirmationStatus(entry)} · <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time>
        </p>
      ))}
      <small>Check Resend or the recipient’s inbox to verify delivery.</small>
    </details>
  );
}
