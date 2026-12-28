create table if not exists shop_notices (
 id uuid primary key default gen_random_uuid(),
 topic text not null, recipient text not null,
 product_id text references products(id) on delete cascade,
 color text, subject text, message text,
 created_at timestamptz not null default now(),
 retry_at timestamptz not null default now(),
 sent_at timestamptz,
 unique(topic,recipient)
);
alter table shop_notices add column if not exists collection text;
create table if not exists shop_activity (
 day date not null default current_date, event text not null, events bigint not null default 1, primary key(day,event)
);
create or replace function record_signup() returns trigger language plpgsql as $$
begin
 if new.topic='launch' or new.collection is not null then
   insert into shop_activity(event) values('launch') on conflict(day,event) do update set events=shop_activity.events+1;
 end if;
 return new;
end $$;
drop trigger if exists count_signups on shop_notices;
create trigger count_signups after insert on shop_notices for each row execute function record_signup();
create index if not exists pending_notices on shop_notices(retry_at) where sent_at is null;
