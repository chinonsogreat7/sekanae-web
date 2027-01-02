import { colorLabel } from "../../packages/catalog/src/color-label";
import { productPath } from "../../packages/catalog/src/product-search";
import { Eye, Heart, ShoppingBag } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { type Product } from "../data/catalog";
import { useStore } from "../context/store-context";
import { formatMoney } from "../utils/money";
import { colourStock, preferredColour, getProductTags, getSwatchClassName, getSwatchStyle } from "../utils/product-display";
import { ProductImage } from "./ProductImage";

type ProductCardProps = {
  product: Product;
  onQuickView?: (selection: { id: string; color: string }) => void;
};

export function ProductCard({ product, onQuickView }: ProductCardProps) {
  const { currency, exchangeRates, addToCart, toggleWishlist, isWishlisted } = useStore();
  const [choice, setSelectedColor] = useState("");
  const selectedColor = preferredColour(product, choice);
  const soldOut = colourStock(product, selectedColor) < 1;
  const productUrl = productPath(product.slug) + (product.colors.length > 1 ? `?color=${encodeURIComponent(selectedColor)}` : "");

  return (
    <article className="product-card">
      <Link to={productUrl} className="product-image-link">
        <ProductImage
          images={product.images} imageAlt={product.imageAlt}
          alt={product.name}
          sizes="(max-width: 359px) 90vw, (max-width: 1180px) 46vw, 24vw"
          decoding="async"
          loading="lazy"
        />
        <div className="product-flags">
          {getProductTags(product).map((tag) => <span key={tag}>{tag}</span>)}
        </div>
      </Link>
      <div className="product-card-body">
        <div>
          <p className="microcopy">{product.category}</p>
          {soldOut && <span className="stock-label">Sold out</span>}
          <h3>
            <Link to={productUrl}>{product.name}</Link>
          </h3>
          <p>{formatMoney(product.price, currency, exchangeRates)}</p>
        </div>
        <div className="swatches" role="group" aria-label={`${product.name} colors`}>
          {product.colors.length > 0 && <span className="swatch-label">{colorLabel(selectedColor)}</span>}
          {product.colors.map((color) => (
            <button
              key={color}
              type="button"
              title={`Select ${colorLabel(color)}`}
              aria-label={`Select ${colorLabel(color)}`}
              aria-pressed={selectedColor === color}
              className="swatch-button"
              onClick={() => setSelectedColor(color)}
            >
              <span className={getSwatchClassName(color)} style={getSwatchStyle(color)} />
            </button>
          ))}
        </div>
      </div>
      <div className="product-actions">
        {soldOut ? (
          <Link to={productUrl} aria-label={`Notify me when ${product.name}, ${colorLabel(selectedColor)} is back`}>Notify me</Link>
        ) : (
          <button type="button" aria-label={`Add ${product.name}, ${colorLabel(selectedColor)}`} onClick={() => addToCart(product.id, selectedColor)}>
            <ShoppingBag size={16} /><span>Add</span>
          </button>
        )}
        <button type="button" aria-label={`Save ${product.name}`} onClick={() => toggleWishlist(product.id)} aria-pressed={isWishlisted(product.id)}>
          <Heart size={16} fill={isWishlisted(product.id) ? "currentColor" : "none"} />
          <span>Save</span>
        </button>
        {onQuickView ? <button type="button" aria-label={`View ${product.name} in Quick view`} onClick={() => onQuickView({ id: product.id, color: selectedColor })}><Eye size={16} /><span>View</span></button> : <Link to={productUrl} aria-label={`View ${product.name}`}><Eye size={16} /><span>View</span></Link>}
      </div>
    </article>
  );
}
