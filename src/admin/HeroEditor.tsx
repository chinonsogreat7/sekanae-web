import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Monitor, Smartphone } from "lucide-react";
import type { AdminRequest } from "../../packages/admin/src/workflows";
import { defaultHero, featuredProduct, heroLimits, heroLinks, heroVideoBytes, validHeroVideo, type Hero, type HeroRecord } from "../../packages/catalog/src/hero";
import { getCatalog } from "../api/client";
import { HomeHero } from "../components/HomeHero";
import type { Product } from "../data/catalog";
import "./hero-editor.css";

type MediaField = "image" | "desktopVideo" | "mobileVideo";
type Action = "save" | "publish" | "discard";
type Props = {
  request: AdminRequest;
  uploadImages: (files: File[]) => Promise<string[]>;
  onDirty: (dirty: boolean) => void;
};

const endpoint = "/api/admin/content/hero";
const errors = (error: unknown) => error instanceof Error ? error.message : "The banner could not be updated. Try again.";
const differs = (next: Hero, previous?: Hero) => !!previous &&
  (Object.keys(defaultHero) as (keyof Hero)[]).some(field => next[field] !== previous[field]);

// Reject unreadable, audio-only and overlong clips before sending a file to Cloudinary.
async function checkClip(file: File) {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  const error = new Error("Choose a playable MP4 with video, up to 30 seconds long.");
  let timeout: number | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      timeout = window.setTimeout(() => reject(error), 15000);
      video.preload = "metadata";
      video.onloadedmetadata = () => {
        if (validHeroVideo(video.videoWidth, video.videoHeight, video.duration)) resolve();
        else reject(error);
      };
      video.onerror = () => reject(error);
      video.src = url;
    });
  } finally {
    window.clearTimeout(timeout);
    video.onloadedmetadata = video.onerror = null;
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

// Preserve line breaks and media framing when previewing a large screen on a small one.
function BannerPreview({ hero, product, view }: { hero: Hero; product?: Product; view: "desktop" | "mobile" }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const width = view === "mobile" ? 390 : 1280;
  useLayoutEffect(() => {
    const element = frame.current!;
    const content = canvas.current!;
    const fit = () => {
      const scale = Math.min(1, element.clientWidth / width);
      element.style.setProperty("--preview-scale", String(scale));
      element.style.height = Math.ceil(content.offsetHeight * scale) + "px";
    };
    fit();
    let pending = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(fit);
    });
    observer.observe(element);
    observer.observe(content);
    return () => {
      cancelAnimationFrame(pending);
      observer.disconnect();
    };
  }, [width]);
  return <div className="hero-preview" ref={frame}>
    <div ref={canvas} style={{ width }}>
      <HomeHero hero={hero} product={product} preview={view} />
    </div>
  </div>;
}

export function HeroEditor({ request, uploadImages, onDirty }: Props) {
  const [record, setRecord] = useState<HeroRecord>();
  const [edit, setEdit] = useState(defaultHero);
  const [product, setProduct] = useState<Product>();
  const [catalogMessage, setCatalogMessage] = useState("");
  const [view, setView] = useState<"desktop" | "mobile">(() =>
    typeof window !== "undefined" && window.matchMedia("(max-width: 820px)").matches ? "mobile" : "desktop");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const baseline = record?.draft ?? record?.live;
  const dirty = differs(edit, baseline);
  const changed = differs(edit, record?.live);
  // The product photo is optional. Its request must never block opening a saved draft.
  useEffect(() => {
    if (!record) return;
    let active = true;
    void getCatalog().then(({ products }) => {
      if (!active) return;
      const featured = featuredProduct(products);
      setProduct(featured);
      setCatalogMessage(!products.length ? "The launch page stays visible until the first product is published." :
        featured ? "" : "No published product has a photo. Choose a fallback image.");
    }).catch(() => {
      if (active) setCatalogMessage("The catalog preview is unavailable. You can still edit the banner.");
    });
    return () => { active = false; };
  }, [record]);

  useEffect(() => {
    onDirty(dirty || (busy && !!record));
    return () => onDirty(false);
  }, [busy, dirty, onDirty, record]);

  function update(hero: Hero) {
    setEdit(hero);
    setError("");
    setStatus("");
  }

  function apply(result: HeroRecord) {
    setRecord(result);
    setEdit(result.draft ?? result.live);
    setError("");
    setStatus("");
  }

  async function open() {
    if (dirty && !window.confirm("Reload the saved banner and lose unsaved edits?")) return;
    setBusy(true);
    setError("");
    setStatus("Loading banner…");
    try {
      const response = await request<HeroRecord>(endpoint);
      apply(response.data);
    } catch (e) {
      setError(errors(e));
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  async function upload(field: MediaField, file?: File) {
    if (!file || busy) return;
    const image = field === "image";
    setError("");
    setStatus("");
    if (image ? !["image/jpeg", "image/png", "image/webp"].includes(file.type) : file.type !== "video/mp4") {
      setError(image ? "Choose a JPG, PNG or WebP image." : "Choose an MP4 video.");
      return;
    }
    if (!image && file.size > heroVideoBytes) {
      setError("Choose an MP4 no larger than 20 MB.");
      return;
    }
    setBusy(true);
    setStatus(image ? "Uploading image…" : "Checking video…");
    try {
      if (!image) {
        await checkClip(file);
        setStatus("Uploading video…");
      }
      const url = image ? (await uploadImages([file]))[0] : (await request<{ url: string }>(endpoint + "/video", {
        method: "POST", body: file, headers: { "Content-Type": "video/mp4" }, signal: AbortSignal.timeout(120000),
      })).data.url;
      update({ ...edit, [field]: url, ...(image ? { imageAlt: "" } : {}) });
      if (!image) setView(field === "mobileVideo" ? "mobile" : "desktop");
      setStatus("Uploaded. Review the preview before saving.");
    } catch (e) {
      setError(errors(e));
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  async function save(action: Action) {
    if (!record || busy) return;
    if (action !== "discard" && (!edit.title.trim() || !edit.primaryLabel.trim() || (edit.image && !edit.imageAlt.trim()))) {
      setError("Enter a headline, main button label and a description for any custom image.");
      return;
    }
    if (action === "publish" && !window.confirm("Publish this banner to the storefront now? Product visibility will stay the same.")) return;
    if (action === "discard" && !window.confirm("Discard the saved draft and any unsaved changes? The live banner will stay the same.")) return;
    setBusy(true);
    setError("");
    setStatus(action === "publish" ? "Publishing…" : "Updating draft…");
    try {
      const { data } = await request<HeroRecord>(endpoint, {
        method: "POST",
        body: JSON.stringify({ revision: record.revision, action, hero: action === "discard" ? undefined : edit }),
      });
      apply(data);
      setStatus({ save: "Draft saved. The storefront is unchanged.", discard: "Draft discarded.", publish: "Homepage banner published." }[action]);
    } catch (e) {
      setError(errors(e));
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (dirty) void save("save");
  }

  function media(field: MediaField, label: string, note: string) {
    const image = field === "image";
    return <div className="hero-asset">
      <label>{label}
        <span>{note}</span>
        <input type="file" accept={image ? "image/jpeg,image/png,image/webp" : "video/mp4"} onChange={event => {
          void upload(field, event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }} />
      </label>
      {edit[field] ? <div className="hero-file">
        <span>{image ? "Custom image" : "Video uploaded"}</span>
        <button type="button" aria-label={`Remove ${label.toLowerCase()}`} onClick={() =>
          update({ ...edit, [field]: "", ...(image ? { imageAlt: "" } : {}) })}>Remove</button>
      </div> : <span>{image ? "Using the featured product photo" :
        field === "mobileVideo" && edit.desktopVideo ? "Using desktop video" : "Image only"}</span>}
    </div>;
  }

  function link(primary: boolean) {
    const label = primary ? "primaryLabel" : "secondaryLabel";
    const path = primary ? "primaryPath" : "secondaryPath";
    return <div className="hero-link-row">
      <label>{primary ? "Main button" : "Second button (optional)"}
        <input value={edit[label]} required={primary} maxLength={heroLimits[label]}
          onChange={event => update({ ...edit, [label]: event.target.value })} />
      </label>
      <label>{primary ? "Main destination" : "Second destination"}
        <select value={edit[path]} disabled={!edit[label].trim()} onChange={event => update({ ...edit, [path]: event.target.value })}>
          {Object.entries(heroLinks).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </label>
    </div>;
  }

  return <article className="admin-panel admin-panel-wide hero-editor" aria-labelledby="hero-editor-title">
    <div className="panel-heading">
      <div>
        <h2 id="hero-editor-title">Homepage banner</h2>
        <p>Manage the main image, video and shopping links. Saving a draft keeps the current banner live.</p>
      </div>
      <button type="button" disabled={busy} onClick={() => void open()}>{record ? "Reload saved version" : "Edit banner"}</button>
    </div>
    {record && <form onSubmit={submit}>
      <div className="hero-preview-toolbar">
        <strong>{dirty ? "Unsaved changes" : record.draft ? "Saved draft" : "Published version"}</strong>
        <div role="group" aria-label="Preview layout">
          <button type="button" aria-pressed={view === "desktop"} onClick={() => setView("desktop")}><Monitor size={16} aria-hidden /> Desktop</button>
          <button type="button" aria-pressed={view === "mobile"} onClick={() => setView("mobile")}><Smartphone size={16} aria-hidden /> Mobile</button>
        </div>
      </div>
      <BannerPreview hero={edit} product={product} view={view} />
      {catalogMessage && <p role="status">{catalogMessage}</p>}
      <fieldset disabled={busy}>
        <legend>Photography and video</legend>
        <p>Use a silent MP4 up to 20 MB and 30 seconds. An 8–15 second loop works best. Selected files upload to Cloudinary immediately. Anyone with the file link can view them, even while the banner is a draft.</p>
        <div className="hero-assets">
          {media("desktopVideo", "Desktop video", "Landscape · 1920 × 1080")}
          {media("mobileVideo", "Mobile video", "Portrait · 1080 × 1920")}
          {media("image", "Fallback image", "JPG, PNG or WebP · up to 8 MB")}
        </div>
        {edit.image && <label>Image description
          <input required value={edit.imageAlt} maxLength={heroLimits.imageAlt}
            onChange={event => update({ ...edit, imageAlt: event.target.value })} />
        </label>}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Headline and links</legend>
        <label>Headline<input required maxLength={heroLimits.title} value={edit.title}
          onChange={event => update({ ...edit, title: event.target.value })} /></label>
        <label>Supporting text (optional)<textarea rows={2} maxLength={heroLimits.description} value={edit.description}
          onChange={event => update({ ...edit, description: event.target.value })} /></label>
        {link(true)}{link(false)}
      </fieldset>
      <div className="hero-editor-actions">
        <button type="submit" disabled={!dirty || busy}>Save draft</button>
        <button type="button" disabled={busy || !changed} onClick={() => void save("publish")}>Publish banner</button>
        {dirty && <button type="button" disabled={busy} onClick={() => apply(record)}>Undo edits</button>}
        {record.draft && <button type="button" disabled={busy} onClick={() => void save("discard")}>Discard draft</button>}
        <button type="button" disabled={busy} onClick={() => {
          if (!dirty || window.confirm("Replace your unsaved edits with the original banner?")) update(defaultHero);
        }}>Restore original banner</button>
      </div>
    </form>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
  </article>;
}
