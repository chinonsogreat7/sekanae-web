alter table products add column if not exists seo_title text;
alter table products add column if not exists meta_description text;

-- A single unique namespace for current URLs and previously public links.
-- Never turn a discarded draft name into a publicly resolvable alias.
create table if not exists product_urls (
  slug text primary key,
  product_id text not null references products(id) on delete cascade,
  was_public boolean not null
);
create index if not exists product_urls_product_idx on product_urls(product_id);

-- The old editor stored the product name on every image. Treat these
-- generated values as fallbacks only on the first backfill. Later runs
-- must keep a deliberately entered description even if it equals the name.
with initial_urls as (
  insert into product_urls (slug, product_id, was_public)
  select slug, id, status = 'published' from products
  on conflict (slug) do nothing
  returning product_id
)
update product_images pi set alt = ''
from products p join initial_urls u on u.product_id = p.id
where pi.product_id = p.id and pi.alt = p.name;

create or replace function maintain_product_urls() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.slug <> new.slug then
    delete from product_urls where product_id = new.id and slug = old.slug and not was_public;
  end if;

  insert into product_urls (slug, product_id, was_public)
  values (new.slug, new.id, new.status = 'published')
  on conflict (slug) do update
    set was_public = product_urls.was_public or excluded.was_public
    where product_urls.product_id = excluded.product_id;
  if not found then
    raise unique_violation using constraint = 'product_urls_pkey', message = 'Product URL already reserved';
  end if;
  return new;
end;
$$;

create or replace trigger products_maintain_urls
after insert or update of slug, status on products
for each row execute function maintain_product_urls();
