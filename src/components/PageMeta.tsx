import { useEffect } from "react";
import type { Product } from "../data/catalog";
import { defaultImage, defaultImageDimensions, metadata, productMetadata, productSchema, productSocialTags } from "../utils/metadata";

type PageMetaProps = {
  path: string;
  title?: string;
  description?: string;
  image?: string;
  product?: Product;
  noIndex?: boolean;
};

function upsertMeta(selector: string, attributes: Record<string, string>) {
  let element = document.head.querySelector<HTMLMetaElement>(selector);

  if (!element) {
    element = document.createElement("meta");
    document.head.appendChild(element);
  }

  Object.entries(attributes).forEach(([key, value]) => {
    element?.setAttribute(key, value);
  });
}

function upsertLink(rel: string, href: string) {
  let element = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);

  if (!element) {
    element = document.createElement("link");
    element.rel = rel;
    document.head.appendChild(element);
  }

  element.href = href;
}

export function PageMeta({ title, description: copy, path, image: photo, product, noIndex }: PageMetaProps) {
  useEffect(() => {
    const preview = product && productMetadata(product);
    const { title: fullTitle, description, url: canonicalUrl, image, imageAlt, robots } = preview ?? metadata(path, title, copy, photo, noIndex);
    upsertMeta('meta[name="robots"]', { name: "robots", content: noIndex ? "noindex,nofollow" : robots });
    upsertMeta('meta[property="og:type"]', { property: "og:type", content: product ? "product" : "website" });
    upsertMeta('meta[property="og:image:alt"]', { property: "og:image:alt", content: imageAlt });
    upsertMeta('meta[name="twitter:image:alt"]', { name: "twitter:image:alt", content: imageAlt });
    document.head.querySelectorAll('meta[property="og:image:width"], meta[property="og:image:height"], #product-schema, meta[property^="product:"]').forEach(node => node.remove());
    if (image === defaultImage) {
      for (const [property, content] of Object.entries(defaultImageDimensions)) {
        upsertMeta(`meta[property="${property}"]`, { property, content });
      }
    }
    if (product) {
      for (const [property, content] of Object.entries(productSocialTags(product))) {
        upsertMeta(`meta[property="${property}"]`, { property, content });
      }
      const script = document.createElement("script");
      script.id = "product-schema";
      script.type = "application/ld+json";
      script.textContent = productSchema(product);
      document.head.append(script);
    }
    document.title = fullTitle;
    upsertMeta('meta[name="description"]', { name: "description", content: description });
    upsertMeta('meta[property="og:title"]', { property: "og:title", content: fullTitle });
    upsertMeta('meta[property="og:description"]', { property: "og:description", content: description });
    upsertMeta('meta[property="og:url"]', { property: "og:url", content: canonicalUrl });
    upsertMeta('meta[property="og:image"]', { property: "og:image", content: image });
    upsertMeta('meta[name="twitter:title"]', { name: "twitter:title", content: fullTitle });
    upsertMeta('meta[name="twitter:description"]', { name: "twitter:description", content: description });
    upsertMeta('meta[name="twitter:image"]', { name: "twitter:image", content: image });
    upsertLink("canonical", canonicalUrl);
  }, [copy, photo, path, title, product, noIndex]);

  return null;
}
