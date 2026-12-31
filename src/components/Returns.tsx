import { colorLabel } from "../../packages/catalog/src/color-label";
import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { useStore } from "../context/store-context";
import { commerce } from "../api/commerce";
type Item = {
  id: string;
  order_id: string;
  order_status: string;
  ordered_at: string;
  refund_pending: boolean | null;
  can_return: boolean;
  product_name: string;
  color: string;
  quantity: number;
  status: string | null;
  carrier: string | null;
  tracking: string | null;
};
const stages = new Map([
  ["paid", "Payment confirmed"], ["processing", "Preparing your order"],
  ["fulfilled", "Shipped"], ["refunded", "Refunded"], ["cancelled", "Cancelled"],
]);

export function Returns() {
  const { customerAccount, openAccountPrompt } = useStore();
  return (
    <section className="returns-list">
      <h2>Track an order or request a return</h2>
      {customerAccount ? (
        <Requests key={customerAccount.email} />
      ) : (
        <button
          onClick={() => openAccountPrompt("Use your order email to see shipments and returns.", "sign-in")}
        >
          Sign in with your order email
        </button>
      )}
    </section>
  );
}
function Requests() {
  const [attempt, retry] = useState(0);
  const [sending, setSending] = useState(false);
  const [items, set] = useState<Item[]>(),
    [message, say] = useState("");
  useEffect(() => {
    let active = true;
    commerce<Item[]>("customer/returns")
      .then((rows) => {
        if (active) set(rows);
      })
      .catch(() => { if (active) say("Orders couldn’t load. Please try again."); });
    return () => {
      active = false;
    };
  }, [attempt]);
  return (
    <>
      <p role="status">
        {message || (!items ? "Loading orders…" : items.length ? "" : "No paid orders found for this email.")}
      </p>
      {!items && message && <button type="button" onClick={() => { say(""); retry(attempt + 1); }}>Try again</button>}
      {!!items?.length && <p>For changes or cancellations, <Link to="/client-care">contact Client Care</Link> with your order number.</p>}
      {items?.map((item) => (
        <article key={item.id}>
          <strong>
            {item.product_name} · {colorLabel(item.color)} × {item.quantity}
          </strong>
          <p>
            Order #{item.order_id.slice(0, 8)} · <time dateTime={item.ordered_at}>{new Date(item.ordered_at).toLocaleDateString("en-GB")}</time>
          </p>
          <p>
            {item.refund_pending ? "Refund in progress" : stages.get(item.order_status) ?? "Order received"}
            {item.carrier && item.tracking && " · " + item.carrier + " " + item.tracking}
          </p>
          {item.status ? (
            <p>Return {item.status}</p>
          ) : item.can_return && (
            <details>
              <summary>Request a return</summary>
              <form
                className="commerce-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (sending) return;
                  setSending(true);
                  say("Submitting…");
                  try {
                    await commerce("customer/returns", {
                      item: item.id,
                      reason: new FormData(e.currentTarget).get("reason"),
                    });
                    set((current) =>
                      current?.map((i) => (i.id === item.id ? { ...i, status: "requested" } : i)),
                    );
                    say("Request received. Client Care will confirm eligibility.");
                  } catch {
                    say("Couldn’t send your request. Please contact Client Care.");
                  } finally {
                    setSending(false);
                  }
                }}
              >
                <label>
                  Reason and quantity
                  <textarea required minLength={3} maxLength={600} name="reason" />
                </label>
                <button disabled={sending}>Submit request</button>
              </form>
            </details>
          )}
        </article>
      ))}
    </>
  );
}
