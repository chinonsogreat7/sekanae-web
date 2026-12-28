-- Preserve the reviewed quote while identifying exact retries during an active hold.
alter table orders add column if not exists checkout_request_hash text;

-- Different event IDs can report the same additional payment. Alert once per payment.
alter table payment_events add column if not exists extra_payment_reference text;
create unique index if not exists payment_events_extra_payment
  on payment_events(order_id, extra_payment_reference) where extra_payment_reference is not null;
