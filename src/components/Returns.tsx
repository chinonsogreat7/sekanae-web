import { colorLabel } from "../../packages/catalog/src/color-label";
import { useState, useEffect } from "react";
import { useStore } from "../context/store-context";
import { commerce } from "../api/commerce";
type Item = {
  id: string;
  order_id: string;
  product_name: string;
  color: string;
  quantity: number;
  status: string | null;
  carrier: string | null;
  tracking: string | null;
};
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
  const [items, set] = useState<Item[]>(),
    [message, say] = useState("");
  useEffect(() => {
    let active = true;
    commerce<Item[]>("customer/returns")
      .then((rows) => {
        if (active) set(rows);
      })
      .catch(() => say("Orders couldn’t load. Please try again."));
    return () => {
      active = false;
    };
  }, []);
  return (
    <>
      <p role="status">
        {message || (!items ? "Loading orders…" : items.length ? "" : "No fulfilled purchases yet.")}
      </p>
      {items?.map((item) => (
        <article key={item.id}>
          <strong>
            {item.product_name} · {colorLabel(item.color)} × {item.quantity}
          </strong>
          <p>
            Order #{item.order_id.slice(0, 8)} {item.carrier && " · " + item.carrier + " " + item.tracking}
          </p>
          {item.status ? (
            <p>Return {item.status}</p>
          ) : (
            <details>
              <summary>Request a return</summary>
              <form
                className="commerce-form"
                onSubmit={async (e) => {
                  e.preventDefault();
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
                  }
                }}
              >
                <label>
                  Reason and quantity
                  <textarea required minLength={3} maxLength={600} name="reason" />
                </label>
                <button>Submit request</button>
              </form>
            </details>
          )}
        </article>
      ))}
    </>
  );
}
