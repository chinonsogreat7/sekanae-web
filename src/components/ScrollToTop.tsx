import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

export function ScrollToTop() {
  const { pathname } = useLocation();

  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current !== pathname) {
      const target = document.querySelector<HTMLElement>("main h1") ?? document.getElementById("main");
      if (target) {
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
      previous.current = pathname;
    }
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname]);

  return null;
}
