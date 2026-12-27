alter table admin_sessions
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists mfa_verified boolean not null default false;
create unique index if not exists studio_session_id on admin_sessions(id);
create index if not exists studio_session_email on admin_sessions(lower(email));

create table if not exists studio_accounts (
  id uuid primary key default gen_random_uuid(),
  email text unique not null check(email=lower(email)),
  role text not null check(role in ('owner','catalog','fulfillment','support')),
  enabled boolean not null default true,
  password_hash text,
  activation_expires timestamptz,
  mfa_secret text,
  mfa_pending text,
  pending_session uuid,
  pending_until timestamptz,
  last_step bigint not null default 0,
  attempts integer not null default 0,
  window_start timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- One stable reference for registered customers, guests and newsletter contacts.
create table if not exists studio_customer_ids (
  id uuid primary key default gen_random_uuid(),
  email text unique not null
);
create or replace function studio_customer_reference() returns trigger language plpgsql as $$
begin
  if tg_table_name='orders' then
    insert into studio_customer_ids(email) values(lower(new.customer_email)) on conflict do nothing;
  else
    insert into studio_customer_ids(email) values(lower(new.email)) on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists studio_customer_order on orders;
create trigger studio_customer_order after insert or update of customer_email on orders
  for each row execute function studio_customer_reference();
drop trigger if exists studio_customer_profile on customer_profiles;
create trigger studio_customer_profile after insert or update of email on customer_profiles
  for each row execute function studio_customer_reference();
drop trigger if exists studio_customer_newsletter on newsletter_subscribers;
create trigger studio_customer_newsletter after insert or update of email on newsletter_subscribers
  for each row execute function studio_customer_reference();
insert into studio_customer_ids(email)
  select lower(customer_email) from orders union
  select lower(email) from customer_profiles union
  select lower(email) from newsletter_subscribers
  on conflict do nothing;
