import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Exercise the same enforced policy as the static host in production previews.
const policy = readFileSync("render.yaml", "utf8").match(
  /name: Content-Security-Policy\s+value: "([^"]+)"/,
)?.[1];
if (!policy) throw Error("Missing storefront security policy");

export default defineConfig({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_BUILD_REVISION": JSON.stringify(process.env.RENDER_GIT_COMMIT ?? "local"),
  },
  // Keep the storefront's Vite 6 browser targets through the bundler upgrade.
  build: {
    target: ["es2020", "edge88", "firefox78", "chrome87", "safari14"],
  },
  server: {
    proxy: { "/api": "http://127.0.0.1:4000" },
  },
  preview: {
    headers: { "Content-Security-Policy": policy },
    proxy: { "/api": "http://127.0.0.1:4000" },
  },
});
