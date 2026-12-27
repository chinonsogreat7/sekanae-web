create table if not exists studio_passkeys (
 id text primary key, account_id uuid not null references studio_accounts(id) on delete cascade,
 public_key bytea not null, counter bigint not null, label text not null,
 created_at timestamptz not null default now(), used_at timestamptz
);
create index if not exists account_keys on studio_passkeys(account_id);
create table if not exists studio_key_challenges (
 id uuid primary key default gen_random_uuid(), account_id uuid not null references studio_accounts(id) on delete cascade,
 purpose text not null check(purpose in ('enroll','login')), session_id uuid references admin_sessions(id) on delete cascade,
 challenge text not null, expires_at timestamptz not null default now()+interval '3 minutes',
 unique(account_id,purpose)
);
