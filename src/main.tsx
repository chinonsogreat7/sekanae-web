import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { StoreProvider } from "./context/StoreContext";
import { ScrollToTop } from "./components/ScrollToTop";
import { CatalogProvider } from "./context/CatalogProvider";
import App from "./App";
import "./styles.css";

// Send only fixed labels, never exception text, query strings or account data.
if (import.meta.env.VITE_SENTRY_DSN) {
  void import("@sentry/browser")
    .then((sentry) => {
      sentry.init({
        dsn: import.meta.env.VITE_SENTRY_DSN,
        defaultIntegrations: false,
        sendDefaultPii: false,
        beforeSend(event) {
          delete event.request;
          delete event.user;
          delete event.breadcrumbs;
          delete event.contexts;
          return event;
        },
      });
      for (const type of ["error", "unhandledrejection", "catalog-failure"])
        window.addEventListener(type, () => sentry.captureMessage("Storefront " + type, "error"));
    })
    .catch(() => {
      /* Monitoring cannot block shopping. */
    });
}
const router = createBrowserRouter([
  {
    path: "/*",
    element: (
      <CatalogProvider>
        <StoreProvider>
          <ScrollToTop />
          <App />
        </StoreProvider>
      </CatalogProvider>
    ),
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
