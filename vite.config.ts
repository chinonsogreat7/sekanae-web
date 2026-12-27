import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Keep the storefront's Vite 6 browser targets through the bundler upgrade.
  build: {
    target: ["es2020", "edge88", "firefox78", "chrome87", "safari14"],
  },
  server: {
    proxy: { "/api": "http://127.0.0.1:4000" },
  },
  preview: {
    proxy: { "/api": "http://127.0.0.1:4000" },
  },
});
