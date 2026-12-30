import { productPath } from "../../packages/catalog/src/product-search";
import {commerce} from "../api/commerce";
import {ShoppingTools} from "../components/ShoppingTools";
import { Piece } from "../components/Piece";
import { ChevronRight, Heart } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ApiError, getProduct, invalidateCatalog } from "../api/client";
import { PageMeta } from "../components/PageMeta";
import { ProductCard } from "../components/ProductCard";
import { useStore } from "../context/store-context";
import { useCatalog } from "../context/CatalogContext";
import { type Product } from "../data/catalog";
import { formatMoney } from "../utils/money";
import { recommendPieces } from "../utils/pairings";

const recentlyViewedStorageKey = "sekanae_recently_viewed_products";

function readRecentlyViewedProductIds() {
  try {
    const ids:unknown=JSON.parse(window.localStorage.getItem(recentlyViewedStorageKey) ?? "[]");
    return Array.isArray(ids)?ids.filter(id=>typeof id==="string").slice(0,8):[];
  } catch {
    return [];
  }
}

export function ProductPage() {
  const { slug } = useParams();
  const { pathname, search, hash } = useLocation();
  const { currency, exchangeRates, addToCart, toggleWishlist, isWishlisted, wishlist } = useStore();
  const { products, error: catalogError, loading: catalogLoading } = useCatalog();
  const [apiProduct, setApiProduct] = useState<Product | null>(null);
  const [isLoadingProduct, setIsLoadingProduct] = useState(Boolean(slug));
  const [productError, setProductError] = useState<string | null>(null);
  const [resolvedSlug, setResolvedSlug] = useState<string | undefined>();
  const [notFound, setNotFound] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const isCurrentProduct = resolvedSlug === slug;
  // An open shop tab can still list this same item under its old URL.
  // Check membership by stable ID once the current detail request resolves.
  const detail = isCurrentProduct && apiProduct?.slug === slug ? apiProduct : null;
  const fallbackProduct = products.find(item => detail ? item.id === detail.id : item.slug === slug);
  const absentFromCatalog = !catalogLoading && !catalogError && !fallbackProduct;
  const unavailable = isCurrentProduct && (notFound || absentFromCatalog);
  const product = unavailable || !fallbackProduct ? undefined : detail ?? fallbackProduct;
  const [params, setParams] = useSearchParams();
  const variant = params.get("color") ?? "";
  const selectedColor = product?.colors.includes(variant) ? variant : product?.colors[0] ?? "Default";
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(() => readRecentlyViewedProductIds());
  const viewed=product?.id;
  useEffect(()=>{
    if(!viewed)return;
    const timer=window.setTimeout(()=>void commerce("views",{product:viewed}).catch(()=>{}),1000);
    return ()=>window.clearTimeout(timer);
  },[viewed]);
  const pairings = useMemo(() => {
    if (!product) return [];
    return recommendPieces(product, products, [...wishlist, ...recentlyViewedIds]);
  }, [product, products, wishlist, recentlyViewedIds]);
  const recentlyViewedProducts = useMemo(() => {
    if (!product) return [];
    return recentlyViewedIds
      .map((productId) => products.find((item) => item.id === productId))
      .filter((item): item is Product => item !== undefined && item.id !== product.id)
      .slice(0, 4);
  }, [product, products, recentlyViewedIds]);

  useEffect(() => {
    if (!slug) return;

    let isCurrent = true;
    setIsLoadingProduct(true);
    setProductError(null);

    getProduct(slug)
      .then((nextProduct) => {
        if (!isCurrent) return;
        // The canonical navigation below should also refresh links in the shop and cart.
        if (nextProduct.slug !== slug) invalidateCatalog();
        setApiProduct(nextProduct);
        setNotFound(false);
        setResolvedSlug(slug);
        setProductError(null);
      })
      .catch((error) => {
        if (!isCurrent) return;
        setApiProduct(null);
        setResolvedSlug(slug);
        setNotFound(error instanceof ApiError && error.status === 404);
        setProductError(error instanceof ApiError && error.status === 404 ? null : "We couldn’t refresh this piece. Please try again to check the latest details.");
      })
      .finally(() => {
        if (isCurrent) {
          setIsLoadingProduct(false);
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [slug, attempt, fallbackProduct]);

  useEffect(() => {
    if (!product) return;

    setRecentlyViewedIds((currentIds) => {
      const nextIds = [product.id, ...currentIds.filter((productId) => productId !== product.id)].slice(0, 8);
      try{window.localStorage.setItem(recentlyViewedStorageKey, JSON.stringify(nextIds));}catch{ /* Storage is optional. */ }
      return nextIds;
    });
  }, [product]);

  // A previous public URL resolves to the current product. Keep variant links
  // and anchors intact and replace history so Back cannot loop on the alias.
  if (isCurrentProduct && apiProduct && pathname !== productPath(apiProduct.slug)) {
    return <Navigate replace to={{ pathname: productPath(apiProduct.slug), search, hash }} />;
  }

  if (!product) {
    return (
      <div className="page section-pad">
        <PageMeta noIndex={unavailable} title={unavailable ? "Product not found" : "Product details"} path={productPath(slug ?? "")} description="Explore the SEKANAE collection." />
        <div className="empty-state">
          <h1>{unavailable ? "Product not found" : isLoadingProduct || !isCurrentProduct ? "Loading this piece…" : "This piece couldn’t be loaded"}</h1>
          <p role="status">{unavailable ? "This piece is no longer available." : isLoadingProduct || !isCurrentProduct ? "Just a moment." : "Please try again in a moment."}</p>
          {!isLoadingProduct && !unavailable && <button type="button" className="secondary-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}
          <Link to="/shop" className="primary-button">Return to shop</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <PageMeta
        path={productPath(product.slug)}
        product={product}
      />
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/shop">Shop</Link>
        <ChevronRight size={14} />
        <span>{product.name}</span>
      </nav>

      <Piece key={product.id} product={product} selectedColor={selectedColor}
        onColor={color => setParams({ color }, {replace:true})}
        price={formatMoney(product.price, currency, exchangeRates)}
        status={<>
          {(productError || catalogError) && <div className="api-status" role="status">{productError ?? catalogError} <button type="button" className="text-link" onClick={() => setAttempt((value) => value + 1)}>Try again</button></div>}
          {isLoadingProduct && <p className="api-status">Refreshing product details.</p>}
        </>}>
          <div className="product-cta-row">
            <button className="primary-button" type="button" disabled={(product.variantStock?.[selectedColor]??product.stock)<1 || isLoadingProduct || !isCurrentProduct} onClick={() => addToCart(product.id, selectedColor)}>
              {(product.variantStock?.[selectedColor]??product.stock)<1 ? "Sold out" : "Add to cart"}
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={() => toggleWishlist(product.id)}
              aria-pressed={isWishlisted(product.id)}
            >
              <Heart size={16} fill={isWishlisted(product.id) ? "currentColor" : "none"} />
              Wishlist
            </button>
          </div>
          <ShoppingTools key={product.id} product={product} color={selectedColor} soldOut={(product.variantStock?.[selectedColor]??product.stock)<1}/>
      </Piece>

      {pairings.length>0&&<section className="section-pad">
        <h2>Complete the Look</h2>
        <div className="product-grid">
          {pairings.map((item) => <ProductCard key={item.id} product={item} />)}
        </div>
      </section>}

      {recentlyViewedProducts.length > 0 && (
        <section className="section-pad recently-viewed-section">
          <h2>Recently Viewed</h2>
          <button className="text-link" type="button" onClick={()=>{setRecentlyViewedIds([]);try{localStorage.removeItem(recentlyViewedStorageKey)}catch{/* Optional */}}}>Clear history</button>
          <div className="product-grid">
            {recentlyViewedProducts.map((item) => <ProductCard key={item.id} product={item} />)}
          </div>
        </section>
      )}

    </div>
  );
}
