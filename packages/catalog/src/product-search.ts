export const searchLimits = { title: 100, description: 320, alt: 250, slug: 128 } as const;
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function slugify(value: string) {
  return value.trim().toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-/, "")
    .slice(0, searchLimits.slug).replace(/-$/, "");
}

// The trailing slash resolves directly to the generated index.html on Render.
export function productPath(slug: string) {
  return "/product/" + encodeURIComponent(slug) + "/";
}
