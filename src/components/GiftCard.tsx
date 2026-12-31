import { colorLabel } from "../../packages/catalog/src/color-label";
import { useState } from "react";
import type { CartItem } from "../context/store-types";
import type { Product } from "../data/catalog";

export function GiftCard({
  items,
  toggle,
}: {
  items: (CartItem & { product: Product })[];
  toggle: (id: string, color: string) => void;
}) {
  const [message, setMessage] = useState("");
  const [signed, setSigned] = useState("");
  const hasGifts = items.some((item) => item.giftWrap);
  return (
    <details className="wide checkout-gifts" open={hasGifts || undefined}>
      <summary>Gift packaging &amp; message</summary>
      <p>Choose the pieces to wrap. Include one personal card with your order.</p>
      {items.map(({ product, color, quantity, giftWrap }) => (
        <label className="checkbox-row" key={JSON.stringify([product.id, color])}>
          <input type="checkbox" checked={giftWrap} onChange={() => toggle(product.id, color)} />
          {quantity} × {product.name} · {colorLabel(color)}
        </label>
      ))}
      {hasGifts && (
        <>
          <label>
            Personal message
            <textarea
              name="giftMessage"
              maxLength={240}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write a note to the recipient"
            />
            <small>{message.length} / 240</small>
          </label>
          <label>
            From (optional)
            <input
              name="giftSigner"
              maxLength={50}
              value={signed}
              onChange={(e) => setSigned(e.target.value)}
            />
          </label>
          {(message.trim() || signed.trim()) && (
            <section aria-label="Gift card preview" className="gift-preview">
              <small>SEKANAÉ</small>
              <p>{message.trim()}</p>
              {signed.trim() && <i>From {signed.trim()}</i>}
            </section>
          )}
        </>
      )}
    </details>
  );
}
