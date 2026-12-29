import { StockSummary } from "./StockSummary";
import type { StockRow } from "./stock-report";
import { invalidateCatalog } from "../api/catalog-events";
import { Insights } from "./Insights";
import { useRef, useState } from "react";
import type { AdminRequest } from "../../packages/admin/src/workflows";
import { destinations } from "../../packages/catalog/src/destinations";
import "../components/commerce.css";
type OperationsData = {
  waitlist: {
    requests: number;
    people: number;
    recent: number;
    paused: boolean;
    groups: { collection: string | null; requests: number }[];
  };
  issues: { order_id: string; extra_payments?: string[] }[];
  stock: StockRow[];
  includedTax: number;
  defaultFee: number;
  apiMonitoringConfigured?: boolean;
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
  const deliveryRates = useRef<HTMLDetailsElement>(null);
  const [product, choose] = useState("");
  const [mode, setMode] = useState("shared");
  const [data, set] = useState<OperationsData>();
  const [busy, working] = useState(false),
    [message, say] = useState("");
  async function update(body?: object) {
    working(true);
    try {
      if (body) await request("/api/admin/operations", { method: "POST", body: JSON.stringify(body) });
      const next = (await request<OperationsData>("/api/admin/operations")).data;
      if (!next.waitlist || next.includedTax === undefined) throw new Error("Refresh after the API update.");
      set(next);
      setMode(next.stock.find((s) => s.id === product)?.variants ? "variants" : "shared");
      if (body) onChange();
      say(body ? "Saved" : "");
    } catch {
      say("Check your entries and refresh to see the latest changes.");
    } finally {
      working(false);
    }
  }
  const item = data?.stock.find((s) => s.id === product);
  const missingRates = destinations.filter((d) => !data?.rates.some((r) => r.country === d.code));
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
              {data.reviews.length} reviews to moderate · {data.returns.length} active returns
            </p>
            <p>
              Sentry settings · Storefront {import.meta.env.VITE_SENTRY_DSN ? "configured" : "missing"}
              {" · "}API {data.apiMonitoringConfigured === undefined ? "unknown" :
                data.apiMonitoringConfigured ? "configured" : "missing"}
            </p>
            {!!missingRates.length && (
              <p>
                {missingRates.map(d => d.name).join(", ")}{" "}
                {missingRates.length === 1 ? "uses" : "use"} the €{Number(data.defaultFee).toFixed(2)} default
                without a delivery estimate.{" "}
                <button
                  type="button"
                  aria-controls="delivery-rates"
                  onClick={() => {
                    const details = deliveryRates.current;
                    if (!details) return;
                    details.open = true;
                    const fee = details.querySelector<HTMLInputElement>('[data-missing-rate] input[name="amount"]');
                    fee?.focus({ preventScroll: true });
                    fee?.scrollIntoView({ block: "center" });
                  }}
                >
                  Review delivery rates
                </button>
              </p>
            )}
            <section className="launch-report" aria-label="Launch waitlist">
              <h3>Launch waitlist</h3>
              <div className="waitlist-counts">
                <span>
                  <strong>{data.waitlist.people}</strong> people waiting
                </span>
                <span>
                  <strong>{data.waitlist.requests}</strong> pending requests
                </span>
                <span>
                  <strong>{data.waitlist.recent}</strong> added in 7 days
                </span>
              </div>
              {data.waitlist.groups.map((g) => (
                <div className="interest-row" key={JSON.stringify(g.collection)}>
                  <span>{g.collection ?? "Whole shop"}</span>
                  <meter
                    value={g.requests}
                    max={data.waitlist.requests}
                    aria-label={g.collection ?? "Whole shop"}
                  />
                  <strong>{g.requests}</strong>
                </div>
              ))}
              <p>
                Launch and collection emails are{" "}
                <strong>{data.waitlist.paused ? "paused" : "automatic"}</strong>. Each signup gets one email
                when matching stock is available. Pausing keeps requests for up to 180 days. Stock alerts and
                order emails continue.
              </p>
              <button
                disabled={busy}
                onClick={() => {
                  if (
                    data.waitlist.paused &&
                    !confirm(
                      "Resume launch and collection emails? Eligible requests will start sending on the next queue run.",
                    )
                  )
                    return;
                  void update({ kind: "launchMail", id: "launch", paused: !data.waitlist.paused });
                }}
              >
                {data.waitlist.paused ? "Resume launch emails" : "Pause launch emails"}
              </button>
            </section>
            {data.issues.map((i) => (
              <article key={i.order_id}>
                <p role="alert">Check payment for order {i.order_id} against Stripe.</p>
                {!!i.extra_payments?.length && (
                  <p>
                    Additional payments recorded for this order include {i.extra_payments.join(", ")}. Check
                    each in Stripe before marking this reviewed.
                  </p>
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
            <StockSummary stock={data.stock} tax={data.includedTax} />
            <details>
              <summary>Stock by colour and unit cost</summary>
              <label className="commerce-form">
                Product
                <select
                  value={product}
                  onChange={(e) => {
                    choose(e.target.value);
                    setMode(
                      data.stock.find((s) => s.id === e.target.value)?.variants ? "variants" : "shared",
                    );
                  }}
                >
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
                    const counted = variants
                      ? Object.values(variants).reduce((a, b) => a + b, 0)
                      : Number(f.get("physical"));
                    const difference = counted - item.quantity;
                    if (
                      (difference || Boolean(item.variants) !== Boolean(variants)) &&
                      !confirm(
                        item.name +
                          " · " +
                          (variants ? "By colour" : "Shared") +
                          " · " +
                          item.quantity +
                          " → " +
                          counted +
                          " units (" +
                          (difference > 0 ? "+" : "") +
                          difference +
                          "). Save this stock count?",
                      )
                    )
                      return;
                    await update({
                      kind: "inventory",
                      id: item.id,
                      updated: item.updated,
                      cost: f.get("cost") === "" ? null : Number(f.get("cost")),
                      variants,
                      ...(!variants ? { counted } : {}),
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
                    <select name="mode" value={mode} onChange={(e) => setMode(e.target.value)}>
                      <option value="shared">Shared</option>
                      {!!item.colors.length && <option value="variants">By colour</option>}
                    </select>
                  </label>
                  {mode === "shared" ? (
                    <label>
                      Physical count
                      <input
                        required
                        type="number"
                        name="physical"
                        min={0}
                        max={2147483647}
                        step={1}
                        defaultValue={item.quantity}
                      />
                    </label>
                  ) : (
                    item.colors.map((c, i) => (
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
                    ))
                  )}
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
            <details id="delivery-rates" ref={deliveryRates}>
              <summary>Delivery by country · {destinations.length - missingRates.length} of {destinations.length} set</summary>
              <p>
                Enter the base fee in EUR and estimated business days. Unset destinations use the store
                default of €{Number(data.defaultFee).toFixed(2)}. For free delivery, enter 0 and both estimates.
              </p>
              {destinations.map((d) => {
                const rate = data.rates.find((r) => r.country === d.code);
                return (
                  <form
                    className="commerce-form"
                    key={d.code + JSON.stringify(rate)}
                    aria-label={d.name + " delivery"}
                    data-missing-rate={rate ? undefined : true}
                    onInput={e => {
                      const maximum = e.currentTarget.querySelector<HTMLInputElement>('input[name="max"]');
                      maximum?.setCustomValidity("");
                    }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      if (Number(f.get("min")) > Number(f.get("max"))) {
                        const maximum = e.currentTarget.querySelector<HTMLInputElement>('input[name="max"]');
                        maximum?.setCustomValidity("Maximum days must be at least the minimum.");
                        maximum?.reportValidity();
                        return;
                      }
                      void update({
                        kind: "rate",
                        id: d.code,
                        amount: Number(f.get("amount")),
                        min: Number(f.get("min")),
                        max: Number(f.get("max")),
                      });
                    }}
                  >
                    <strong>
                      {d.name}
                      <small> · {rate ? (Number(rate.amount) === 0 ? "Free delivery" : "Rate saved") : "Using default"}</small>
                    </strong>
                    <label>
                      Fee (€)
                      <input
                        required
                        type="number"
                        step=".01"
                        min="0"
                        max="100000"
                        name="amount"
                        aria-label={"Fee (€) for " + d.name}
                        defaultValue={rate ? Number(rate.amount) : ""}
                      />
                    </label>
                    <label>
                      Minimum days
                      <input required type="number" min="1" max="365" name="min" aria-label={"Minimum days for " + d.name} defaultValue={rate?.min} />
                    </label>
                    <label>
                      Maximum days
                      <input required type="number" min="1" max="365" name="max" aria-label={"Maximum days for " + d.name} defaultValue={rate?.max} />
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
