import { useEffect, useRef } from "react";

export function useDialogFocus(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!open || !ref.current) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    const previousOverflow = document.body.style.overflow;
    const controls = () => Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select, textarea, [tabindex="0"]')).filter((element) => element.getClientRects().length > 0);
    document.body.style.overflow = "hidden";
    const background: HTMLElement[] = [];
    let layer: HTMLElement = dialog.closest<HTMLElement>(".mobile-menu-layer") ?? dialog;
    while (layer.parentElement) {
      for (const sibling of layer.parentElement.children) {
        if (sibling !== layer && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          background.push(sibling);
        }
      }
      layer = layer.parentElement;
    }
    (dialog.querySelector<HTMLElement>("input:not([disabled])") ?? controls()[0])?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); }
      if (event.key !== "Tab") return;
      const elements = controls();
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      for (const sibling of background) sibling.inert = false;
      if (previous?.isConnected && previous !== document.body) previous.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>(".account-button")?.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}
