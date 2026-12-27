import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { StoreProvider } from "./context/StoreContext";
import { ScrollToTop } from "./components/ScrollToTop";
import { CatalogProvider } from "./context/CatalogProvider";
import App from "./App";
import "./styles.css";

const router = createBrowserRouter([{
  path: "/*",
  element: <CatalogProvider>
    <StoreProvider>
      <ScrollToTop />
      <App />
    </StoreProvider>
  </CatalogProvider>,
}]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
