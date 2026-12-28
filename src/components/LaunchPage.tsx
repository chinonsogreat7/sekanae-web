import { useState } from "react";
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
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");
  return (
    <div className="notice-signup">
      {status === "done" ? (
        <p role="status">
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
            <input name="email" type="email" required autoComplete="email" maxLength={254} />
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
          <small>
            One email only. <Link to="/privacy">Privacy</Link>
          </small>
          {status === "error" && <p role="alert">We couldn’t save your request. Please try again.</p>}
        </form>
      )}
    </div>
  );
}
export function LaunchPage({ path }: { path: string }) {
  const { loading, error, retry, planned } = useCatalog();
  const { collections } = useCollections();
  const [params] = useSearchParams();
  const selected = collections.find((c) => c.title === params.get("collection"));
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
          ) : loading ? (
            <h1 role="status">Opening the collection…</h1>
          ) : (
            <>
              <h1>{selected?.title ?? (planned ? "Coming soon" : "A new edit is on its way")}</h1>
              <p>Discover the next collection of SEKANAE accessories as soon as it arrives.</p>
              <NotifyForm key={selected?.id ?? "launch"} collection={selected?.title} />
            </>
          )}
          <Link className="text-link" to="/client-care">
            Contact Client Care
          </Link>
        </div>
        <ProductImage
          alt=""
          images={[selected?.image ?? "", ...photos, journalPosts[0].image]}
          fetchPriority="high"
          sizes="(max-width:760px) 100vw, 52vw"
        />
      </section>
      {!loading && !error && path === "/collections" && (
        <section className="section-pad">
          <h2>Preview the collections</h2>
          <div className="collection-grid large">
            {collections.map((c) => (
              <article className="collection-card" key={c.id}>
                <ProductImage images={[c.image]} alt="" loading="lazy" />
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
