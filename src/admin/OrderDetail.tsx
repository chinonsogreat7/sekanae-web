import { useEffect, useRef, useState } from "react";
import type { AdminRequest, CheckoutEvidence } from "../../packages/admin/src/workflows";
import type { Order } from "./AdminPage";
import { formatCurrencyAmount } from "../utils/money";
import { CheckoutEvidencePanel } from "./CheckoutEvidencePanel";

type Detail = Order & {
  carrier?:string;tracking?:string;
  revision: number;
  adminNotes: string;
  stripeIntent?: string;
  evidence?: CheckoutEvidence;
  refunded: number;
  refundState?: string;
};

type Props = {
  id: string;
  request: AdminRequest;
  back: () => void;
  refresh: () => void;
  canFulfill: boolean;
  canSync: boolean;
};

export function OrderDetail({ id, request, back, refresh, canFulfill, canSync }: Props) {
  const [order, setOrder] = useState<Detail>();
  const [carrier,setCarrier]=useState(""),[tracking,setTracking]=useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const latest = useRef(request);
  const url = "/api/admin/orders/" + encodeURIComponent(id);
  useEffect(() => {
    latest.current = request;
  }, [request]);
  useEffect(() => {
    heading.current?.focus();
    heading.current?.scrollIntoView({ block: "start" });
    const controller = new AbortController();
    latest
      .current<Detail>(url, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          setOrder(data);
          setNotes(data.adminNotes);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setMessage("Unable to load this order. Return to the list and try again.");
      });
    return () => controller.abort();
  }, [url]);

  async function change(action: "notes" | "processing" | "fulfilled" | "sync" | "reload") {
    if (!order || busy) return;
    if(action==="fulfilled"&&!!carrier.trim()!==!!tracking.trim()){setMessage("Enter both carrier and tracking number, or leave both blank.");return}
    if (action === "fulfilled" && !window.confirm("Confirm fulfillment of order #" + id.slice(0, 8) + "?"))
      return;
    setBusy(true);
    setMessage("");
    try {
      const { data } =
        action === "reload"
          ? await request<Detail>(url)
          : action === "sync"
            ? await request<Detail>(url + "/sync-stripe", { method: "POST" })
            : await request<Detail>(url, {
                method: "PATCH",
                body: JSON.stringify({
                  revision: order.revision,
                  ...(action==="fulfilled"&&carrier.trim()?{carrier,tracking}:{}),
                  ...(action === "notes" ? { adminNotes: notes } : { status: action }),
                }),
              });
      setOrder(data);
      setNotes(data.adminNotes);
      setMessage(
        action === "sync"
          ? "Checked Stripe."
          : action === "reload"
            ? "Latest order loaded."
            : "Order updated.",
      );
      refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Update failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const dirty = order && order.adminNotes !== notes;
  const next = order?.status === "paid" ? "processing" : order?.status === "processing" ? "fulfilled" : null;
  const address = order?.shippingAddress;
  return (
    <article className="admin-panel studio-order">
      <div className="panel-heading">
        <h2 ref={heading} tabIndex={-1}>
          Order #{id.slice(0, 8)}
        </h2>
        <button
          type="button"
          className="admin-secondary-action"
          disabled={busy}
          onClick={() => {
            if (!dirty || window.confirm("Discard the unsaved note?")) back();
          }}
        >
          Back to orders
        </button>
      </div>
      <p role="status">{message || (busy ? "Updating…" : !order ? "Loading order…" : "")}</p>
      {order && (
        <div className="studio-pair">
          <section>
            <h3>{order.customer.name}</h3>
            <p>{order.customer.email}</p>
            <p>{new Date(order.createdAt).toLocaleString()}</p>
            <p>
              {[
                address?.line1,
                address?.line2,
                address?.city,
                address?.region,
                address?.postalCode,
                address?.country,
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
            <ul>
              {order.items.map((item) => (
                <li key={item.id}>
                  {item.quantity} × {item.name} ({item.color}) ·{" "}
                  {formatCurrencyAmount(item.lineTotal, order.currency)}
                </li>
              ))}
            </ul>
            {order.notes && <div className="order-notes"><strong>Order note and gift requests</strong><p>{order.notes}</p></div>}
            <p>
              <strong>Fulfillment</strong> ·{" "}
              {order.status === "paid"
                ? order.paymentStatus === "refunded"
                  ? "On hold"
                  : "Awaiting processing"
                : order.status}
            </p>
            {order.carrier&&<p>{order.carrier} · {order.tracking}</p>}
            {canFulfill&&next==="fulfilled"&&<div className="commerce-form">
            <label>Carrier<input value={carrier} maxLength={80} onChange={e=>setCarrier(e.target.value)}/></label>
            <label>Tracking number<input value={tracking} maxLength={120} onChange={e=>setTracking(e.target.value)}/></label>
            <small>Fulfilling sends a shipping email. Leave both blank for untracked delivery.</small></div>}
            {canFulfill && next && order.paymentStatus === "paid" && order.refundState !== "pending" && (
              <button disabled={busy || dirty} onClick={() => change(next)}>
                {next === "processing" ? "Start processing" : "Mark as fulfilled"}
              </button>
            )}
          </section>
          <section>
            <h3>Payment</h3>
            <strong>
              {order.currency} {formatCurrencyAmount(order.total, order.currency)}
            </strong>
            <p>
              {order.paymentProvider ?? "Payment"} · {order.paymentStatus.replaceAll("_", " ")}
            </p>
            {order.refundState && (
              <p>
                Refund · {order.refundState} · {formatCurrencyAmount(order.refunded, order.currency)}{" "}
                confirmed
                {order.refundState === "failed" && ". Review the payment in Stripe before retrying."}
              </p>
            )}
            {order.paymentProvider === "stripe" &&
              canSync &&
              ["paid", "refunded"].includes(order.paymentStatus) && (
                <>
                  <p>Issue refunds in Stripe. Checking status never moves money.</p>
                  {order.evidence && <CheckoutEvidencePanel {...order.evidence} />}
                  {order.stripeIntent && (
                    <a
                      href={
                        "https://dashboard.stripe.com/" +
                        (order.paymentReference?.startsWith("cs_test_") ? "test/" : "") +
                        "payments/" +
                        encodeURIComponent(order.stripeIntent)
                      }
                      target="_blank"
                      rel="noreferrer"
                    >
                      View payment in Stripe ↗
                    </a>
                  )}
                  <button type="button" disabled={busy || dirty} onClick={() => change("sync")}>
                    Check Stripe status
                  </button>
                </>
              )}
            <label>
              Private note
              <textarea
                rows={4}
                disabled={busy}
                value={notes}
                maxLength={1000}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <div className="studio-actions">
              <button disabled={busy || !dirty} onClick={() => change("notes")}>
                Save note
              </button>
              <button
                className="admin-secondary-action"
                disabled={busy}
                onClick={() => {
                  if (!dirty || window.confirm("Discard the unsaved note and load the latest order?"))
                    void change("reload");
                }}
              >
                Reload order
              </button>
            </div>
            {dirty && <small>Save or discard this note before updating fulfillment.</small>}
          </section>
        </div>
      )}
    </article>
  );
}
