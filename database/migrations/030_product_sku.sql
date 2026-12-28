-- Unassigned SKUs are NULL. Archived products keep their codes for restoration.
alter table products add column if not exists sku text
  check (sku collate "C" ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$');

create unique index if not exists products_sku_unique on products (sku)
  where sku is not null;
