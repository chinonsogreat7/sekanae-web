import { type Collection, type Product } from "../data/catalog";
import { getApiBaseUrl } from "./config";

type ApiResponse<TData> = {
  data: TData;
};

const apiBaseUrl = getApiBaseUrl();

export class ApiError extends Error {
  constructor(public status: number) { super("Unable to load the collection."); }
}

async function readApi<TData>(path: string): Promise<TData> {
  const response = await fetch(`${apiBaseUrl}${path}`, { signal: AbortSignal.timeout(10000), cache: "no-store" });

  if (!response.ok) {
    throw new ApiError(response.status);
  }

  const payload = await response.json() as ApiResponse<TData>;
  return payload.data;
}

export async function getProduct(slug: string): Promise<Product> {
  return readApi<Product>(`/api/products/${encodeURIComponent(slug)}`);
}

// Cache only public catalog reads. Quotes and payment requests always hit the server.
function sharedRead<T>(read: () => Promise<T>) {
  let active: Promise<T> | undefined;
  let expires = 0;
  return {
    invalidate() { active = undefined; },
    get() {
      if (!active || Date.now() >= expires) {
        const request = read();
        active = request;
        expires = Infinity;
        void request.then(
          () => { if (active === request) expires = Date.now() + 30_000; },
          () => { if (active === request) active = undefined; },
        );
      }
      return active;
    },
  };
}

const catalog = sharedRead(async () => {
  const products: Product[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await readApi<Product[]>(`/api/products?limit=100&offset=${offset}`);
    products.push(...page);
    if (page.length < 100) return products;
  }
});

const collections = sharedRead(() => readApi<Collection[]>("/api/collections"));
export const getProducts = catalog.get;
export const getCollections = collections.get;
export function invalidateCatalog() {
  catalog.invalidate();
  collections.invalidate();
}
