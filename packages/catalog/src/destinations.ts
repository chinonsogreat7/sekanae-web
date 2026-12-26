// Accept ISO codes and the names submitted by existing storefronts.
export const destinations = [
  { code: "FR", name: "France" },
  { code: "MT", name: "Malta" },
  { code: "NG", name: "Nigeria" },
  { code: "SG", name: "Singapore" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "GB", name: "United Kingdom" },
  { code: "US", name: "United States" },
];

export function findDestination(country: string) {
  const value = country.trim().toLowerCase();
  return destinations.find(({ code, name }) => code.toLowerCase() === value || name.toLowerCase() === value);
}
