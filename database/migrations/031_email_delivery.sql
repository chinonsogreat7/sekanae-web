-- A delivery notification can arrive before the sending process saves its
-- response. Correlate on read so neither arrival order loses the outcome.
create table if not exists resend_delivery_events (
  event_id text primary key,
  message_id text not null,
  outcome text not null check (outcome in
    ('delivered','delivery_delayed','bounced','complained','failed','suppressed')),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now()
);
create index if not exists resend_delivery_message_idx
  on resend_delivery_events (message_id, occurred_at desc);

-- A late delay cannot undo a final outcome. Break time ties in favour of
-- the more actionable result. Keep the original send status intact.
create or replace view studio_email_delivery as
select e.id, e.order_id, e.template, e.created_at, e.status, e.recipient,
  nullif(trim(e.provider_message_id), '') is not null as provider_id_present,
  d.outcome, d.occurred_at
from email_events e
left join lateral (
  select outcome, occurred_at from resend_delivery_events
  where message_id=e.provider_message_id and e.status='sent'
  order by (outcome='complained') desc, (outcome='delivery_delayed') asc,
    occurred_at desc, (outcome='delivered') asc, event_id desc
  limit 1
) d on true
where e.provider='resend';
