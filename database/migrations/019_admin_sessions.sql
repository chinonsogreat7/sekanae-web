create table if not exists admin_sessions (
  token_hash text primary key,
  email text not null,
  expires_at timestamptz not null
);
create index if not exists admin_sessions_expiry on admin_sessions(expires_at);
