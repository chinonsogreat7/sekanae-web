import type { Product } from "./index.js";

export const heroLinks = {
  "/shop": "Shop all",
  "/shop?collection=New%20Arrivals": "New Arrivals",
  "/collections": "Collections",
  "/shop?collection=Everyday%20Pieces": "Everyday Pieces",
  "/shop?gifts=1": "Gifting",
  "/lookbook": "Lookbook",
  "/about": "About",
} as const;

export type HeroLink = keyof typeof heroLinks;
export type Hero = {
  title: string;
  description: string;
  primaryLabel: string;
  primaryPath: HeroLink;
  secondaryLabel: string;
  secondaryPath: HeroLink;
  image: string;
  imageAlt: string;
  desktopVideo: string;
  mobileVideo: string;
};

export type HeroRecord = { revision: number; live: Hero; draft: Hero | null };

export const defaultHero: Hero = {
  title: "Luxury Accessories for Women of the World",
  description: "Timeless pieces crafted for elegance, movement, and modern international style.",
  primaryLabel: "Shop New Arrivals",
  primaryPath: "/shop?collection=New%20Arrivals",
  secondaryLabel: "Explore the Collection",
  secondaryPath: "/collections",
  image: "",
  imageAlt: "",
  desktopVideo: "",
  mobileVideo: "",
};

export const heroVideoBytes = 20 * 1024 * 1024;
export const heroVideoSeconds = 30;
export const heroLimits = { title: 80, description: 180, primaryLabel: 32, secondaryLabel: 32, imageAlt: 180 };

// Older or partial API responses must not break the homepage or introduce unknown links.
export function isHero(value: unknown): value is Hero {
  if (!value || typeof value !== "object") return false;
  const fields = value as Record<string, unknown>;
  if (!Object.keys(defaultHero).every(key => typeof fields[key] === "string")) return false;
  const hero = value as Hero;
  return !!hero.title.trim() && !!hero.primaryLabel.trim() && (!hero.image || !!hero.imageAlt.trim()) &&
    Object.hasOwn(heroLinks, hero.primaryPath) && Object.hasOwn(heroLinks, hero.secondaryPath) &&
    [hero.image, hero.desktopVideo, hero.mobileVideo].every(url => !url || url.startsWith("https://res.cloudinary.com/"));
}

export function validHeroVideo(width: number, height: number, duration: number) {
  return Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0 &&
    Number.isFinite(duration) && duration > 0 && duration <= heroVideoSeconds;
}

export function heroVideo(hero: Hero, mobile: boolean) {
  return mobile && hero.mobileVideo ? hero.mobileVideo : hero.desktopVideo;
}

export function featuredProduct(products: Product[]) {
  const eligible = products.filter(product => product.status !== "draft" && product.images.some(Boolean));
  return eligible.find(product => product.category === "Jewelry") ?? eligible[0];
}
