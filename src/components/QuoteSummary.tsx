import { colorLabel } from "../../packages/catalog/src/color-label";
import { maltaFreeDeliveryEUR } from "../../packages/catalog/src/destinations";
import type { CartQuote } from "../api/orders";
import { formatCurrencyAmount } from "../utils/money";

type Props = {
  destination?: string;
  resumeOrderId?: string;
  quote: CartQuote | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
};
export function DeliveryProgress({ quote }: { quote: CartQuote }) {
  if (!quote.canCheckout || quote.items.some(item => !item.isAvailable)) return null;
  // The quote has already applied the shop's exchange rate and discount.
  const threshold = quote.freeDeliveryThreshold ?? (quote.currency === "EUR" ? maltaFreeDeliveryEUR : 0);
  if (quote.shipping === 0) return <p role="status" className="delivery-progress">Your order qualifies for free Malta delivery.</p>;
  if (!(threshold > 0)) return <p>Free Malta delivery from €{maltaFreeDeliveryEUR} after discounts.</p>;
  const goal = Math.round(threshold * 100);
  const value = Math.max(0, Math.round(quote.subtotal * 100) - Math.round(quote.discount * 100));
  if (value >= goal) return null;
  return <section className="delivery-progress" aria-label="Free delivery">
    <p role="status">{formatCurrencyAmount((goal - value) / 100, quote.currency)} more after discounts qualifies for free Malta delivery.</p>
    <progress value={value} max={goal} aria-label="Progress towards free Malta delivery" />
    <small>On orders of {formatCurrencyAmount(threshold, quote.currency)} after discounts.</small>
  </section>;
}

export function QuoteSummary({ quote, loading, error, retry, destination, resumeOrderId }: Props) {
  if (loading) return <p role="status">Checking prices and delivery…</p>;
  if (error)
    return (
      <section role="alert">
        <p>{error}</p>
        <button type="button" className="secondary-button" onClick={retry}>
          Try again
        </button>
      </section>
    );
  if (!quote) return null;
  const money = (amount: number) => formatCurrencyAmount(amount, quote.currency);
  return (
    <>
      {quote.items.map((item, index) => (
        <div key={`${item.productId}:${item.color}:${index}`}>
          <span>
            {item.name} / {colorLabel(item.color)} × {item.quantity}
            {!item.isAvailable && <strong className="quote-item-error">{item.message}</strong>}
          </span>
          <strong>{item.isAvailable ? money(item.lineTotal) : "Unavailable"}</strong>
        </div>
      ))}
      {quote.canCheckout ? (
        <>
          <div>
            <span>Subtotal</span>
            <strong>{money(quote.subtotal)}</strong>
          </div>
          {quote.discount > 0 && (
            <div className="promo-discount-row">
              <span>Promo ({quote.promoCode})</span>
              <strong>−{money(quote.discount)}</strong>
            </div>
          )}
          <div>
            <span>{destination ? "Delivery in Malta" : "Estimated delivery in Malta"}</span>
            <strong>{quote.shipping === 0 ? "Complimentary" : money(quote.shipping)}</strong>
          </div>
          {quote.delivery && (
            <p>
              Allow 1–2 working days for processing, then {quote.delivery.min}–{quote.delivery.max} working days for delivery.
            </p>
          )}
          <DeliveryProgress quote={quote} />
          <div>
            <span>{quote.taxIncluded ? "VAT included" : "VAT"}</span>
            <strong>{money(quote.tax)}</strong>
          </div>
          <div className="summary-total">
            <span>Total</span>
            <strong>{money(quote.total)}</strong>
          </div>
        </>
      ) : (
        <p role="alert">
          {resumeOrderId
            ? "Your previous checkout may still have these items reserved. Try resuming payment above before changing your cart."
            : "Please update unavailable items in your cart before checkout."}
        </p>
      )}
    </>
  );
}
