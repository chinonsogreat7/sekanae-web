import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { getCatalog, invalidateCatalog } from "../api/client";
import { catalogChangedEvent, catalogChangedStorageKey } from "../api/catalog-events";
import type { Product } from "../data/catalog";
import { CatalogContext } from "./CatalogContext";

export function CatalogProvider({ children }: { children: ReactNode }) {
  const ready = useRef(false);
  const [planned, setPlanned] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const { pathname } = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    const onCatalogChanged = (event: Event) => {
      invalidateCatalog();
      ready.current = false;
      setLoading(true);
      const id = (event as CustomEvent<string>).detail;
      setProducts((current) => current.filter((product) => product.id !== id));
      retry();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== catalogChangedStorageKey) return;
      invalidateCatalog();
      ready.current = false;
      setLoading(true);
      // Clear stale data while the other tab's change is revalidated.
      setProducts([]);
      retry();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") retry();
    };
    const timer = window.setInterval(onVisible, 60_000);
    window.addEventListener(catalogChangedEvent, onCatalogChanged);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", retry);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(catalogChangedEvent, onCatalogChanged);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", retry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [retry]);
  useEffect(() => {
    if (/^\/(admin|sekanae-studio)(\/|$)/.test(pathname)) return;
    let current = true;
    if (!ready.current) setLoading(true);
    setError(null);
    getCatalog()
      .then(({ products: items, planned }) => {
        if (!current) return;
        ready.current = true;
        setProducts(items);
        setPlanned(planned);
        setError(null);
      })
      .catch(() => {
        if (!current) return;
        ready.current = false;
        window.dispatchEvent(new Event("catalog-failure"));
        setError("We couldn’t load the collection. Please try again.");
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [attempt, pathname]);
  return (
    <CatalogContext.Provider value={{ planned, products, error, loading, retry }}>
      {children}
    </CatalogContext.Provider>
  );
}
