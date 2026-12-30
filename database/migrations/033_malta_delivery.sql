-- Startup replays migrations. Preserve any subsequent fee or transit edits in Studio.
insert into shipping_rates(country, amount_cents, min_days, max_days)
values ('MT', 450, 2, 3)
on conflict (country) do nothing;
