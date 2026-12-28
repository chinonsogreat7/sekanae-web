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
  const events = ["error", "unhandledrejection", "catalog-failure"];
  void import("@sentry/browser")
    .then((sentry) => {
      sentry.init({
        dsn: import.meta.env.VITE_SENTRY_DSN,
        release: import.meta.env.VITE_BUILD_REVISION,
        environment: import.meta.env.MODE,
        defaultIntegrations: false,
        sendDefaultPii: false,
        beforeSend(event) {
          if (!events.some(type => event.message === "Storefront " + type)) return null;
          const { type, event_id, timestamp, platform, environment, release, level, message } = event;
          return { type, event_id, timestamp, platform, environment, release, level, message };
        },
      });
      for (const type of events)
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
