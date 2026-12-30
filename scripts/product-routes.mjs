import { readFileSync } from "node:fs";

// Only URLs already shared before directory links were adopted need explicit rewrites.
const blueprint = readFileSync(new URL("../render.yaml", import.meta.url), "utf8");
export const legacyProductPaths = new Set(
  [...blueprint.matchAll(/^\s+source: (\/product\/[a-z0-9_-]+)\s*$/gm)].map(match => match[1]),
);
