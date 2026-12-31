import { isHero } from "../../packages/catalog/src/hero";
import { type Collection, type Product } from "../data/catalog";
import { getApiBaseUrl } from "./config";

type ApiResponse<TData> = {
  data: TData;
  meta?: { planned?: boolean };
};

const apiBaseUrl = getApiBaseUrl();

export class ApiError extends Error {
  constructor(public status: number) {
    super("Unable to load the collection.");
  }
}

async function readResponse<TData>(path: string): Promise<ApiResponse<TData>> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    signal: AbortSignal.timeout(40000),
    cache: "no-cache",
  });

  if (!response.ok) {
    throw new ApiError(response.status);
  }

  const payload = (await response.json()) as ApiResponse<TData>;
  return payload;
}
async function readApi<T>(path: string) {
  return (await readResponse<T>(path)).data;
}

export async function getProduct(slug: string): Promise<Product> {
  return readApi<Product>(`/api/products/${encodeURIComponent(slug)}`);
}

// Cache only public catalog reads. Quotes and payment requests always hit the server.
function sharedRead<T>(read: () => Promise<T>) {
  let active: Promise<T> | undefined;
  let expires = 0;
  return {
    invalidate() {
      active = undefined;
    },
    get() {
      if (!active || Date.now() >= expires) {
        const request = read();
        active = request;
        expires = Infinity;
        void request.then(
          () => {
            if (active === request) expires = Date.now() + 30_000;
          },
          () => {
            if (active === request) active = undefined;
          },
        );
      }
      return active;
    },
  };
}

const catalog = sharedRead(async () => {
  const products: Product[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data: page, meta } = await readResponse<Product[]>(`/api/products?limit=100&offset=${offset}`);
    products.push(...page);
    if (page.length < 100) return { products, planned: !products.length && !!meta?.planned };
  }
});

const collections = sharedRead(() => readApi<Collection[]>("/api/collections"));
export async function getHero() {
  const hero = await readApi<unknown>("/api/homepage-hero");
  return isHero(hero) ? hero : null;
}
export const getCatalog = catalog.get;
export const getProducts = async () => (await getCatalog()).products;
export const getCollections = collections.get;
export function invalidateCatalog() {
  catalog.invalidate();
  collections.invalidate();
}
