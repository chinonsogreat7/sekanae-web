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

export function stockCsv(stock: StockRow[], includedTax: number) {
  const rows = stock.map((row) => {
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
      "",
      "",
    ];
  });
  return (
    "\uFEFF" +
    [
      [
        "SKU",
        "Name",
        "Status",
        "On hand",
        "Available",
        "Held",
        "By colour",
        "Price EUR",
        "Cost EUR",
        "Unit profit EUR",
        "Margin %",
        "Physical count",
        "Notes",
      ],
      ...rows,
    ]
      .map((fields) => fields.map(cell).join(","))
      .join("\r\n") +
    "\r\n"
  );
}
