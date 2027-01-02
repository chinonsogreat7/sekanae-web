-- Existing unsubscribe tokens are not consent. Only an explicit account choice enables reminders.
alter table cart_reminder_suppressions add column if not exists opted_in_at timestamptz;
