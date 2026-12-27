create table if not exists product_reviews (
 id uuid primary key default gen_random_uuid(), product_id text not null references products(id) on delete cascade,
 email text not null, stars integer not null check(stars between 1 and 5), body text not null,
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 created_at timestamptz not null default now(), unique(product_id,email)
);
create table if not exists shipping_rates(
 country text primary key, amount_cents int not null check(amount_cents>=0),
 min_days int not null check(min_days>0), max_days int not null check(max_days>=min_days)
);
alter table orders add column if not exists carrier text, add column if not exists tracking text;
create table if not exists shop_returns(
 item_id text primary key references order_items(id) on delete cascade,
 reason text not null, status text not null default 'requested' check(status in ('requested','approved','declined','received')),
 created_at timestamptz not null default now()
);
