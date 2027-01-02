export type StockRow = {
  id: string;
  sku: string | null;
  name: string;
  cost_cents: number | null;
  price_cents: number;
  status: string;
  quantity: number;
  available: number;
  updated: string;
  colors: string[];
  variants: Record<string, number> | null;
};

export function economics(row: StockRow, includedTax: number) {
  const net = row.price_cents / (1 + includedTax);
  const profit = row.cost_cents === null ? null : net - row.cost_cents;
  return {
    profit: profit === null ? null : (profit / 100).toFixed(2),
    margin: profit === null || net <= 0 ? null : ((profit / net) * 100).toFixed(1),
  };
}

function cell(value: string | number) {
  const raw = String(value);
  const escaped = typeof value === "string" && /^[\s\uFEFF]*[=+@-]/.test(raw) ? "'" + raw : raw;
  return '"' + escaped.replaceAll('"', '""') + '"';
}

export function reportCsv(rows: (string | number)[][]) {
  return "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function downloadReport(kind: "stock" | "drafts", csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "SEKANAE-" + kind + "-" + new Date().toISOString().slice(0, 10) + ".csv";
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function stockCsv(stock: StockRow[], includedTax: number, counts: Record<string, string> = {}) {
  const rows = stock.map((row) => {
    const raw = Object.hasOwn(counts, row.id) ? counts[row.id] : "";
    const counted = /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
    const { profit, margin } = economics(row, includedTax);
    return [
      row.sku ?? "",
      row.name,
      row.status,
      row.quantity,
      row.available,
      row.quantity - row.available,
      row.variants ? JSON.stringify(row.variants) : "",
      row.price_cents / 100,
      row.cost_cents === null ? "" : row.cost_cents / 100,
      profit === null ? "" : Number(profit),
      margin === null ? "" : Number(margin),
      counted ?? "",
      counted !== null && counted !== row.quantity ? "Difference " + (counted - row.quantity) : "",
    ];
  });
  return reportCsv([
    [
      "SKU", "Name", "Status", "On hand", "Available", "Held", "By colour",
      "Price EUR", "Cost EUR", "Unit profit EUR", "Margin %", "Physical count", "Notes",
    ],
    ...rows,
  ]);
}

export function stockForecast(rows: StockRow[], includedTax: number) {
  let cost = 0, sales = 0, counted = 0, unknown = 0;
  for (const row of rows) {
    if (row.cost_cents === null) {
      unknown += row.available;
      continue;
    }
    counted += row.available;
    sales += row.price_cents * row.available / (1 + includedTax);
    cost += row.cost_cents * row.available;
  }
  return {
    counted, unknown, profit: counted ? ((sales - cost) / 100).toFixed(2) : null,
    margin: sales > 0 ? ((sales - cost) / sales * 100).toFixed(1) : null,
  };
}
