-- Keep checkout notes separate from new private staff notes.
alter table orders
  add column if not exists admin_notes text,
  add column if not exists revision integer not null default 1,
  add column if not exists stripe_intent text,
  add column if not exists refunded_cents integer not null default 0 check (refunded_cents between 0 and total_cents),
  add column if not exists refund_state text check (refund_state in ('pending','failed','partial','succeeded'));

create unique index if not exists orders_stripe_intent on orders(stripe_intent) where stripe_intent is not null;

-- Every writer, including Stripe webhooks, invalidates stale Studio forms.
create or replace function studio_advance_revision() returns trigger language plpgsql as $$
begin
  new.revision := old.revision + 1;
  return new;
end $$;
drop trigger if exists studio_order_revision on orders;
create trigger studio_order_revision before update on orders
  for each row execute function studio_advance_revision();

create or replace view studio_paid_totals as
  select lower(customer_email) as email, currency,
    sum(total_cents - refunded_cents) as net_cents
  from orders where payment_status = 'paid'
  group by lower(customer_email), currency;
