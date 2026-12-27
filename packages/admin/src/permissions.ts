export const staffRoles = ["catalog", "fulfillment", "support"] as const;
export type StaffRole = (typeof staffRoles)[number];
export type StudioRole = StaffRole | "owner";

const sections: Record<StaffRole, readonly string[]> = {
  catalog: ["products", "collections"],
  fulfillment: ["orders"],
  support: ["concierge", "customers", "orders"],
};

export function landing(role: StudioRole) {
  return role === "owner" ? "dashboard" : sections[role][0];
}

export function canView(role: StudioRole, section: string) {
  return role === "owner" || section === "security" || sections[role].includes(section);
}

export function canRequest(role: StudioRole, method: string, path: string, body: unknown) {
  if (role === "owner") return true;
  const section = path.split("/")[3];
  if (section === "security" || section === "saved-work") return true;
  if (section === "categories" || section === "media") return role === "catalog";
  if (!canView(role, section)) return false;
  if (section !== "orders") return true;
  if (method === "GET") return true;
  if (method !== "PATCH" || path !== "/api/admin/orders/:id") return false;
  return role === "fulfillment" || (!!body && typeof body === "object" && !("status" in body));
}
