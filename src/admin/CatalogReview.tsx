import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { draftUpdates, type DraftUpdate } from "../../packages/admin/src/draft-specs";
import { isOnHold, publicationGaps } from "../../packages/admin/src/readiness";
import type { Product } from "../data/catalog";
import { downloadReport } from "./stock-report";
import { draftChecklist, legacyMatches, matchesReview, reviewFilters, type ProductFilter } from "./catalog-review";

type Props = {
  products: Product[];
  base: string;
  filter: ProductFilter;
  onFilter: (value: ProductFilter) => void;
  save: (updates: DraftUpdate[]) => Promise<void>;
  refresh: () => Promise<boolean>;
};
type Fields = { version: string; sku: string; material?: string; materialDetails?: string; dimensions?: string; colors?: string };

export function CatalogReview({ products, base, filter, onFilter, save, refresh }: Props) {
  const [values, setValues] = useState<Map<string, Fields>>(new Map());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<DraftUpdate[]>();
  const counts = useMemo(() => Object.entries(reviewFilters).map(([key, label]) => ({
    key: key as ProductFilter, label,
    count: products.filter(p => matchesReview(p, key as ProductFilter)).length,
  })), [products]);
  const legacy = useMemo(() => legacyMatches(products), [products]);
  const drafts = products.filter(p => p.status === "draft");
  const editable = drafts.filter(p => p.sku && p.stockVersion &&
    (!p.material.trim() || !p.details.materials.trim() || !p.details.dimensions.trim() || !p.colors.length));
  const show = editable.filter(p => (p.sku + " " + p.name).toLowerCase().includes(search.toLowerCase().trim()));
  function update(product: Product, field: "material" | "materialDetails" | "dimensions" | "colors", text: string) {
    const next = new Map(values);
    const data: Fields = { ...(next.get(product.id) ?? { sku: product.sku!, version: product.stockVersion! }), [field]: text };
    if (data.material || data.materialDetails || data.dimensions || data.colors) next.set(product.id, data);
    else next.delete(product.id);
    setValues(next);
    setMessage("");
  }
  function review() {
    const result = draftUpdates.safeParse(Array.from(values, ([id, fields]) => ({
      ...fields, id, material: fields.material || undefined, materialDetails: fields.materialDetails || undefined,
      dimensions: fields.dimensions || undefined,
      colors: fields.colors ? fields.colors.split("|") : undefined,
    })));
    if (!result.success) {
      setMessage("Check for blanks, repeated colours or values over 240 characters. Review up to 50 SKUs at once.");
      return;
    }
    setMessage("");
    setPreview(result.data);
  }
  async function apply() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      await save(preview);
      setValues(new Map());
      setPreview(undefined);
      setSearch("");
      const refreshed = await refresh().catch(() => false);
      setMessage(refreshed ? "Saved details for " + preview.length + (preview.length === 1 ? " draft." : " drafts.") + " Publication and stock are unchanged."
        : "Drafts saved. Reload Studio for the latest checklists.");
    } catch {
      setMessage("Could not confirm the batch. Refresh Studio and check each SKU before retrying.");
    } finally { setBusy(false); }
  }

  return <section aria-label="Draft readiness" className="catalog-review">
    <h3>Draft readiness</h3>
    <p>{drafts.length} drafts. The material name and description count as one detail. Choosing a count clears the other filters and selection.</p>
    <div className="review-counts">
      {counts.map(({key,label,count}) =>
        <button type="button" key={key} aria-pressed={filter === key} onClick={() => onFilter(filter === key ? "" : key)}>
          <strong>{count}</strong>{label}
        </button>)}
    </div>
    <button disabled={!drafts.length} type="button" onClick={() => downloadReport("drafts", draftChecklist(products))}>
      Export all draft checklists
    </button>
    {!!legacy.length && <details className="studio-csv">
      <summary>Review {legacy.length} drafts without SKUs</summary>
      <p>Compare names, URLs and shared photos with coded pieces. Confirm the physical stock before assigning a code or archiving anything.</p>
      <ul>{legacy.map(({draft, matches}) => <li key={draft.id}>
        <Link to={base + "/products/" + encodeURIComponent(draft.id)}>{draft.name}</Link>
        {matches.length ? " · Possible match " : " · No direct match"}
        {matches.map(p => <Link key={p.id} to={base + "/products/" + encodeURIComponent(p.id)}> {p.sku} ({p.name}) </Link>)}
      </li>)}</ul>
    </details>}
    <details className="studio-csv">
      <summary>Fill missing details by SKU{values.size ? " · " + values.size + " edited" : ""}</summary>
      <p>Enter confirmed details only. A material fills both fields when both are empty. Leave unknowns blank. Separate colours with | and include measurement units.
        Edits stay here until you save or leave Products. No pieces will be published.</p>
      {preview ? <>
        <h4>Review {preview.length} {preview.length === 1 ? "draft" : "drafts"}</h4>
        <ul>{preview.map(item => <li key={item.id}><strong>{item.sku}</strong>
          {item.material && " · Material " + item.material}
          {item.materialDetails && " · Material details " + item.materialDetails}
          {item.dimensions && " · Dimensions " + item.dimensions}
          {item.colors && " · Colours " + item.colors.join(", ")}</li>)}</ul>
        <button type="button" disabled={busy} onClick={() => setPreview(undefined)}>Back to edits</button>{" "}
        <button type="button" disabled={busy} onClick={() => void apply()}>{busy ? "Saving…" : "Save draft details"}</button>
      </> : <>
        <label>Find a draft by name or SKU<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <div className="review-fields">
          {!show.length && <p>No matching drafts with empty fields.</p>}
          {show.map(p => {
            const gaps = publicationGaps(p);
            const fields = values.get(p.id);
            return <fieldset key={p.id}>
              <legend>{p.sku} · {p.name}{isOnHold(p) && " · On hold"}</legend>
              {gaps.includes("Material") && <label>Material<input maxLength={240} value={fields?.material ?? ""}
                onChange={event => update(p,"material",event.target.value)} /></label>}
              {!gaps.includes("Material") && gaps.includes("Material details") &&
                <label>Material details ({p.material})<input maxLength={240} value={fields?.materialDetails ?? ""}
                  onChange={event => update(p,"materialDetails",event.target.value)} /></label>}
              {!p.details.dimensions.trim() && <label>Dimensions (optional)<input maxLength={240} value={fields?.dimensions ?? ""}
                onChange={event => update(p,"dimensions",event.target.value)} /></label>}
              {gaps.includes("Colour") && <label>Colours<input maxLength={240} value={fields?.colors ?? ""}
                onChange={event => update(p,"colors",event.target.value)} /></label>}
            </fieldset>;
          })}
        </div>
        <button type="button" onClick={review} disabled={!values.size}>Review changes ({values.size})</button>
      </>}
      <p role="status">{message}</p>
    </details>
  </section>;
}
