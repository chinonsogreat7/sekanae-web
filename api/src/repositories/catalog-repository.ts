import { getPool } from "../db/pool.js";
import type { ProductFilters, ProductListMeta, ProductSort } from "../services/catalog-service.js";
import type { Collection, Product } from "../../../packages/catalog/src/index.js";

type ProductRow = {
  id: string;
  sku?: string | null;
  slug: string;
  seo_title: string | null;
  meta_description: string | null;
  image_alt: Record<string, string> | null;
  previous_slugs?: string[];
  name: string;
  category: Product["category"];
  collection: string;
  price_cents: number;
  material: string;
  description: string;
  details_materials: string;
  details_dimensions: string;
  details_care: string;
  details_shipping: string;
  rating: string;
  reviews: number;
  is_new: boolean;
  is_bridal_preview: boolean;
  status: "draft" | "published";
  variants?:Record<string,number>;
  stock: number;
  stock_version?: string;
  images: string[];
  product_colors: string[];
  product_occasions: string[];
  product_tags: string[];
};

type CollectionRow = {
  id: string;
  title: string;
  description: string;
  image_url: string;
  cta: string;
};

function mapAdminProduct(row: ProductRow): Product {
  return { ...mapProduct(row), sku: row.sku ?? undefined, previousSlugs: row.previous_slugs };
}

function mapProduct(row: ProductRow): Product {
  return {
    id: row.id,
    slug: row.slug,
    seoTitle: row.seo_title ?? undefined,
    metaDescription: row.meta_description ?? undefined,
    imageAlt: row.image_alt ?? undefined,
    name: row.name,
    category: row.category,
    collection: row.collection,
    price: row.price_cents / 100,
    colors: row.product_colors,
    material: row.material,
    occasion: row.product_occasions,
    images: row.images,
    description: row.description,
    details: {
      materials: row.details_materials,
      dimensions: row.details_dimensions,
      care: row.details_care,
      shipping: row.details_shipping,
    },
    rating: Number(row.rating),
    reviews: row.reviews,
    stock: row.stock,
    stockVersion: row.stock_version,
    variantStock:row.variants??undefined,
    tags: row.product_tags.length ? row.product_tags : undefined,
    isNew: row.is_new || undefined,
    isBridalPreview: row.is_bridal_preview || undefined,
    status: row.status,
  };
}

const imageFields = `coalesce((select array_agg(pi.url order by pi.sort_order, pi.url)
  from product_images pi where pi.product_id = p.id), '{}'::text[]) as images,
  (select jsonb_object_agg(pi.url, pi.alt) from product_images pi
   where pi.product_id = p.id and pi.alt <> '') as image_alt`;

const previousUrls = `array(select u.slug from product_urls u
  where u.product_id = p.id and u.was_public and u.slug <> p.slug order by u.slug) as previous_slugs,`;

async function listProductOptionValues() {
  const pool = getPool();
  const [categoriesResult, colorsResult, materialsResult, occasionsResult, tagsResult] = await Promise.all([
    pool.query<{ value: string }>(`
      select name as value
      from product_categories
      where active = true
      union
      select distinct category as value
      from products
      where active = true
        and status = 'published'
        and not exists (select 1 from product_categories where active = true)
      order by value asc
    `),
    pool.query<{ value: string }>(`
      select distinct pc.color as value
      from product_colors pc
      join products p on p.id = pc.product_id
      where p.active = true
        and p.status = 'published'
      order by value asc
    `),
    pool.query<{ value: string }>("select distinct material as value from products where active = true and status = 'published' order by material asc"),
    pool.query<{ value: string }>(`
      select distinct po.occasion as value
      from product_occasions po
      join products p on p.id = po.product_id
      where p.active = true
        and p.status = 'published'
      order by value asc
    `),
    pool.query<{ value: string }>(`
      select distinct pt.tag as value
      from product_tags pt
      join products p on p.id = pt.product_id
      where p.active = true
        and p.status = 'published'
      order by value asc
    `),
  ]);

  return {
    categories: categoriesResult.rows.map((row) => row.value),
    colors: colorsResult.rows.map((row) => row.value),
    materials: materialsResult.rows.map((row) => row.value),
    occasions: occasionsResult.rows.map((row) => row.value),
    tags: tagsResult.rows.map((row) => row.value),
  };
}

function mapCollection(row: CollectionRow): Collection {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    image: row.image_url,
    cta: row.cta,
  };
}

function sortSql(sort: ProductSort | undefined) {
  switch (sort) {
    case "new":
      return "p.is_new desc, p.is_bridal_preview desc, p.created_at desc";
    case "price-asc":
      return "p.price_cents asc, p.name asc";
    case "price-desc":
      return "p.price_cents desc, p.name asc";
    case "name":
      return "p.name asc";
    case "featured":
    default:
      return "p.created_at asc, p.id asc";
  }
}

function buildProductWhere(filters: ProductFilters) {
  const values: Array<string | number> = [];
  const where = ["p.active = true", "p.status = 'published'"];

  if (filters.category) {
    values.push(filters.category);
    where.push(`p.category = $${values.length}`);
  }

  if (filters.collection) {
    values.push(filters.collection);
    where.push(`p.collection = $${values.length}`);
  }

  if (filters.color) {
    values.push(filters.color);
    where.push(`exists (select 1 from product_colors pc_filter where pc_filter.product_id = p.id and pc_filter.color = $${values.length})`);
  }

  if (filters.material) {
    values.push(filters.material);
    where.push(`p.material = $${values.length}`);
  }

  if (filters.occasion) {
    values.push(filters.occasion);
    where.push(`exists (select 1 from product_occasions po_filter where po_filter.product_id = p.id and po_filter.occasion = $${values.length})`);
  }

  if (filters.q?.trim()) {
    values.push(`%${filters.q.trim()}%`);
    where.push(`(p.name ilike $${values.length} or p.description ilike $${values.length} or p.category ilike $${values.length} or p.collection ilike $${values.length})`);
  }

  return { whereSql: where.join(" and "), values };
}

export async function listProductsFromDatabase(filters: ProductFilters): Promise<{ items: Product[]; meta: ProductListMeta }> {
  const pool = getPool();
  const { whereSql, values } = buildProductWhere(filters);
  const limit = filters.limit ?? 24;
  const offset = filters.offset ?? 0;

  const countResult = await pool.query<{ total: string; planned:boolean }>(
    `select count(*)::text as total, exists(select 1 from store_settings where key='studio_planned_hold') as planned from products p where ${whereSql}`,
    values,
  );

  const productResult = await pool.query<ProductRow>(
    `
      select
        p.*,
        i.variants,coalesce(i.quantity, 0) as stock,
        ${imageFields},
        coalesce(
          (select array_agg(pc.color order by pc.sort_order) from product_colors pc where pc.product_id = p.id),
          '{}'::text[]
        ) as product_colors,
        coalesce(
          (select array_agg(po.occasion order by po.sort_order) from product_occasions po where po.product_id = p.id),
          '{}'::text[]
        ) as product_occasions,
        coalesce(
          (select array_agg(pt.tag order by pt.sort_order) from product_tags pt where pt.product_id = p.id),
          '{}'::text[]
        ) as product_tags
      from products p
      left join available_inventory i on i.product_id = p.id
      where ${whereSql}
      order by ${sortSql(filters.sort)}
      limit $${values.length + 1}
      offset $${values.length + 2}
    `,
    [...values, limit, offset],
  );

  const optionValues = await listProductOptionValues();

  return {
    items: productResult.rows.map(mapProduct),
    meta: {
      planned: countResult.rows[0].planned,
      total: Number(countResult.rows[0]?.total ?? 0),
      limit,
      offset,
      ...optionValues,
    },
  };
}

export async function getProductBySlugFromDatabase(slug: string): Promise<Product | undefined> {
  const pool = getPool();
  const result = await pool.query<ProductRow>(
    `
      select
        p.*,
        i.variants,coalesce(i.quantity, 0) as stock,
        ${imageFields},
        coalesce((select array_agg(pc.color order by pc.sort_order) from product_colors pc where pc.product_id = p.id), '{}'::text[]) as product_colors,
        coalesce((select array_agg(po.occasion order by po.sort_order) from product_occasions po where po.product_id = p.id), '{}'::text[]) as product_occasions,
        coalesce((select array_agg(pt.tag order by pt.sort_order) from product_tags pt where pt.product_id = p.id), '{}'::text[]) as product_tags
      from products p
      left join available_inventory i on i.product_id = p.id
      where p.active = true and p.status = 'published' and (p.slug = $1 or exists (
        select 1 from product_urls u where u.slug = $1 and u.product_id = p.id and u.was_public
      ))
      limit 1
    `,
    [slug],
  );

  return result.rows[0] ? mapProduct(result.rows[0]) : undefined;
}

export async function getProductByIdFromDatabase(id: string, options: { includeDrafts?: boolean } = {}): Promise<Product | undefined> {
  const pool = getPool();
  const statusSql = options.includeDrafts ? "" : "and p.status = 'published'";
  const result = await pool.query<ProductRow>(
    `
      select
        p.*,
        ${options.includeDrafts ? previousUrls : ""}
        ${options.includeDrafts ? "i.updated_at::text as stock_version," : ""}
        i.variants,coalesce(i.quantity, 0) as stock,
        ${imageFields},
        coalesce((select array_agg(pc.color order by pc.sort_order) from product_colors pc where pc.product_id = p.id), '{}'::text[]) as product_colors,
        coalesce((select array_agg(po.occasion order by po.sort_order) from product_occasions po where po.product_id = p.id), '{}'::text[]) as product_occasions,
        coalesce((select array_agg(pt.tag order by pt.sort_order) from product_tags pt where pt.product_id = p.id), '{}'::text[]) as product_tags
      from products p
      left join ${options.includeDrafts ? "inventory":"available_inventory"} i on i.product_id = p.id
      where p.active = true ${statusSql} and p.id = $1
      limit 1
    `,
    [id],
  );

  if (!result.rows[0]) return undefined;
  return options.includeDrafts ? mapAdminProduct(result.rows[0]) : mapProduct(result.rows[0]);
}

export async function listAdminProductsFromDatabase(archived = false): Promise<Product[]> {
  const pool = getPool();
  const result = await pool.query<ProductRow>(
    `
      select
        p.*,
        ${previousUrls}
        i.updated_at::text as stock_version,
        i.variants,coalesce(i.quantity, 0) as stock,
        ${imageFields},
        coalesce((select array_agg(pc.color order by pc.sort_order) from product_colors pc where pc.product_id = p.id), '{}'::text[]) as product_colors,
        coalesce((select array_agg(po.occasion order by po.sort_order) from product_occasions po where po.product_id = p.id), '{}'::text[]) as product_occasions,
        coalesce((select array_agg(pt.tag order by pt.sort_order) from product_tags pt where pt.product_id = p.id), '{}'::text[]) as product_tags
      from products p
      left join inventory i on i.product_id = p.id
      where p.active = $1
      order by p.updated_at desc, p.created_at desc
    `,
    [!archived],
  );

  return result.rows.map(mapAdminProduct);
}

export async function listCollectionsFromDatabase(archived = false): Promise<Collection[]> {
  const pool = getPool();
  const result = await pool.query<CollectionRow>(
    `
      select id, title, description, image_url, cta
      from collections
      where active = $1
      order by sort_order asc, title asc
    `,
    [!archived],
  );

  return result.rows.map(mapCollection);
}
