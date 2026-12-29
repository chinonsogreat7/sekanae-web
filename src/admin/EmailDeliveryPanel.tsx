import { useState } from "react";
import { Link } from "react-router-dom";
import type { AdminRequest, EmailDelivery, EmailReport } from "../../packages/admin/src/workflows";
import { deliveryLabel } from "./email-delivery";
import "./email-delivery.css";

function Outcome({ entry }: { entry: EmailDelivery }) {
  const time = entry.occurredAt ?? entry.at;
  return <span className="delivery-result" data-outcome={entry.outcome ?? entry.status}>
    <strong>{deliveryLabel(entry)}</strong>
    <time dateTime={time}>{new Date(time).toLocaleString()}</time>
  </span>;
}

export function EmailDeliveryPanel({ request, adminBase }: { request: AdminRequest; adminBase: string }) {
  const [report, setReport] = useState<EmailReport>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function load(send = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage(send ? "Requesting test…" : "Checking delivery…");
    let result = "";
    try {
      if (send) {
        const { data } = await request<{ accepted: boolean; reference: string }>("/api/admin/email-delivery/test", {
          method: "POST", body: JSON.stringify({ recipient: report?.testRecipient }),
        });
        result = data.accepted
          ? "Test " + data.reference + " accepted by Resend. Refresh to check delivery."
          : "Test not confirmed by Resend. Check the sender configuration.";
      }
      setReport((await request<EmailReport>("/api/admin/email-delivery")).data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not check delivery. Refresh to try again.");
    } finally {
      setMessage(result);
      setBusy(false);
    }
  }

  return <section className="admin-panel commerce-panel studio-delivery" aria-labelledby="delivery-heading">
    <div className="panel-heading">
      <h2 id="delivery-heading">Email delivery</h2>
      <button type="button" disabled={busy} onClick={() => void load()}>
        {report ? "Refresh delivery" : "Review email delivery"}
      </button>
    </div>
    <p role="status">{message}</p>
    {error && <p role="alert">{error}</p>}
    {report && <>
      <p>{report.webhookConfigured ? "Signing secret configured." : "Webhook signing secret missing or invalid."}{" "}
        {report.lastEvent ? "Last verified event received " + new Date(report.lastEvent).toLocaleString() : "No verified event received yet."}</p>
      <h3>Last 30 days</h3>
      <div className="waitlist-counts">
        <span><strong>{report.counts.delivered}</strong>Delivered</span>
        <span><strong>{report.counts.waiting}</strong>Unconfirmed</span>
        <span><strong>{report.counts.delayed}</strong>Delayed</span>
        <span><strong>{report.counts.problems}</strong>Delivery issues</span>
        <span><strong>{report.counts.skipped}</strong>Skipped</span>
      </div>
      <p>Delivered means the receiving mail server accepted the message. Earlier sends may have no delivery record.</p>
      <section className="delivery-test" aria-label="Delivery test">
        <h3>Delivery test</h3>
        {report.latestTest && <p>Latest test <Outcome entry={report.latestTest} /></p>}
        {report.testRecipient
          ? <p>Send one test to {report.testRecipient}. No order or payment will be created.</p>
          : <p>Configure a test mailbox on the API to enable this check.</p>}
        {report.testEnabled
          ? <button type="button" disabled={busy} onClick={() => void load(true)}>Send one test email</button>
          : report.testRecipient && <p>Check the sending and webhook settings and verify your authenticator in Account &amp; access.</p>}
      </section>
      <h3>Recent messages</h3>
      {!report.recent.length && <p>No sends recorded in the last 30 days.</p>}
      <ul className="delivery-list">
        {report.recent.map((entry, i) => <li key={entry.at + i}>
          <span>{entry.template.replaceAll("_", " ")}
            {entry.orderId && <Link to={adminBase + "/orders?order=" + encodeURIComponent(entry.orderId)}>Order #{entry.orderId.slice(0,8)}</Link>}
          </span>
          <Outcome entry={entry} />
        </li>)}
      </ul>
    </>}
  </section>;
}
