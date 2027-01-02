import { colorLabel } from "../../packages/catalog/src/color-label";
import { LaunchPage,NotifyForm } from "../components/LaunchPage";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { CustomSelect } from "../components/CustomSelect";
import { PageMeta } from "../components/PageMeta";
import { ProductCard } from "../components/ProductCard";
import { QuickView } from "../components/QuickView";
import { CatalogFeedback } from "../components/CatalogFeedback";
import {useCollections} from "../hooks/useCollections";
import { useCatalog } from "../context/CatalogContext";
import { useStore } from "../context/store-context";
import { formatMoney } from "../utils/money";
import { collectionProducts, isGift } from "../utils/storefront-collections";

type SortOption = "new" | "featured" | "price-asc" | "price-desc" | "name";

function uniqueSorted(values: string[]) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

export function ShopPage() {
  const [params, setParams] = useSearchParams();
  const { products, error, loading, retry } = useCatalog();
  const { currency, exchangeRates } = useStore();
  const {collections}=useCollections();
  const searchInput = useRef<HTMLInputElement>(null);
  const searchRequested = params.get("search") === "1";
  const location = useLocation();
  const [filtersOpen, setFiltersOpen] = useState(searchRequested);

  useEffect(() => {
    if (!searchRequested) return;
    if (!filtersOpen) setFiltersOpen(true);
    else searchInput.current?.focus();
  }, [searchRequested, filtersOpen, location.key,products.length]);

  function toggleFilters() {
    if (searchRequested) update("search", "", true);
    setFiltersOpen(open => !open);
  }

  function update(key: string, value: string, replace = false) {
    const next = new URLSearchParams(params);
    next.delete("search");
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace });
  }

  const filter = (key: string) => (value: string) => update(key, value === "All" ? "" : value);
  const legacyGiftLink = params.get("category") === "Gift Shop" && !products.some(item => item.category === "Gift Shop");
  const category = legacyGiftLink ? "All" : params.get("category") ?? "All";
  const color = colorLabel(params.get("color") ?? "All");
  const material = params.get("material") ?? "All";
  const occasion = params.get("occasion") ?? "All";
  const collection = params.get("collection");
  const gifts = legacyGiftLink || params.get("gifts") === "1";
  const setCategory = filter("category");
  const setColor = filter("color");
  const setMaterial = filter("material");
  const setOccasion = filter("occasion");
  const query = params.get("q") ?? "";
  const setQuery = (value: string) => update("q", value, true);
  const sort = (params.get("sort") ?? "featured") as SortOption;
  const setSort = (value: string) => update("sort", value === "featured" ? "" : value);
  const [quickView, setQuickView] = useState<{ id: string; color: string } | null>(null);
  const categoryOptions = useMemo(() => uniqueSorted(products.map((product) => product.category)), [products]);
  const colorOptions = useMemo(() => uniqueSorted(products.flatMap((product) => product.colors.map(colorLabel))), [products]);
  const materialOptions = useMemo(() => uniqueSorted(products.map((product) => product.material)), [products]);
  const occasionOptions = useMemo(() => uniqueSorted(products.flatMap((product) => product.occasion)), [products]);
  const highestPrice = useMemo(() => Math.max(800, ...products.map((product) => Math.ceil(product.price / 20) * 20)), [products]);
  const priceLimit = Number(params.get("maxPrice") ?? highestPrice);
  const maxPrice = Number.isFinite(priceLimit) ? Math.min(highestPrice, Math.max(0, priceLimit)) : highestPrice;
  const setMaxPrice = (value: number) => update("maxPrice", value >= highestPrice ? "" : String(value), true);
  const activeFilters = [
    collection ? { label: collection, clear: () => update("collection", "") } : null,
    gifts ? { label: "Gifting", clear: () => update(legacyGiftLink ? "category" : "gifts", "") } : null,
    category !== "All" ? { label: category, clear: () => setCategory("All") } : null,
    color !== "All" ? { label: color, clear: () => setColor("All") } : null,
    material !== "All" ? { label: material, clear: () => setMaterial("All") } : null,
    occasion !== "All" ? { label: occasion, clear: () => setOccasion("All") } : null,
    query.trim() ? { label: `Search: ${query.trim()}`, clear: () => setQuery("") } : null,
    maxPrice < highestPrice ? { label: `Up to ${formatMoney(maxPrice, currency, exchangeRates)}`, clear: () => setMaxPrice(highestPrice) } : null,
  ].filter((filter): filter is { label: string; clear: () => void } => Boolean(filter));

  const selectedCollection = useMemo(
    () => collectionProducts(products, collection, sort === "new"),
    [products, collection, sort],
  );
  const filteredProducts = useMemo(() => {
    const search = query.trim().toLowerCase();
    const results = selectedCollection.filter((product) => {
      if (gifts && !isGift(product)) return false;
      const categoryMatch = category === "All" || product.category === category;
      const colorMatch = color === "All" || product.colors.some((value) => colorLabel(value) === color);
      const materialMatch = material === "All" || product.material === material;
      const occasionMatch = occasion === "All" || product.occasion.includes(occasion);
      const searchMatch = !search || [
        product.name,
        product.category,
        product.collection,
        product.material,
        product.description,
        product.colors.join(" "),
        product.colors.map(colorLabel).join(" "),
        product.occasion.join(" "),
        product.tags?.join(" ") ?? "",
      ].some((value) => value.toLowerCase().includes(search));

      return categoryMatch && colorMatch && materialMatch && occasionMatch && searchMatch && product.price <= maxPrice;
    });

    return results.sort((left, right) => {
      if (sort === "price-asc") return left.price - right.price || left.name.localeCompare(right.name);
      if (sort === "price-desc") return right.price - left.price || left.name.localeCompare(right.name);
      if (sort === "name") return left.name.localeCompare(right.name);
      return 0;
    });
  }, [category, gifts, color, material, occasion, maxPrice, selectedCollection, query, sort]);

  function clearFilters() {
    setParams({});
  }

  if(!products.length) return <LaunchPage path="/shop" />;
  return (
    <div className="page">
      <PageMeta path="/shop" />
      <section className="page-hero shop-hero">
        <div>
          <h1>Shop SEKANAE</h1>
          <p>
            Explore necklaces, earrings and bracelets for yourself or someone special.
          </p>
        </div>
      </section>

      <section className="shop-layout section-pad">
        <button className="secondary-button filter-toggle" type="button" aria-expanded={filtersOpen} aria-controls="shop-filters" onClick={toggleFilters}><SlidersHorizontal size={18} />{filtersOpen ? "Hide filters" : "Filter & sort"}{activeFilters.length ? ` (${activeFilters.length})` : ""}</button>
        <aside id="shop-filters" className={`filter-panel ${filtersOpen ? "filters-open" : ""}`} aria-label="Product filters">
          <h2><SlidersHorizontal size={18} /> Filters</h2>
          <label className="filter-search">
            Search
            <span>
              <Search size={16} />
              <input
                type="search"
                ref={searchInput}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search hoops, necklaces, bracelets…"
              />
            </span>
          </label>
          <CustomSelect label="Category" value={category} onChange={setCategory} options={["All", ...categoryOptions]} />
          <CustomSelect label="Color" value={color} onChange={setColor} options={["All", ...colorOptions]} />
          <CustomSelect label="Material" value={material} onChange={setMaterial} options={["All", ...materialOptions]} />
          <CustomSelect label="Occasion" value={occasion} onChange={setOccasion} options={["All", ...occasionOptions]} />
          <CustomSelect
            label="Sort"
            value={sort}
            onChange={(value) => setSort(value as SortOption)}
            options={[
              { label: "Featured", value: "featured" },
              { label: "New arrivals", value: "new" },
              { label: "Price: low to high", value: "price-asc" },
              { label: "Price: high to low", value: "price-desc" },
              { label: "Name", value: "name" },
            ]}
          />
          <label>
            Price up to {formatMoney(maxPrice, currency, exchangeRates)}
            <input
              type="range"
              min="0"
              max={highestPrice}
              step="20"
              aria-valuetext={formatMoney(maxPrice, currency, exchangeRates)}
              value={maxPrice}
              onChange={(event) => setMaxPrice(Number(event.target.value))}
            />
          </label>
          <button className="filter-reset" type="button" onClick={clearFilters} disabled={!activeFilters.length && sort === "featured"}>
            Reset filters
          </button>
        </aside>
        <div className="shop-results">
          {activeFilters.length > 0 && (
            <div className="active-filter-list" aria-label="Active filters">
              {activeFilters.map((filter) => (
                <button key={filter.label} aria-label={`Remove ${filter.label} filter`} type="button" onClick={filter.clear}>
                  {filter.label}
                  <X size={13} />
                </button>
              ))}
            </div>
          )}
          {products.length > 0 && <div className="shop-results-heading">
            <h2>{collection || (gifts ? "Gifting" : category === "All" ? "The collection" : category)}</h2>
            <p role="status" aria-live="polite">{filteredProducts.length} {filteredProducts.length === 1 ? "piece" : "pieces"}</p>
          </div>}
          <CatalogFeedback loading={loading} error={error} total={products.length} matches={filteredProducts.length} retry={retry} clearFilters={clearFilters} />
          {!error && !loading && collection && !selectedCollection.length && collections.some(c => c.title === collection) && (
            <NotifyForm key={collection} collection={collection} />
          )}
          {filteredProducts.length > 0 && (
            <div className="product-grid">
              {filteredProducts.map((product) => (
                <ProductCard key={product.id} product={product} onQuickView={setQuickView} />
              ))}
            </div>
          )}
        </div>
      </section>
      <QuickView color={quickView?.color} product={products.find((product) => product.id === quickView?.id) ?? null} onClose={() => setQuickView(null)} />
    </div>
  );
}
