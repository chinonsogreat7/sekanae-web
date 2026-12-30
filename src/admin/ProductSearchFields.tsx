import { productPath, searchLimits, slugify } from "../../packages/catalog/src/product-search";
import type { Product } from "../data/catalog";
import { metadata, productMetadata } from "../utils/metadata";
import type { ProductDraft } from "./product-draft";

type Props = {
  draft: ProductDraft;
  product: Product;
  saved?: Product;
  urlError: string;
  onChange: (patch: Partial<Pick<ProductDraft, "slug" | "seoTitle" | "metaDescription">>) => void;
};

export function ProductSearchFields({ draft, product, saved, urlError, onChange }: Props) {
  const suggestion = slugify(draft.name);
  const preview = productMetadata(product);
  const changed = saved && saved.slug !== product.slug;
  const fallbackTitle = product.name ? metadata(productPath(product.slug), product.name).title : "Product name | SEKANAE";

  return (
    <section className="admin-form-section product-search-fields" aria-labelledby="product-search-heading">
      <div>
        <h3 id="product-search-heading">Search &amp; sharing</h3>
        <p>Customise the search result and social preview. Leave either text field empty to use the product name or description.</p>
      </div>
      <div className="admin-form-stack">
        <div className="search-preview" aria-label="Search preview" role="group">
          <small>{urlError || !product.slug ? "Product URL preview" : preview.url}</small>
          <strong>{product.name || draft.seoTitle.trim() ? preview.title : fallbackTitle}</strong>
          <p>{preview.description || "Your product description will appear here."}</p>
        </div>
        <label>
          SEO title
          <input value={draft.seoTitle} maxLength={searchLimits.title} placeholder={fallbackTitle}
            aria-describedby="seo-title-help" onChange={event => onChange({ seoTitle: event.target.value })} />
        </label>
        <small id="seo-title-help">{draft.seoTitle.trim().length} / {searchLimits.title} · Include the brand if you want it in a custom title.</small>
        <label>
          Meta description
          <textarea value={draft.metaDescription} maxLength={searchLimits.description}
            placeholder={product.description || "Summarise what makes this piece distinctive."}
            aria-describedby="seo-description-help" onChange={event => onChange({ metaDescription: event.target.value })} />
        </label>
        <small id="seo-description-help">{draft.metaDescription.trim().length} / {searchLimits.description} · Search engines may shorten or rewrite this text.</small>
        <div className="product-url-field">
          <label htmlFor="product-url">Product URL</label>
          <div>
            <span>/product/</span>
            <input id="product-url" value={draft.slug} maxLength={searchLimits.slug}
              placeholder={saved ? "" : suggestion || "product-name"} autoCapitalize="none" autoCorrect="off" spellCheck={false}
              aria-invalid={Boolean(urlError)} aria-describedby="product-url-help"
              onChange={event => onChange({ slug: event.target.value })} />
            <button type="button" className="admin-secondary-action" disabled={!suggestion || suggestion === draft.slug}
              onClick={() => onChange({ slug: suggestion })}>Use product name</button>
          </div>
          <small id="product-url-help" className={urlError ? "admin-inline-error" : undefined} aria-live="polite">
            {urlError || (changed
              ? "Changing " + productPath(saved.slug) + ". Previously published links will lead to the new URL when the product is live."
              : "Use lowercase letters, numbers and hyphens. Changing a product name keeps its saved URL.")}
          </small>
          {saved && draft.slug !== saved.slug && <button type="button" className="admin-secondary-action" onClick={() => onChange({ slug: saved.slug })}>Restore saved URL</button>}
        </div>
        {saved?.previousSlugs?.length ? <details>
          <summary>Previous public URLs ({saved.previousSlugs.length})</summary>
          <ul>{saved.previousSlugs.map(slug => <li key={slug}>{productPath(slug)}</li>)}</ul>
        </details> : null}
      </div>
    </section>
  );
}
