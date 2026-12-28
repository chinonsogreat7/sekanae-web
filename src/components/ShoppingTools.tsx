import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { useStore } from "../context/store-context";
import { useCatalog } from "../context/CatalogContext";
import { destinations } from "../../packages/catalog/src/destinations";
import { commerce } from "../api/commerce";
import { formatMoney } from "../utils/money";
import type { Product } from "../data/catalog";
import { NotifyForm } from "./LaunchPage";
type Review = { stars: number; body: string; total: string; average: string };
type Rate = { country: string; amount: string; min: number; max: number };
export function ShoppingTools({
  product,
  color,
  soldOut,
}: {
  product: Product;
  color: string;
  soldOut: boolean;
}) {
  const { products } = useCatalog();
  const { customerAccount, openAccountPrompt, currency, exchangeRates } = useStore();
  const [reviews, setReviews] = useState<Review[]>([]),
    [rates, setRates] = useState<Rate[]>([]);
  const [country, choose] = useState(""),
    [other, compare] = useState(""),
    [status, say] = useState(""),
    [sharing, share] = useState("");
  const [loaded, setLoaded] = useState(false);
  const rate = rates.find((r) => r.country === country);
  const selected = products.find((p) => p.id === other);
  useEffect(() => {
    let current = true;
    commerce<Review[]>("reviews/" + encodeURIComponent(product.id))
      .then((rows) => {
        if (current) {
          setReviews(rows);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (current) say("Reviews are unavailable right now.");
      });
    commerce<Rate[]>("delivery")
      .then((rows) => {
        if (current) setRates(rows);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [product.id]);
  async function shareProduct() {
    const url = new URL("/product/" + encodeURIComponent(product.slug), window.location.origin);
    if (product.colors.includes(color)) url.searchParams.set("color", color);
    try {
      if (navigator.share) await navigator.share({ title: product.name, url: url.href });
      else {
        await navigator.clipboard.writeText(url.href);
        share("Link copied.");
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) share(url.href);
    }
  }
  return (
    <div className="shopping-tools">
      {soldOut && (
        <NotifyForm key={color} productId={product.id} color={product.colors.length ? color : undefined} />
      )}
      <button type="button" className="text-link" onClick={() => void shareProduct()}>
        Share this piece
      </button>
      <small role="status">{sharing}</small>
      <details>
        <summary>Delivery estimate</summary>
        <label>
          Destination
          <select value={country} onChange={(e) => choose(e.target.value)}>
            <option value="">Choose a country</option>
            {destinations.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        {country && (
          <p role="status">
            {rate ? (
              formatMoney(Number(rate.amount), currency, exchangeRates) +
              " · " +
              rate.min +
              "–" +
              rate.max +
              " business days"
            ) : (
              <>
                See the delivery fee at checkout. <Link to="/client-care">Ask about timing</Link>
              </>
            )}
          </p>
        )}
      </details>
      {products.length > 1 && (
        <details>
          <summary>Compare pieces</summary>
          <label>
            Compare with
            <select value={other} onChange={(e) => compare(e.target.value)}>
              <option value="">Select another piece</option>
              {products
                .filter((p) => p.id !== product.id)
                .map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
          {selected && (
            <div className="comparison">
              {[product, selected].map((p) => (
                <article key={p.id}>
                  <h3>
                    <Link to={"/product/" + p.slug}>{p.name}</Link>
                  </h3>
                  <p>{formatMoney(p.price, currency, exchangeRates)}</p>
                  <p>{p.material}</p>
                  <p>{p.details.dimensions}</p>
                  <p>{p.colors.join(", ")}</p>
                  <p>{p.stock ? "Available" : "Sold out"}</p>
                </article>
              ))}
            </div>
          )}
        </details>
      )}
      <details>
        <summary>
          Verified reviews{" "}
          {reviews.length > 0 &&
            "· " + Number(reviews[0].average).toFixed(1) + " / 5 (" + reviews[0].total + ")"}
        </summary>
        {loaded && !reviews.length && <p>No published reviews yet.</p>}
        {reviews.map((r, i) => (
          <blockquote key={i}>
            {r.stars} / 5 · {r.body}
          </blockquote>
        ))}
        {customerAccount ? (
          <form
            className="commerce-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              say("Submitting…");
              try {
                await commerce("customer/reviews", {
                  product: product.id,
                  stars: Number(f.get("stars")),
                  body: f.get("body"),
                });
                form.reset();
                say("Thank you. Your review is awaiting approval.");
              } catch {
                say("Unable to submit. You can review each fulfilled purchase once.");
              }
            }}
          >
            <label>
              Rating
              <select name="stars" required defaultValue="">
                <option value="">Select stars</option>
                {[5, 4, 3, 2, 1].map((i) => (
                  <option key={i} value={i}>
                    {i} / 5
                  </option>
                ))}
              </select>
            </label>
            <label>
              Public review
              <textarea name="body" required minLength={3} maxLength={1000} />
            </label>
            <button className="secondary-button">Submit for review</button>
          </form>
        ) : (
          <button
            className="text-link"
            onClick={() => openAccountPrompt("Sign in to review your purchase.", "sign-in")}
          >
            Sign in to review
          </button>
        )}
        <p role="status">{status}</p>
      </details>
    </div>
  );
}
