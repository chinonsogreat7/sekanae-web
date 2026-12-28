import { publicationGaps } from "../../packages/admin/src/readiness";
import { productSkuSchema } from "../../packages/admin/src/workflows";
import type { Product } from "../data/catalog";

export function ProductReadiness({ product }: { product: Product }) {
  const gaps = publicationGaps(product);
  if (!productSkuSchema.safeParse(product.sku ?? "").success) gaps.unshift("Correct or clear the SKU");
  return (
    <section className="product-readiness" aria-label="Publication checklist">
      <strong>
        {gaps.length ? "Before publishing · " + gaps.length + " remaining" : "Ready to publish"}
      </strong>
      {gaps.length > 0 && (
        <ul>
          {gaps.map((gap) => (
            <li key={gap}>{gap}</li>
          ))}
        </ul>
      )}
      {!product.stock && <small>Zero stock will show as sold out.</small>}
    </section>
  );
}
