import { colorLabel } from "../../packages/catalog/src/color-label";
import { productPath } from "../../packages/catalog/src/product-search";
import type { Product } from "../data/catalog";

export const siteUrl = "https://sekanae.co";
export const defaultImage = siteUrl + "/collections-jewellery.jpg";
export const defaultImageAlt = "Gold-tone oval pendant and hoop earrings on pale stone";
export const defaultImageDimensions = { "og:image:width": "1983", "og:image:height": "793" };

export const pages: Record<string, { title: string; description: string }> = {
  "/": {
    "description": "Shop necklaces, earrings and bracelets from SEKANAÉ. Find jewellery for everyday wear, special occasions and gifts, with delivery in Malta.",
    "title": "SEKANAÉ | Jewellery in Malta"
  },
  "/404": {
    "description": "The requested SEKANAE page could not be found. Return home, browse the collection, or contact Client Care.",
    "title": "Page Not Found | SEKANAE"
  },
  "/about": {
    "description": "Meet SEKANAE and learn how we choose jewellery for everyday wear, special occasions and gifts.",
    "title": "About SEKANAE"
  },
  "/bridal": {
    "description": "Request a private preview of SEKANAE wedding jewellery and keepsake gifts for brides and their loved ones.",
    "title": "Bridal Atelier"
  },
  "/wishlist": {
    "title": "Shared wishlist",
    "description": "Explore a selection of SEKANAE pieces shared with you."
  },
  "/cart": {
    "description": "Review selected SEKANAE jewellery, gift packaging, shipping, and checkout details.",
    "title": "Your Cart"
  },
  "/checkout": {
    "description": "Complete secure checkout for selected SEKANAE jewellery with delivery in Malta.",
    "title": "Secure Checkout"
  },
  "/checkout/success": {
    "description": "Your SEKANAE checkout confirmation.",
    "title": "Checkout Confirmation"
  },
  "/client-care": {
    "description": "Contact SEKANAE Client Care for product guidance, shipping, returns, gift packaging, and Bridal Atelier preview requests.",
    "title": "Client Care"
  },
  "/collections": {
    "description": "Explore SEKANAE jewellery collections, from everyday earrings to necklaces for layering and bracelets for gifting.",
    "title": "Curated Collections"
  },
  "/lookbook": {
    "description": "Styling notes from SEKANAE for work, travel, evening events, ceremony, and everyday luxury.",
    "title": "The Lookbook"
  },
  "/privacy": {
    "description": "How SEKANAE handles client information across shopping, checkout, newsletter, and concierge experiences.",
    "title": "Privacy"
  },
  "/returns": {
    "description": "Track your SEKANAE order, review deliveries or request a return with Client Care.",
    "title": "Orders and Returns"
  },
  "/sekanae-studio": {
    "description": "Sign in to SEKANAE Admin Studio.",
    "title": "Admin Studio"
  },
  "/shipping": {
    "description": "Tracked delivery guidance for SEKANAE jewellery, gifts, and Bridal Atelier preview pieces.",
    "title": "Shipping"
  },
  "/shop": {
    "description": "Browse necklaces, bracelets and earrings from SEKANAE. Shop the latest jewellery and find a gift with delivery in Malta.",
    "title": "Shop Jewellery"
  }
};

export function metadata(path: string, title?: string, description?: string, image?: string, noIndex = false) {
  const studio = /^\/(admin|sekanae-studio)(\/|$)/.test(path);
  const page = pages[studio ? "/sekanae-studio" : path] ?? pages["/"];
  const name = title ?? page.title;
  const previewImage = image?.startsWith("https://") ? image : defaultImage;
  return {
    title: name.includes("SEKANA") ? name : name + " | SEKANAE",
    description: description ?? page.description,
    url: siteUrl + path,
    image: previewImage,
    imageAlt: previewImage === defaultImage ? defaultImageAlt : name,
    robots: studio || noIndex || /^\/(cart|checkout|wishlist|404)(\/|$)/.test(path) ? "noindex,nofollow" : "index,follow",
  };
}

// Both the build-time HTML and the client use this exact search preview.
export function productMetadata(product: Product) {
  const cover = product.images[0];
  const meta = metadata(
    productPath(product.slug),
    product.name,
    product.metaDescription?.trim() || product.description,
    cover,
    product.status === "draft",
  );
  return {
    ...meta,
    title: product.seoTitle?.trim() || meta.title,
    imageAlt: meta.image === defaultImage ? defaultImageAlt : product.imageAlt?.[cover]?.trim() || product.name,
  };
}

export function productSocialTags(product: Product) {
  return {
    "product:price:amount": product.price.toFixed(2),
    "product:price:currency": "EUR",
    "product:availability": product.stock > 0 ? "in stock" : "out of stock",
  };
}

export function productSchema(product: Product) {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description,
    url: siteUrl + productPath(product.slug),
    sku: product.id,
    category: product.category,
    material: product.material?.trim() || undefined,
    color: product.colors?.length ? [...new Set(product.colors.map(colorLabel))] : undefined,
    image: product.images.filter(image => image.startsWith("https://")),
    brand: { "@type": "Brand", name: "SEKANAE" },
    offers: {
      "@type": "Offer",
      url: siteUrl + productPath(product.slug),
      priceCurrency: "EUR",
      price: product.price,
      availability: "https://schema.org/" + (product.stock > 0 ? "InStock" : "OutOfStock"),
    },
  }).replaceAll("<", "\\u003c");
}
