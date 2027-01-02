import { useEffect, useState } from "react";
import { defaultHero, featuredProduct } from "../../packages/catalog/src/hero";
import { LaunchPage } from "../components/LaunchPage";
import { ArrowRight, MoveRight } from "lucide-react";
import { Link } from "react-router-dom";
import { ProductCard } from "../components/ProductCard";
import { PageMeta } from "../components/PageMeta";
import { SectionHeading } from "../components/SectionHeading";
import { useCollections } from "../hooks/useCollections";
import { useCatalog } from "../context/CatalogContext";
import { journalPosts } from "../data/editorial";
import { CatalogFeedback } from "../components/CatalogFeedback";
import { ProductImage } from "../components/ProductImage";
import { arrivalsPreviewSize, arrivalsTitle, collectionProducts, homeCategories } from "../utils/storefront-collections";
import { HomeHero } from "../components/HomeHero";
import { productPath } from "../../packages/catalog/src/product-search";
import { useStore } from "../context/store-context";
import { formatMoney } from "../utils/money";
import { getHero } from "../api/client";

const arrivalsPath = `/shop?collection=${encodeURIComponent(arrivalsTitle)}`;

export function HomePage() {
  const [hero, setHero] = useState(defaultHero);
  useEffect(() => {
    let generation = 0;
    const refresh = () => {
      const request = ++generation;
      void getHero().then(value => { if (request === generation && value) setHero(value); }).catch(() => {
        // The existing product photo and links remain usable if the banner service is unavailable.
      });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { generation++; window.removeEventListener("focus", refresh); };
  }, []);
  const { collections } = useCollections();
  const { products, error, loading, retry } = useCatalog();
  const newArrivals = collectionProducts(products, arrivalsTitle).slice(0, arrivalsPreviewSize);
  const { currency, exchangeRates } = useStore();
  const categories = homeCategories(products);
  const single = products.length === 1 ? newArrivals[0] : undefined;

  if(!products.length) return <LaunchPage path="/" />;
  return (
    <div className="page boutique-home">
      <PageMeta path="/" />
      <HomeHero hero={hero} product={featuredProduct(products)} />

      {categories.length > 1 && <section className="section-pad" aria-label="Shop by category">
        <h2>Shop by category</h2>
        <div className="category-grid boutique-category-grid">
          {categories.map(({ title, product }) => (
            <Link to={`/shop?category=${encodeURIComponent(title)}`} className="category-tile" key={title}>
              <ProductImage images={product.images} alt="" loading="lazy" sizes="(max-width: 820px) 46vw, 19vw" />
              <span>{title}<MoveRight size={14} strokeWidth={1.4} aria-hidden="true" /></span>
            </Link>
          ))}
        </div>
      </section>}

      <section className="section-pad product-band">
        <SectionHeading
          title={arrivalsTitle}
        >
          {!single && <Link to={arrivalsPath} className="text-link">
            View all <ArrowRight size={16} />
          </Link>}
        </SectionHeading>
        <CatalogFeedback loading={loading} error={error} total={products.length} matches={newArrivals.length} retry={retry} />
        {single ? <article className="featured-arrival">
          <ProductImage images={single.images.length > 1 ? [...single.images.slice(1), single.images[0]] : single.images}
            imageAlt={single.imageAlt} alt={single.name} loading="lazy" sizes="(max-width: 650px) 100vw, 45vw" />
          <div>
            <Link className="text-link" to={"/shop?category=" + encodeURIComponent(single.category)}>{single.category}</Link>
            <h3>{single.name}</h3>
            <strong>{formatMoney(single.price, currency, exchangeRates)}{single.stock === 0 ? " · Sold out" : ""}</strong>
            <p>{single.description}</p>
            <Link className="primary-button" to={productPath(single.slug)}>{single.stock ? "View piece" : "Get restock alerts"}</Link>
          </div>
        </article> : <div className="product-grid home-arrivals-grid">
          {newArrivals.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>}
      </section>

      <section className="bridal-editorial-band">
        <ProductImage
          images={["https://images.unsplash.com/photo-1529634597503-139d3726fed5?auto=format&fit=crop&w=1200&q=85"]}
          sizes="(max-width: 820px) 100vw, 50vw"
          alt="Bridal atelier preview styling"
          decoding="async"
          loading="lazy"
        />
        <div>
          <h2>Bridal Atelier</h2>
          <p className="microcopy">Coming soon</p>
          <p>
            Elegant pieces for life's most meaningful moments.
          </p>
          <Link to="/bridal" className="secondary-button">
            Discover More
          </Link>
        </div>
      </section>

      <section className="section-pad journal-strip">
        <SectionHeading title="The Journal" copy="Stories on style, travel, and modern femininity." />
        <div className="journal-grid">
          {journalPosts.map((post) => (
            <article key={post.title}>
              <ProductImage images={[post.image]} sizes="(max-width: 820px) 92vw, 31vw" alt="" decoding="async" loading="lazy" />
              <p className="microcopy">{post.category}</p>
              <h3>{post.title}</h3>
              <p>{post.excerpt}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section-pad mini-collections">
        {collections.slice(0, 3).map((collection) => (
          <Link to={`/shop?collection=${encodeURIComponent(collection.title)}`} key={collection.id}>
            {collection.title}
          </Link>
        ))}
      </section>
    </div>
  );
}
