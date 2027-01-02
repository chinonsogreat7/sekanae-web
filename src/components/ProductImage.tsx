import { useState, type ImgHTMLAttributes } from "react";

type ProductImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  images: string[];
  alt: string;
  imageAlt?: Record<string, string>;
};

function responsiveSources(source: string) {
  if (!source.startsWith("https://images.unsplash.com/")) return undefined;
  const url = new URL(source);
  const max = Number(url.searchParams.get("w")) || 1600;
  return [...new Set([120, 240, 360, 480, 640, 800, 1000, 1280, max])]
    .filter(width => width <= max)
    .map(width => {
      url.searchParams.set("w", String(width));
      url.searchParams.set("q", "78");
      return `${url.href} ${width}w`;
    }).join(", ");
}

export function ProductImage({ images, alt, imageAlt, className, ...props }: ProductImageProps) {
  const [failed, setFailed] = useState<string[]>([]);
  const source = images.find((image) => image && !failed.includes(image));
  if (!source) {
    if (!alt) return <div className={`image-unavailable ${className ?? ""}`} aria-hidden="true" />;
    return <div className={`image-unavailable ${className ?? ""}`} role="img" aria-label={`${alt}: photograph unavailable`}>
      <span>Photograph unavailable</span>
    </div>;
  }
  return <img decoding="async" srcSet={responsiveSources(source)} {...props} src={source} alt={imageAlt?.[source]?.trim() || alt} className={className} onError={() => setFailed((current) => [...current, source])} />;
}
