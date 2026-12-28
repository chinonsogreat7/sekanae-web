import { useEffect, useRef, useState } from "react";
import type { Product } from "../data/catalog";
import { planPhotos } from "./sku-photos";

function LocalPhoto({ file }: { file: File }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <figure>
      <img src={src} alt="" />
      <figcaption>{file.name}</figcaption>
    </figure>
  );
}

type Props = {
  products: Product[];
  upload: (files: File[]) => Promise<string[]>;
  save: (product: Product, images: string[]) => Promise<unknown>;
  refresh: () => Promise<void>;
};

export function DraftPhotos({ products, upload, save, refresh }: Props) {
  const [plan, setPlan] = useState<ReturnType<typeof planPhotos<File>>>();
  const [busy, setBusy] = useState(false);
  const [message, say] = useState("");
  const [confirmed, confirm] = useState(false);
  const sent = useRef(new Map<File, string>());
  const matches = plan?.matches ?? [];
  const stale = matches.some(
    ({ product }) =>
      !products.some(
        (p) =>
          p.id === product.id &&
          p.status === "draft" &&
          p.sku === product.sku &&
          p.stockVersion === product.stockVersion,
      ),
  );
  async function attach() {
    if (busy || stale || !confirmed || !matches.length || plan?.problems.length) return;
    setBusy(true);
    confirm(false);
    let count = 0;
    const failed: string[] = [];
    const remaining = [];
    for (const item of matches) {
      const { product, files } = item;
      say("Adding photos to " + product.name + "…");
      try {
        const urls = [];
        for (const file of files) {
          const url = sent.current.get(file) ?? (await upload([file]))[0];
          if (!url) throw new Error("Upload returned no image.");
          sent.current.set(file, url);
          urls.push(url);
        }
        await save(product, urls);
        count++;
        for (const file of files) sent.current.delete(file);
      } catch (error) {
        remaining.push(item);
        failed.push(product.sku + " — " + (error instanceof Error ? error.message : "Save failed."));
      }
    }
    setPlan({ matches: remaining, problems: [] });
    try {
      await refresh();
      say("Updated " + count + " drafts. " + failed.join(" "));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="studio-csv catalog-prep">
      <summary>Add photos to drafts by SKU</summary>
      <p>
        Use SK-NEC-001.jpg for the first photo, then SK-NEC-001__2.jpg and so on. Photos are appended in
        number order. Existing covers stay first.
      </p>
      <label>
        Choose photos · 8 MB each
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          multiple
          disabled={busy}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (!files.length) return;
            setPlan(planPhotos(products, files));
            e.target.value = "";
            sent.current.clear();
            confirm(false);
            say("");
          }}
        />
      </label>
      {plan && plan.problems.length > 0 && (
        <div role="alert">
          <strong>Choose the corrected files together before uploading.</strong>
          <ul>
            {plan.problems.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      )}
      {matches.map(({ product, files }) => (
        <article key={product.id}>
          <strong>
            {product.sku} · {product.name}
          </strong>
          <small>
            {product.images.length ? " Keeping the existing cover" : " First photo becomes the cover"}
          </small>
          <div className="photo-strip">
            {files.map((file) => (
              <LocalPhoto key={file.name} file={file} />
            ))}
          </div>
        </article>
      ))}
      {stale && !busy && (
        <p role="alert">A draft has changed. Check its photos and choose the files again.</p>
      )}
      {!!matches.length && !plan?.problems.length && !stale && (
        <div className="photo-confirm">
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(e) => confirm(e.target.checked)}
            />{" "}
            I checked each match and cover.
          </label>
          <button type="button" disabled={busy || !confirmed} onClick={attach}>
            Add photos to {matches.length} drafts
          </button>
        </div>
      )}
      <p role="status">{message}</p>
    </details>
  );
}
