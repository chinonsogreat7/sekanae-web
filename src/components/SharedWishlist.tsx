import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import type { Product } from "../data/catalog";
import { useCatalog } from "../context/CatalogContext";
import { resolveWishlist, wishlistLink } from "../utils/wishlist-link";
import { ProductCard } from "./ProductCard";
import { PageMeta } from "./PageMeta";

export function ShareWishlist({ products }: { products: Product[] }) {
  const [message, say] = useState("");
  const [manual, setManual] = useState(false);
  const pieces = products.filter((product) => product.status !== "draft");
  if (!pieces.length) return null;
  const url = wishlistLink(window.location.origin, pieces);
  async function share() {
    say("");
    setManual(false);
    try {
      if (navigator.share) {
        await navigator.share({ title: "My SEKANAE wishlist", url });
      } else {
        await navigator.clipboard.writeText(url);
        say("Wishlist link copied.");
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setManual(true);
    }
  }
  return (
    <section className="share-wishlist">
      <p>
        Anyone with the link can see{" "}
        {pieces.length === 1 ? "this piece" : "these " + pieces.length + " pieces"}. Later edits stay private.
      </p>
      <button type="button" className="secondary-button" onClick={share}>
        Share wishlist
      </button>
      <span role="status">{message}</span>
      {manual && (
        <label>
          Copy your wishlist link
          <input readOnly value={url} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </section>
  );
}

export function SharedWishlist() {
  const { products, loading, error, retry } = useCatalog();
  const { hash } = useLocation();
  const { pieces, missing } = resolveWishlist(hash, products);
  return (
    <div className="page section-pad">
      <PageMeta title="Shared wishlist" path="/wishlist" noIndex />
      <p className="microcopy">Selected for you</p>
      <h1>Shared wishlist</h1>
      {error ? (
        <p role="alert">
          These pieces couldn’t load.{" "}
          <button className="text-link" onClick={retry}>
            Try again
          </button>
        </p>
      ) : loading ? (
        <p role="status">Finding the pieces…</p>
      ) : (
        <>
          {missing > 0 && (
            <p>
              {missing} {missing === 1 ? "piece is" : "pieces are"} no longer available.
            </p>
          )}
          {pieces.length ? (
            <div className="product-grid">
              {pieces.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          ) : (
            <p>There are no pieces to show.</p>
          )}
        </>
      )}
      <Link className="text-link" to="/shop">
        Explore the shop
      </Link>
    </div>
  );
}
