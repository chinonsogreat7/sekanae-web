-- If another collection goes live, a later empty shop needs a fresh decision.
create or replace function studio_end_planned_hold() returns trigger language plpgsql as $$
begin
  delete from store_settings where key='studio_planned_hold';
  return new;
end $$;
drop trigger if exists studio_product_published on products;
create trigger studio_product_published after insert or update of active, status on products
  for each row when (new.active and new.status='published')
  execute function studio_end_planned_hold();
