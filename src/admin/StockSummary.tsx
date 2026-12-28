import { economics, stockCsv, type StockRow } from "./stock-report";

export function StockSummary({ stock, tax }: { stock: StockRow[]; tax: number }) {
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
    const url = URL.createObjectURL(new Blob([stockCsv(stock, tax)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "SEKANAE-stock-" + new Date().toISOString().slice(0, 10) + ".csv";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
      <button type="button" onClick={download}>
        Export inventory CSV
      </button>
      <p>
        Compare physical counts with on-hand quantities, including held units. Correct differences below in
        Stock by colour and unit cost.
      </p>
      <div className="stock-report" role="region" aria-label="Stock and margin estimates" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Piece</th>
              <th scope="col">On hand</th>
              <th scope="col">Available</th>
              <th scope="col">Cost</th>
              <th scope="col">Profit per unit</th>
              <th scope="col">Margin</th>
            </tr>
          </thead>
          <tbody>
            {stock.map((row) => {
              const { profit, margin } = economics(row, tax);
              return (
                <tr key={row.id}>
                  <th scope="row">
                    {row.sku && <small>{row.sku} · </small>}
                    {row.name}
                  </th>
                  <td>{row.quantity}</td>
                  <td>{row.available}</td>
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
