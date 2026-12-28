import { useState } from "react";
import type { AdminRequest } from "../../packages/admin/src/workflows";
type Report = {
  summary: Record<string, number>;
  markets: { country: string; currency: string; revenue: number }[];
  products: {
    collection: string;
    currency: string;
    product_name: string | null;
    sales: string;
    profit: string | null;
  }[];
  interest: {
    name: string;
    views: string;
    saves: string;
    quantity: number;
    sold: string;
    days: string | null;
  }[];
};
function percent(n: number, d: number) {
  return d ? ((n * 100) / d).toFixed(1) + "%" : "—";
}
export function Insights({ request }: { request: AdminRequest }) {
  const [report, set] = useState<Report>(),
    [message, say] = useState("");
  const s = report?.summary;
  return (
    <section className="admin-panel commerce-panel">
      <div className="panel-heading">
        <h2>Last 30 days</h2>
        <button
          onClick={async () => {
            say("Loading…");
            try {
              set((await request<Report>("/api/admin/insights")).data);
              say("");
            } catch {
              say("Insights unavailable. Please retry.");
            }
          }}
        >
          {report ? "Refresh insights" : "Show insights"}
        </button>
      </div>
      <p role="status">{message}</p>
      {report && s && (
        <>
          <p>
            {s.launches} launch signups · {s.carts} cart additions · {s.starts} checkout visits
          </p>
          <p>
            {percent(s.converted, s.attempts)} paid · {s.converted} of {s.attempts} submitted checkouts
          </p>
          <p>
            {percent(s.abandoned, s.mature)} unpaid · {s.abandoned} of {s.mature} checkouts over 24 hours old
          </p>
          <p>
            {s.buyers - s.returning} new buyers · {s.returning} returning from earlier periods
          </p>
          <p>
            {percent(s.subscribed_buyers, s.subscribers)} newsletter conversion · {s.subscribed_buyers} of{" "}
            {s.subscribers} new subscribers bought after signup
          </p>
          <details>
            <summary>Net receipts by destination</summary>
            {report.markets.map((m) => (
              <p key={m.country + m.currency}>
                {m.country} · {m.currency} {Number(m.revenue).toFixed(2)}
              </p>
            ))}
          </details>
          <details>
            <summary>Sales and estimated gross profit</summary>
            <p>
              Merchandise excludes tax and delivery. Discounts and refunds are allocated proportionally.
              Profit uses unit costs recorded at checkout. Missing costs appear as —.
            </p>
            {report.products.map((p, i) => (
              <p key={i}>
                <strong>{p.product_name ?? p.collection + " total"}</strong> · {p.currency} {p.sales} sales ·{" "}
                {p.profit ?? "—"} profit · {p.profit !== null && Number(p.sales) > 0 ? (Number(p.profit)*100/Number(p.sales)).toFixed(1)+"%" : "—"} margin
              </p>
            ))}
          </details>
          <details>
            <summary>Product demand and stock forecast</summary>
            <p>
              Current saves and available stock. Days remaining assumes the last 30 days of demand continue.
            </p>
            {report.interest.map((p, i) => (
              <article key={i}>
                <strong>{p.name}</strong>
                <p>
                  {p.views} views · {p.saves} saves · {p.sold} sold · {p.quantity} available ·{" "}
                  {p.days === null ? "No sales history" : p.days + " days left"}
                </p>
              </article>
            ))}
          </details>
        </>
      )}
    </section>
  );
}
