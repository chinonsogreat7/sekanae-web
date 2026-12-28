import { useState, useId } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { commerce } from "../api/commerce";
import { useCatalog } from "../context/CatalogContext";
import { useCollections } from "../hooks/useCollections";
import { journalPosts } from "../data/editorial";
import { PageMeta } from "./PageMeta";
import { ProductImage } from "./ProductImage";
import "./commerce.css";

export function NotifyForm({
  productId,
  color,
  collection,
}: {
  productId?: string;
  color?: string;
  collection?: string;
}) {
  const hint = useId();
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");
  return (
    <div className="notice-signup">
      {status === "done" ? (
        <p className="notice-success" role="status">
          Thank you. We’ll send you one email when{" "}
          {productId
            ? "this piece is back"
            : collection
              ? collection + " is available"
              : "the collection opens"}
          .
        </p>
      ) : (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (status === "sending") return;
            const email = new FormData(event.currentTarget).get("email");
            setStatus("sending");
            try {
              await commerce("availability", { email, productId, color, collection });
              setStatus("done");
            } catch {
              setStatus("error");
            }
          }}
        >
          <label>
            Email address
            <input
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              readOnly={status === "sending"}
              maxLength={254}
              aria-describedby={hint}
            />
          </label>
          <button className="primary-button" disabled={status === "sending"}>
            {status === "sending"
              ? "Saving…"
              : productId
                ? "Notify me when available"
                : collection
                  ? "Notify me about " + collection
                  : "Notify me when we launch"}
          </button>
          <small id={hint}>
            One alert for this request. No newsletter signup. <Link to="/privacy">Privacy</Link>
          </small>
          {status === "error" && <p role="alert">We couldn’t save your request. Please try again.</p>}
        </form>
      )}
    </div>
  );
}
export function LaunchPage({ path }: { path: string }) {
  const { loading, error, retry, planned } = useCatalog();
  const {
    collections,
    loading: fetchingCollections,
    error: collectionError,
    retry: retryCollections,
  } = useCollections();
  const [params] = useSearchParams();
  const requested = params.get("collection");
  const selected = collections.find((c) => c.title === requested);
  const preview = path === "/collections" && collections.length > 0 && !requested;
  const photos = collections
    .filter((c) => /everyday|jewel|new arrivals|handbags|earring|necklace/i.test(c.title))
    .map((c) => c.image);

  return (
    <div className="page">
      <PageMeta path={path} />
      <section className="launch-spread">
        <div>
          <p className="microcopy">SEKANAE · The collection</p>
          {error ? (
            <>
              <h1>The collection couldn’t load</h1>
              <button className="secondary-button" onClick={retry}>
                Try again
              </button>
            </>
          ) : loading || (requested && fetchingCollections && !selected) ? (
            <h1 role="status">Opening the collection…</h1>
          ) : requested && !selected ? (
            <>
              <h1>Collection unavailable</h1>
              {collectionError && (
                <button className="secondary-button" onClick={retryCollections}>
                  Try again
                </button>
              )}
              <Link className="text-link" to="/collections">
                Explore collections
              </Link>
            </>
          ) : (
            <>
              <h1>{selected?.title ?? (preview ? "Collections" : planned ? "Coming soon" : "A new edit is on its way")}</h1>
              <p className="launch-intro">
                {selected
                  ? "Be the first to hear when these pieces are available."
                  : preview ? "Explore the collections ahead of launch or sign up for a first look when the shop opens."
                  : "Our next collection is taking shape. Leave your email for a first look when the shop opens."}
              </p>
              {preview && <div className="launch-links">
                <a className="text-link" href="#collection-preview">View collections</a>
              </div>}
              <NotifyForm key={selected?.id ?? "launch"} collection={selected?.title} />
            </>
          )}
          <div className="launch-links">
            {path !== "/collections" && collections.length > 0 && (
              <Link className="text-link" to="/collections">
                Preview collections
              </Link>
            )}
            <Link className="text-link" to="/client-care">
              Contact Client Care
            </Link>
          </div>
        </div>
        <ProductImage
          alt=""
          images={[selected?.image ?? "", ...photos, journalPosts[0].image]}
          fetchPriority="high"
          sizes="(max-width:760px) 100vw, 52vw"
        />
      </section>
      {path === "/collections" && collectionError && !requested && (
        <p role="alert" className="section-pad">
          We couldn’t load the preview.{" "}
          <button className="text-link" onClick={retryCollections}>
            Try again
          </button>
        </p>
      )}
      {!loading && !error && path === "/collections" && collections.length > 0 && (
        <section className="section-pad">
          <h2 id="collection-preview" tabIndex={-1}>Preview the collections</h2>
          <div className="collection-grid large">
            {collections.map((c) => (
              <article className="collection-card" key={c.id}>
                <ProductImage images={[c.image]} sizes="(max-width: 820px) 92vw, 45vw" alt="" loading="lazy" />
                <div>
                  <h3>{c.title}</h3>
                  <Link className="text-link" to={"/shop?collection=" + encodeURIComponent(c.title)}>
                    Notify me about {c.title}
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
