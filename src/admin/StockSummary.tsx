import { useState } from "react";
import { downloadReport, stockForecast, economics, stockCsv, type StockRow } from "./stock-report";

export function StockSummary({ stock, tax }: { stock: StockRow[]; tax: number }) {
  const [scope, setScope] = useState("all");
  const [counts, setCounts] = useState<Record<string, string>>({});
  const visible = stock.filter(row => scope === "all" || (scope === "missing" && row.cost_cents === null) ||
    (scope === "held" && row.quantity > row.available) || row.status === scope);
  const forecast = stockForecast(visible, tax);
  const missing = stock.filter((row) => row.cost_cents === null).length;
  const totals = stock.reduce(
    (s, p) => ({
      units: s.units + p.quantity,
      available: s.available + p.available,
      cost: s.cost + (p.cost_cents ?? 0) * p.quantity,
    }),
    { units: 0, available: 0, cost: 0 },
  );
  function download() {
    downloadReport("stock", stockCsv(visible, tax, counts));
  }
  return (
    <details>
      <summary>Inventory and margins · {totals.units} units on hand</summary>
      <p>
        {totals.available} available after holds · {totals.units - totals.available} held · €
        {(totals.cost / 100).toFixed(2)} known inventory cost.
      </p>
      <p>
        {missing} products need unit costs. Estimates use prices excluding included VAT, before discounts and
        overhead.
      </p>
      <label>Report scope
        <select value={scope} onChange={event => setScope(event.currentTarget.value)}>
          <option value="all">All products</option><option value="published">Published</option>
          <option value="draft">Drafts</option><option value="missing">Missing costs</option>
          <option value="held">Reserved stock</option>
        </select>
      </label>
      <p role="status">{visible.length} products in this report · {forecast.counted} available units with known costs.
        {" "}{forecast.profit !== null ? "Potential gross profit €" + forecast.profit : "No profit estimate"}
        {forecast.margin && " · " + forecast.margin + "% margin"}. {forecast.unknown} available units excluded for missing costs.</p>
      <button type="button" onClick={download}>
        Export inventory CSV
      </button>
      <p>
        Compare physical counts with on-hand quantities, including held units. Export to keep your counts. They clear when you leave and never change stock. Correct differences below in
        Stock by colour and unit cost.
      </p>
      <div className="stock-report" role="region" aria-label="Stock and margin estimates" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Piece</th>
              <th scope="col">On hand</th>
              <th scope="col">Available</th>
              <th scope="col">Count and difference</th>
              <th scope="col">Cost</th>
              <th scope="col">Profit per unit</th>
              <th scope="col">Margin</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const count = Object.hasOwn(counts, row.id) ? counts[row.id] : undefined;
              const difference = Number(count) - row.quantity;
              const { profit, margin } = economics(row, tax);
              return (
                <tr key={row.id}>
                  <th scope="row">
                    {row.sku && <small>{row.sku} · </small>}
                    {row.name}
                  </th>
                  <td>{row.quantity}</td>
                  <td>{row.available}</td>
                  <td><input type="number" min="0" step="1" inputMode="numeric" aria-label={"Physical count for " + (row.sku || row.name)}
                    value={count ?? ""} onChange={event => setCounts({...counts, [row.id]:event.target.value})} />
                    {count && <output>{/^\d+$/.test(count) && Number.isSafeInteger(Number(count))
                      ? difference === 0 ? "Matches" : (difference > 0 ? "+" : "") + difference + " units"
                      : "Use a whole number"}</output>}</td>
                  <td>{row.cost_cents === null ? "—" : "€" + (row.cost_cents / 100).toFixed(2)}</td>
                  <td>{profit === null ? "—" : "€" + profit}</td>
                  <td>{margin === null ? "—" : margin + "%"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
