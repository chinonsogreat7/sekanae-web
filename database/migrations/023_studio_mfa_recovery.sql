create table if not exists studio_recovery_codes (
  account_id uuid not null references studio_accounts(id) on delete cascade,
  code_hash text not null,
  primary key(account_id, code_hash)
);

-- A password and a single-use code can start replacement, never a Studio session.
create table if not exists studio_recovery_challenges (
  account_id uuid primary key references studio_accounts(id) on delete cascade,
  token_hash text not null,
  sealed_secret text not null,
  expires_at timestamptz not null
);

create table if not exists studio_trusted_devices (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references studio_accounts(id) on delete cascade,
  token_hash text unique not null,
  browser text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists studio_device_account on studio_trusted_devices(account_id);

alter table admin_sessions add column if not exists trusted_device_id uuid
  references studio_trusted_devices(id) on delete cascade;
create index if not exists studio_session_device on admin_sessions(trusted_device_id)
  where trusted_device_id is not null;
