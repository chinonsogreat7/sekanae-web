import { colorLabel } from "../../packages/catalog/src/color-label";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { type Product } from "../data/catalog";
import { useStore } from "../context/store-context";
import { formatMoney } from "../utils/money";
import { ProductImage } from "./ProductImage";

type QuickViewProps = {
  product: Product | null;
  color?: string;
  onClose: () => void;
};

export function QuickView({ product, color, onClose }: QuickViewProps) {
  const dialogRef = useDialogFocus(Boolean(product), onClose);
  const { currency, exchangeRates, addToCart } = useStore();

  if (!product || !color) {
    return null;
  }

  const available = (product.variantStock?.[color]??product.stock)>0 && (product.colors.length ? product.colors.includes(color) : color === "Default");
  return createPortal(
    <div ref={dialogRef} className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`${product.name} quick view`}>
      <div className="quick-view-frame">
        <button className="icon-button modal-close" type="button" aria-label="Close quick view" onClick={onClose}>
          <X size={20} />
        </button>
        <div className="quick-view">
          <ProductImage images={product.images} imageAlt={product.imageAlt} alt={product.name} sizes="(max-width: 820px) 90vw, 460px" />
          <div>
            <p className="microcopy">{product.collection}</p>
            <h2>{product.name}</h2>
            <p className="price-line">{formatMoney(product.price, currency, exchangeRates)}</p>
            <p>{product.description}</p>
            <dl className="detail-list">
              {product.colors.length > 0 && <div><dt>Color</dt><dd>{colorLabel(color)}</dd></div>}
              <div>
                <dt>Material</dt>
                <dd>{product.material}</dd>
              </div>
              <div>
                <dt>Occasion</dt>
                <dd>{product.occasion.join(", ")}</dd>
              </div>
            </dl>
            <button className="primary-button" type="button" disabled={!available} onClick={() => { addToCart(product.id, color); onClose(); }}>
              {available ? "Add to cart" : "Unavailable"}
            </button>
          </div>
        </div>
      </div>
    </div>, document.body,
  );
}
