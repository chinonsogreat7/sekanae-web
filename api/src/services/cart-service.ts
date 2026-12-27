import { getProductById } from "./catalog-service.js";
import { getStoreSettings } from "./settings-service.js";
import { convertFromBaseCurrency, type CurrencyCode } from "./pricing-service.js";

export type CartValidationInput = {
  currency?: CurrencyCode;
  items: Array<{
    productId: string;
    quantity: number;
    color?: string;
  }>;
};

export type ValidatedCartItem = {
  productId: string;
  slug: string;
  name: string;
  color: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  availableQuantity: number;
  isAvailable: boolean;
  message?: string;
};

export type ValidatedCart = {
  currency: CurrencyCode;
  subtotal: number;
  items: ValidatedCartItem[];
  canCheckout: boolean;
};

export async function validateCart(input: CartValidationInput): Promise<ValidatedCart> {
  const settings = await getStoreSettings();
  const currency = input.currency ?? (settings.defaultCurrency as CurrencyCode);
  const requested = new Map<string, number>();
  for (const item of input.items)
    requested.set(item.productId, (requested.get(item.productId) ?? 0) + item.quantity);
  const items = await Promise.all(
    input.items.map(async (item) => {
      const product = await getProductById(item.productId);

      if (!product) {
        return {
          productId: item.productId,
          slug: "",
          name: "Unknown product",
          color: item.color ?? "Default",
          quantity: item.quantity,
          unitPrice: 0,
          lineTotal: 0,
          availableQuantity: 0,
          isAvailable: false,
          message: "This product is no longer available.",
        };
      }

      const color = item.color ?? product.colors[0] ?? "Default";
      const validColor = product.colors.length ? product.colors.includes(color) : color === "Default";
      const available = product.variantStock ? (product.variantStock[color] ?? 0) : product.stock;
      const needed = product.variantStock
        ? input.items
            .filter(
              (i) => i.productId === item.productId && (i.color ?? product.colors[0] ?? "Default") === color,
            )
            .reduce((sum, i) => sum + i.quantity, 0)
        : (requested.get(item.productId) ?? item.quantity);
      const isAvailable = validColor && available >= needed;
      const unitPrice = convertFromBaseCurrency(product.price, currency, settings.exchangeRates);

      return {
        productId: product.id,
        slug: product.slug,
        name: product.name,
        color,
        quantity: item.quantity,
        unitPrice,
        lineTotal: isAvailable ? unitPrice * item.quantity : 0,
        availableQuantity: available,
        isAvailable,
        message: isAvailable
          ? undefined
          : !validColor
            ? "This color is no longer available."
            : product.variantStock
              ? "Only " + available + " available in this colour."
              : `Only ${product.stock} available across all colors.`,
      };
    }),
  );

  return {
    currency,
    subtotal: items.reduce((total, item) => total + item.lineTotal, 0),
    items,
    canCheckout: items.length > 0 && items.every((item) => item.isAvailable),
  };
}
