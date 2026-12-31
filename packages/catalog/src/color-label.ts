// Keep the original variant key for swatches, inventory, saved carts and checkout.
export function colorLabel(color: string = "") {
  return color.trim().toLowerCase() === "#d4af37" ? "Gold" : color;
}
