create table if not exists product_views (
 day date not null default current_date, product_id text references products(id) on delete cascade,
 views bigint not null default 1, primary key(day,product_id)
);
alter table order_items add column if not exists sale_collection text, add column if not exists unit_cost_cents integer;
create or replace function snapshot_product() returns trigger language plpgsql as $$
begin
 select p.collection,
   case when o.currency='EUR' then p.cost_cents
        when p.price_cents>0 then round(p.cost_cents::numeric*new.unit_price_cents/p.price_cents)::integer end
 into new.sale_collection,new.unit_cost_cents
 from products p join orders o on o.id=new.order_id where p.id=new.product_id;
 return new;
end $$;
drop trigger if exists order_product_snapshot on order_items;
create trigger order_product_snapshot before insert on order_items for each row execute function snapshot_product();
