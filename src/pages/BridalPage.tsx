import { Link } from "react-router-dom";
import { PageMeta } from "../components/PageMeta";
import { ProductCard } from "../components/ProductCard";
import { useCatalog } from "../context/CatalogContext";
import { getProductTags } from "../utils/product-display";

export function BridalPage() {
  const { products } = useCatalog();
  const bridalProducts = products.filter((product) => getProductTags(product).some((tag) => tag.toLowerCase() === "bridal preview"));

  return (
    <div className="page">
      <PageMeta path="/bridal" />
      <section className="bridal-page-hero">
        <div>
          <h1>The Bridal Atelier is coming soon</h1>
          <p>
            A first look at wedding jewellery and keepsake gifts for brides and their loved ones.
          </p>
          <Link to="/client-care?topic=bridal" className="primary-button">Request private preview</Link>
        </div>
      </section>
      {bridalProducts.length > 0 && <section className="section-pad">
        <h2>Preview Pieces</h2>
        <div className="product-grid">
          {bridalProducts.map((product) => <ProductCard key={product.id} product={product} />)}
        </div>
      </section>}
    </div>
  );
}
