import { colorLabel } from "../../packages/catalog/src/color-label";
import { useRef, useState, type ReactNode, type TouchEvent } from "react";
import { ArrowLeft, ArrowRight, Heart, Maximize2, PackageCheck, Ruler, ShieldCheck, X } from "lucide-react";
import { ProductImage } from "./ProductImage";
import type { Product } from "../data/catalog";
import { formatMoney } from "../utils/money";
import { colourStock, preferredColour, getSwatchClassName, getSwatchStyle } from "../utils/product-display";

function JewelleryGuide({ product }: { product: Product }) {
  if (
    !/jewel|necklace|earring|\brings?\b|bracelet|brooch|bangle|pendant/i.test(
      product.category + " " + product.name,
    )
  )
    return null;
  return (
    <details className="piece-guide">
      <summary>Jewellery sizing &amp; care</summary>
      <p>
        <strong>Rings</strong> · Measure the inside diameter of a comfortable ring in millimetres. Compare it
        with the listed diameter.
      </p>
      <p>
        <strong>Necklaces &amp; bracelets</strong> · Lay a favourite piece flat and measure from clasp to end.
        If a length is listed, try it with string before ordering.
      </p>
      <p>
        <strong>Earrings</strong> · Check the drop from the piercing and the width against a pair you already
        own.
      </p>
      <p>
        Store pieces separately in a dry place and wipe gently with a soft cloth. Follow the specific care
        instructions below.
      </p>
    </details>
  );
}

export function PreviewPiece({ product }: { product: Product }) {
  const [choice, choose] = useState("");
  const color = preferredColour(product, choice);
  return (
    <Piece
      key={product.id}
      product={product}
      selectedColor={color}
      onColor={choose}
      price={formatMoney(product.price, "EUR")}
    >
      <div className="product-cta-row">
        <button className="primary-button" type="button" disabled>
          {colourStock(product, color) > 0 ? "Add to cart" : "Sold out"}
        </button>
        <button className="secondary-button" type="button" disabled>
          <Heart size={16} />
          Wishlist
        </button>
      </div>
    </Piece>
  );
}

export function Piece({
  product,
  selectedColor,
  onColor,
  price,
  status,
  children,
}: {
  product: Product;
  selectedColor: string;
  onColor: (value: string) => void;
  price: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  const productImages = product.images;
  const [index, select] = useState(0);
  const selectedImageIndex = index < productImages.length ? index : 0;
  const selectedImage = productImages[selectedImageIndex];
  const photoAlt = product.imageAlt?.[selectedImage]?.trim();
  const [zoom, setZoom] = useState(false);
  const lightbox = useRef<HTMLDialogElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  function setSelectedImageIndex(next: number) {
    setZoom(false);
    select(next);
  }
  function move(delta: number) {
    if (productImages.length)
      setSelectedImageIndex((selectedImageIndex + delta + productImages.length) % productImages.length);
  }
  const swipe = {
    onTouchStart(e: TouchEvent) {
      const t = e.touches[0];
      touch.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
    },
    onTouchCancel() {
      touch.current = null;
    },
    onTouchEnd(e: TouchEvent) {
      const start = touch.current;
      touch.current = null;
      if (!start || e.touches.length) return;
      const t = e.changedTouches[0],
        dx = t.clientX - start.x;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(t.clientY - start.y) * 1.5) move(dx < 0 ? 1 : -1);
    },
  };
  return (
    <section className="product-detail">
      <div className="product-gallery" {...swipe} aria-label={`${product.name} image gallery`}>
        <button
          className="main-product-image-button"
          type="button"
          title="View larger"
          disabled={!productImages.length}
          onClick={() => lightbox.current?.showModal()}
          aria-label={`Open ${product.name} image gallery` + (photoAlt ? " — " + photoAlt : "")}
        >
          <ProductImage
            sizes="(max-width: 1180px) 92vw, 54vw"
            fetchPriority="high"
            className="main-product-image"
            images={selectedImage ? [selectedImage] : []}
            alt={photoAlt || product.name}
          />
          <span className="gallery-zoom-icon" aria-hidden="true">
            <Maximize2 size={18} />
          </span>
        </button>
        <div className="product-thumbnails" aria-label="Select product image">
          {productImages.map((image, index) => (
            <button
              key={`${image}-${index}`}
              type="button"
              aria-label={`Show ${product.name} image ${index + 1}` + (product.imageAlt?.[image] ? " — " + product.imageAlt[image] : "")}
              aria-pressed={selectedImageIndex === index}
              onClick={() => setSelectedImageIndex(index)}
            >
              <ProductImage loading="lazy" fetchPriority="low" sizes="100px" images={[image]} alt="" />
            </button>
          ))}
        </div>
      </div>
      <dialog
        className="piece-viewer"
        aria-label={product.name + " image gallery"}
        ref={lightbox}
        onClose={() => setZoom(false)}
        onKeyDown={(event) => {
          if (zoom) return;
          if (event.key === "ArrowRight") move(1);
          if (event.key === "ArrowLeft") move(-1);
        }}
      >
        <div className="gallery-lightbox">
          <button
            className="gallery-close"
            type="button"
            onClick={() => lightbox.current?.close()}
            aria-label="Close gallery"
          >
            <X />
          </button>
          {productImages.length > 1 && (
            <>
              <button
                type="button"
                className="gallery-nav gallery-nav-prev"
                aria-label="Previous image"
                onClick={() => move(-1)}
              >
                <ArrowLeft />
              </button>
              <button
                type="button"
                className="gallery-nav gallery-nav-next"
                aria-label="Next image"
                onClick={() => move(1)}
              >
                <ArrowRight />
              </button>
            </>
          )}
          <div
            className="zoom-scroll"
            key={selectedImageIndex}
            {...(zoom ? {} : swipe)}
            tabIndex={zoom ? 0 : -1}
          >
            <button
              className="zoom-surface"
              type="button"
              aria-label={(zoom ? "Zoom out" : "Zoom in") + (photoAlt ? " — " + photoAlt : "")}
              aria-pressed={zoom}
              onClick={() => setZoom(!zoom)}
            >
              <ProductImage
                images={selectedImage ? [selectedImage] : []}
                alt={photoAlt || product.name + " large view"}
              />
            </button>
          </div>
          <p aria-live="polite">
            {selectedImageIndex + 1} / {productImages.length} · {zoom ? "Scroll to explore" : "Tap to zoom"}
          </p>
        </div>
      </dialog>
      <div className="product-info-panel">
        <p className="microcopy">{product.collection}</p>
        <h1>{product.name || "Untitled product"}</h1>
        {status}
        <p className="product-price">{price}</p>
        <p>{product.description}</p>
        <div className="color-row">
          {product.colors.map((colorName) => (
            <button
              key={colorName}
              type="button"
              aria-pressed={selectedColor === colorName}
              onClick={() => onColor(colorName)}
            >
              <span className={getSwatchClassName(colorName)} style={getSwatchStyle(colorName)} />
              {colorLabel(colorName)}
            </button>
          ))}
        </div>
        {children}
        <JewelleryGuide product={product} />
        <div className="service-notes">
          <span>
            <ShieldCheck size={18} /> Secure checkout
          </span>
          <span>
            <PackageCheck size={18} /> Delivery in Malta
          </span>
          {product.details.dimensions.trim() && (
            <span>
              <Ruler size={18} /> Dimensions included
            </span>
          )}
        </div>

        <div className="accordion-stack">
          <details open>
            <summary>Materials</summary>
            <p>{product.details.materials}</p>
          </details>
          {product.details.dimensions.trim() && (
            <details>
              <summary>Dimensions</summary>
              <p>{product.details.dimensions}</p>
            </details>
          )}
          <details>
            <summary>Care</summary>
            <p>{product.details.care}</p>
          </details>
          <details>
            <summary>Shipping</summary>
            <p>{product.details.shipping}</p>
          </details>
        </div>
      </div>
    </section>
  );
}
