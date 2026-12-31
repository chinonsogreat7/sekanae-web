import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { Product } from "../data/catalog";
import { heroVideo, type Hero } from "../../packages/catalog/src/hero";
import { ProductImage } from "./ProductImage";
import "./home-hero.css";

type Props = { hero: Hero; product?: Product; preview?: "desktop" | "mobile" };

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function HeroFilm({ src, playing, onToggle, preview }: {
  src: string; playing: boolean; onToggle: (choice: { src: string; play: boolean }) => void; preview: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const video = ref.current;
    if (!video || failed) return;
    let inView = false;
    const update = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer.observe(video);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [failed]);

  useEffect(() => {
    const video = ref.current;
    if (!video || failed) return;
    if (!playing || !visible) {
      video.pause();
      return;
    }
    let current = true;
    video.muted = true;
    // Assign the source only on a playback attempt. Reduced motion and data saving stay image-only.
    if (!video.getAttribute("src")) video.src = src;
    void video.play().catch(error => {
      if (!current) return;
      if (error.name === "NotSupportedError") setFailed(true);
      else onToggle({ src, play: false });
    });
    return () => { current = false; };
  }, [src, playing, visible, failed, onToggle]);

  if (failed) return preview ? <span role="alert" className="banner-error">Video unavailable. Check the MP4 before publishing.</span> : null;
  const label = playing ? "Pause banner video" : "Play banner video";
  return <>
    <video ref={ref} playsInline muted loop preload="none" aria-hidden="true"
      className={started ? "banner-playing" : ""}
      onPlaying={() => setStarted(true)} onError={() => setFailed(true)} />
    <button type="button" aria-label={label} title={label} className="banner-toggle" onClick={() => onToggle({ src, play: !playing })}>
      {playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}
    </button>
  </>;
}

export function HomeHero({ hero, product, preview }: Props) {
  const smallScreen = useMedia("(max-width: 820px)");
  const reduceMotion = useMedia("(prefers-reduced-motion: reduce)");
  const video = heroVideo(hero, preview ? preview === "mobile" : smallScreen);
  const connection = typeof navigator === "undefined" ? undefined :
    (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  const [choice, setChoice] = useState<{ src: string; play: boolean }>();
  const [failedImage, setFailedImage] = useState("");
  const customImage = hero.image && hero.image !== failedImage;
  // A manual play request applies only to that clip. Pause survives a device rotation.
  const playing = choice?.play === false ? false :
    (choice?.src === video && choice.play) || !(preview || reduceMotion || connection?.saveData);
  const cinematic = Boolean(customImage || video);
  const photos = product?.images ?? [];
  const Heading = preview ? "h3" : "h1";
  function action(text: string, path: string, primary: boolean) {
    if (!text.trim()) return null;
    const style = primary ? "banner-primary" : "banner-secondary";
    return preview ? <span className={style}>{text}</span> : <Link className={style} to={path}>{text}</Link>;
  }

  return <section className={cinematic ? "home-banner banner-wide" : "home-banner"}
    data-layout={preview ?? (smallScreen ? "mobile" : "desktop")} aria-label={preview ? "Banner preview" : "Featured collection"}>
    <div className={cinematic ? "banner-stage banner-cinematic" : "banner-stage"}>
      <div className="banner-copy">
        <Heading>{hero.title}</Heading>
        {hero.description && <p>{hero.description}</p>}
        <div className="banner-actions">
          {action(hero.primaryLabel, hero.primaryPath, true)}
          {action(hero.secondaryLabel, hero.secondaryPath, false)}
        </div>
      </div>
      <div className={customImage ? "banner-media" : "banner-media product-poster"}>
        {customImage
          ? <img src={hero.image} alt={hero.imageAlt} onError={() => setFailedImage(hero.image)}
              decoding="async" fetchPriority={preview ? "auto" : "high"} />
          : <ProductImage images={photos} imageAlt={product?.imageAlt} alt={product?.name ?? "Featured product"}
              decoding="async" fetchPriority={preview ? "auto" : "high"} sizes="(max-width: 820px) 100vw, 54vw" />}
        {video && <HeroFilm key={video} src={video} playing={playing} onToggle={setChoice} preview={Boolean(preview)} />}
      </div>
    </div>
    {preview && hero.image && !customImage && <p role="alert">The custom image could not load. Check it before publishing.</p>}
  </section>;
}
