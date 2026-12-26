alter table orders add column if not exists checkout_key uuid;
alter table orders add column if not exists checkout_fingerprint text;
create unique index if not exists orders_checkout_key_idx on orders(checkout_key);
