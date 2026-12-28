import { invalidateCatalog } from "../api/catalog-events";
import { Insights } from "./Insights";
import { useState } from "react";
import type { AdminRequest } from "../../packages/admin/src/workflows";
import { destinations } from "../../packages/catalog/src/destinations";
import "../components/commerce.css";
type OperationsData = {
  waiting: number;
  issues: { order_id: string; extra_payments?: string[] }[];
  stock: {
    id: string;
    sku: string | null;
    name: string;
    cost_cents: number | null;
    quantity: number;
    updated: string;
    colors: string[];
    variants: Record<string, number> | null;
  }[];
  reviews: { id: string; name: string; stars: number; body: string }[];
  returns: {
    id: string;
    order_id: string;
    product_name: string;
    color: string;
    reason: string;
    status: string;
  }[];
  rates: { country: string; amount: string; min: number; max: number }[];
};
export function Operations({ request, onChange }: { request: AdminRequest; onChange: () => void }) {
  const [product, choose] = useState("");
  const [data, set] = useState<OperationsData>();
  const [busy, working] = useState(false),
    [message, say] = useState("");
  async function update(body?: object) {
    working(true);
    try {
      if (body) await request("/api/admin/operations", { method: "POST", body: JSON.stringify(body) });
      set((await request<OperationsData>("/api/admin/operations")).data);
      if (body) onChange();
      say(body ? "Saved" : "");
    } catch {
      say("Check your entries and refresh to see the latest changes.");
    } finally {
      working(false);
    }
  }
  const item = data?.stock.find((s) => s.id === product);
  return (
    <>
      <Insights request={request} />
      <section id="shop-operations" className="admin-panel commerce-panel">
        <div className="panel-heading">
          <h2>Stock, payments and client care</h2>
          <button disabled={busy} onClick={() => void update()}>
            {data ? "Refresh" : "Open"}
          </button>
        </div>
        <p role="status">{busy ? "Updating…" : message}</p>
        {data && (
          <>
            <p>
              {data.waiting} waiting for launch · {data.reviews.length} reviews to moderate ·{" "}
              {data.returns.length} active returns
            </p>
            {data.issues.map((i) => (
              <article key={i.order_id}>
                <p role="alert">Check payment for order {i.order_id} against Stripe.</p>
                {!!i.extra_payments?.length && (
                  <p>Additional payments recorded for this order include {i.extra_payments.join(", ")}. Check each in Stripe before marking this reviewed.</p>
                )}
                <button
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm("Confirm that you reconciled this order in Stripe. This only clears the alert.")
                    )
                      void update({ kind: "resolve", id: i.order_id });
                  }}
                >
                  Mark reviewed
                </button>
              </article>
            ))}
            <details>
              <summary>Stock by colour and unit cost</summary>
              <label className="commerce-form">
                Product
                <select value={product} onChange={(e) => choose(e.target.value)}>
                  <option value="">Select a piece</option>
                  {data.stock.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku ? `${p.sku} · ${p.name}` : p.name}
                    </option>
                  ))}
                </select>
              </label>
              {item && (
                <form
                  className="commerce-form"
                  key={item.id + item.updated}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const variants =
                      f.get("mode") === "variants"
                        ? Object.fromEntries(item.colors.map((c, i) => [c, Number(f.get("c" + i))]))
                        : null;
                    if (
                      variants &&
                      Object.values(variants).reduce((a, b) => a + b, 0) !== item.quantity &&
                      !confirm("Replace total stock with the sum of these allocations?")
                    )
                      return;
                    await update({
                      kind: "inventory",
                      id: item.id,
                      updated: item.updated,
                      cost: f.get("cost") === "" ? null : Number(f.get("cost")),
                      variants,
                    });
                    invalidateCatalog("");
                  }}
                >
                  <label>
                    Cost per unit (€)
                    <input
                      type="number"
                      min="0"
                      step=".01"
                      name="cost"
                      defaultValue={item.cost_cents === null ? "" : item.cost_cents / 100}
                    />
                  </label>
                  <label>
                    Stock ({item.quantity} units)
                    <select name="mode" defaultValue={item.variants ? "variants" : "shared"}>
                      <option value="shared">Shared</option>
                      {!!item.colors.length && <option value="variants">By colour</option>}
                    </select>
                  </label>
                  {item.colors.map((c, i) => (
                    <label key={c}>
                      {c}
                      <input
                        type="number"
                        min="0"
                        max="1000000"
                        required
                        name={"c" + i}
                        defaultValue={item.variants?.[c] ?? 0}
                      />
                    </label>
                  ))}
                  <button disabled={busy}>Save stock and cost</button>
                </form>
              )}
              <p>
                By colour replaces total stock with these quantities. Switch back to Shared before changing
                the colour list or editing the total elsewhere.
              </p>
            </details>
            {data.reviews.map((r) => (
              <article key={r.id}>
                <strong>
                  {r.name} · {r.stars}/5
                </strong>
                <p>{r.body}</p>
                {["approved", "rejected"].map((status, i) => (
                  <button
                    key={status}
                    disabled={busy}
                    onClick={() => void update({ kind: "review", id: r.id, status })}
                  >
                    {i ? "Reject" : "Publish"}
                  </button>
                ))}
              </article>
            ))}
            {data.returns.map((r) => (
              <article key={r.id}>
                <strong>
                  {r.product_name} · {r.color} · #{r.order_id.slice(0, 8)}
                </strong>
                <p>
                  {r.status} · {r.reason}
                </p>
                {(r.status === "requested" ? ["approved", "declined"] : ["received"]).map((status) => (
                  <button
                    key={status}
                    disabled={busy}
                    onClick={() => void update({ kind: "return", id: r.id, status })}
                  >
                    Mark {status}
                  </button>
                ))}
              </article>
            ))}
            <details>
              <summary>Delivery by country</summary>
              <p>
                Enter the base fee in EUR and estimated business days. Unset destinations use the store
                default.
              </p>
              {destinations.map((d) => {
                const rate = data.rates.find((r) => r.country === d.code);
                return (
                  <form
                    className="commerce-form"
                    key={d.code + JSON.stringify(rate)}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void update({
                        kind: "rate",
                        id: d.code,
                        amount: Number(f.get("amount")),
                        min: Number(f.get("min")),
                        max: Number(f.get("max")),
                      });
                    }}
                  >
                    <strong>{d.name}</strong>
                    <label>
                      Fee (€)
                      <input
                        required
                        type="number"
                        step=".01"
                        min="0"
                        name="amount"
                        defaultValue={rate ? Number(rate.amount) : ""}
                      />
                    </label>
                    <label>
                      Minimum days
                      <input required type="number" min="1" max="365" name="min" defaultValue={rate?.min} />
                    </label>
                    <label>
                      Maximum days
                      <input required type="number" min="1" max="365" name="max" defaultValue={rate?.max} />
                    </label>
                    <button disabled={busy}>Save {d.code}</button>
                  </form>
                );
              })}
            </details>
          </>
        )}
      </section>
    </>
  );
}
