alter table inventory add column if not exists variants jsonb;
alter table products add column if not exists cost_cents integer check(cost_cents>=0);
create table if not exists inventory_holds(
 order_id text references orders(id) on delete cascade, product_id text references products(id) on delete restrict,
 color text not null, quantity int not null check(quantity>0), expires_at timestamptz not null,
 attempt text not null, primary key(order_id,product_id,color)
);
create index if not exists hold_inventory_idx on inventory_holds(product_id,expires_at);
create or replace view available_inventory as
 select i.product_id, greatest(0,i.quantity-coalesce((select sum(h.quantity) from inventory_holds h where h.product_id=i.product_id and expires_at>now()),0))::int as quantity,
 (select jsonb_object_agg(v.key,greatest(0,v.value::int-coalesce((select sum(h.quantity) from inventory_holds h where h.product_id=i.product_id and h.color=v.key and h.expires_at>now()),0))) from jsonb_each_text(i.variants) v) as variants
 from inventory i;

-- All stock writers, including bulk imports, must preserve outstanding commitments.
create or replace function check_stock_edit() returns trigger language plpgsql as $$
begin
 if new.variants is not null and (
 (select sum(value::int) from jsonb_each_text(new.variants)) is distinct from new.quantity::bigint or
 exists(select from jsonb_each_text(new.variants) v where v.value::int<0 or not exists(select from product_colors where product_id=new.product_id and color=v.key)) or
 exists(select from product_colors where product_id=new.product_id and not(new.variants ? color))
 ) then raise exception 'Update colour allocations in Studio first'; end if;
 if new.quantity < (select sum(quantity) from inventory_holds where product_id=new.product_id and expires_at>now())
 or exists(select color from inventory_holds where product_id=new.product_id and expires_at>now() and new.variants is not null group by color having sum(quantity)>coalesce((new.variants->>color)::int,0))
 then raise exception 'Stock is reserved'; end if;
 return new;
end $$;
drop trigger if exists guard_inventory_edit on inventory;
create trigger guard_inventory_edit before update on inventory for each row execute function check_stock_edit();

create table if not exists payment_issues(
 order_id text primary key references orders(id) on delete cascade,
 detected_at timestamptz not null default now(), resolved_at timestamptz
);
