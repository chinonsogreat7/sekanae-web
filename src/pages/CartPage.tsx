import { colorLabel } from "../../packages/catalog/src/color-label";
import { productPath } from "../../packages/catalog/src/product-search";
import {ResumeCheckout} from "../components/ResumeCheckout";
import { ProductImage } from "../components/ProductImage";
import { PromoCodeField } from "../components/PromoCodeField";
import { Minus, Plus, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { CartReminders } from "../components/CartReminders";
import { QuoteSummary } from "../components/QuoteSummary";
import { useCartQuote } from "../hooks/useCartQuote";
import { PageMeta } from "../components/PageMeta";
import { useCatalog } from "../context/CatalogContext";
import { useStore } from "../context/store-context";
import { cartLineLimit } from "../utils/product-display";
import { formatMoney } from "../utils/money";

export function CartPage() {
  const { customerAccount, cartProducts, currency, exchangeRates, cartItems, updateQuantity, removeFromCart, toggleGiftWrap } = useStore();
  const hasCartItems = cartItems.length > 0;
  const quoteState = useCartQuote();
  const { loading, error, retry } = useCatalog();
  const missingItems = cartItems.filter(item => !cartProducts.some(known => known.productId === item.productId));

  return (
    <div className="page section-pad">
      <PageMeta path="/cart" />
      <div className="cart-layout">
        <section>
          <h1>Your Cart</h1>
          <p className="cart-intro">Review your SEKANAE pieces, select gift packaging, and continue to secure checkout.</p>
          {!hasCartItems ? (
            <div className="empty-state">
              <h2>Your cart is quiet.</h2>
              <p>Discover pieces designed for every destination.</p>
              <Link to="/shop" className="primary-button">Shop the collection</Link>
            </div>
          ) : (
            <div className="cart-list">
              {cartProducts.map((item) => (
                <article className="cart-item" key={`${item.productId}:${item.color}`}>
                  <ProductImage images={item.product.images} alt="" sizes="110px" />
                  <div>
                    <h2><Link to={productPath(item.product.slug) + "?color=" + encodeURIComponent(item.color)}>{item.product.name}</Link></h2>
                    <p>{item.product.category} / {colorLabel(item.color)}</p>
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={item.giftWrap}
                        onChange={() => toggleGiftWrap(item.productId, item.color)}
                      />
                      Request gift packaging
                    </label>
                  </div>
                  <div className="quantity-control" role="group" aria-label={`${item.product.name}, ${colorLabel(item.color)} quantity`}>
                    <button type="button" onClick={() => updateQuantity(item.productId, item.quantity - 1, item.color)} aria-label={`Decrease ${item.product.name} ${colorLabel(item.color)} quantity`}>
                      <Minus size={14} />
                    </button>
                    <span>{item.quantity}</span>
                    <button type="button" onClick={() => updateQuantity(item.productId, item.quantity + 1, item.color)} disabled={item.quantity >= cartLineLimit(item.product, item.color, cartItems)} aria-label={`Increase ${item.product.name} ${colorLabel(item.color)} quantity`}>
                      <Plus size={14} />
                    </button>
                  </div>
                  <strong>{formatMoney(item.product.price * item.quantity, currency, exchangeRates)}</strong>
                  <button className="icon-button" type="button" onClick={() => removeFromCart(item.productId, item.color)} aria-label={`Remove ${item.product.name} ${colorLabel(item.color)}`}>
                    <Trash2 size={18} />
                  </button>
                </article>
              ))}
              {missingItems.length > 0 && (loading ? (
                <p role="status">Loading your pieces…</p>
              ) : error ? (
                <div role="alert" className="api-status">
                  <p>We couldn’t load your cart details. Your items are still saved.</p>
                  <button type="button" onClick={retry}>Try again</button>
                </div>
              ) : missingItems.map(item => (
                <article className="cart-item unavailable-item" key={`${item.productId}:${item.color}`}>
                  <p>This piece is no longer available ({colorLabel(item.color)}).</p>
                  <button type="button" className="secondary-button" onClick={() => removeFromCart(item.productId, item.color)}>Remove unavailable piece</button>
                </article>
              )))}
            </div>
          )}
          {customerAccount && <CartReminders key={customerAccount.email} />}
        </section>
        <aside className="summary-card">
          <ResumeCheckout order={quoteState.resumeOrderId} expand={quoteState.quote?.canCheckout === false} />
          <h2>Order Summary</h2>
          {hasCartItems && <PromoCodeField quote={quoteState.quote} loading={quoteState.loading} />}
          {hasCartItems ? (
            <>
              <QuoteSummary {...quoteState} />
              {quoteState.quote?.canCheckout && !missingItems.length ? <Link to="/checkout" className="primary-button">Continue to checkout</Link> : <button className="primary-button" type="button" disabled>Continue to checkout</button>}
            </>
          ) : (
            <>
              <p className="summary-note">Add a piece to your cart before checkout. Shipping and totals will update once there is something to send.</p>
              <div><span>Delivery in Malta</span><strong>Not calculated</strong></div>
              <div className="summary-total"><span>Total</span><strong>{formatMoney(0, currency, exchangeRates)}</strong></div>
              <Link to="/shop" className="primary-button">Shop the collection</Link>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
