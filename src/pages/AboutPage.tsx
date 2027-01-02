import { ProductImage } from "../components/ProductImage";
import { PageMeta } from "../components/PageMeta";

export function AboutPage() {
  return (
    <div className="page">
      <PageMeta path="/about" />
      <section className="about-hero">
        <div>
          <h1>Jewellery you reach for again.</h1>
          <p>
            A pair of hoops by the mirror. A pendant you put on before you leave.
            At SEKANAE, we choose jewellery with a place in your daily routine.
          </p>
        </div>
        <ProductImage
          images={["https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?auto=format&fit=crop&w=1200&q=85"]}
          sizes="(max-width: 820px) 100vw, 50vw"
          alt="SEKANAE editorial portrait"
        />
      </section>
      <section className="story-grid section-pad">
        <article>
          <h2>Our eye for detail</h2>
          <p>
            We look at the curve of a hoop, the way a pendant hangs and how two
            chains sit together. Those details guide what we bring to the collection.
          </p>
        </article>
        <article>
          <h2>Worn your way</h2>
          <p>
            Wear a fine chain on its own, layer it with a favourite necklace or
            pair it with bold earrings. Start with the pieces you already love.
          </p>
        </article>
        <article>
          <h2>Gifts with meaning</h2>
          <p>
            A bracelet can mark a birthday, a new beginning or a moment shared
            between friends. Our Client Care team can help you choose a piece.
          </p>
        </article>
      </section>
    </div>
  );
}
