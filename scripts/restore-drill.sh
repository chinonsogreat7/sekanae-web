#!/usr/bin/env bash
# Restore only into a new, isolated loopback database. Never connect a web service.
set -euo pipefail
umask 077
if [[ -z "${RESTORE_ARCHIVE:-}" ]]; then
  : "${DATABASE_URL:?source URL required}"
else
  [[ -f "$RESTORE_ARCHIVE" && -r "$RESTORE_ARCHIVE" ]] || { echo 'Archive is not readable' >&2; exit 1; }
fi
: "${PGUSER:?local database user required}"
[[ "${PGHOST:-}" == "127.0.0.1" && -z "${PGHOSTADDR:-}${PGSERVICE:-}" ]] || {
  echo "Restore target must be loopback with no address or service override" >&2; exit 1;
}
# Use the service's matching client tools in Actions. Only pass libpq settings
# into the container. The archive stays on the runner and is never logged.
pg_tool() {
  if [[ -n "${PG_CONTAINER:-}" ]]; then
    docker exec -i -e PGHOST -e PGPORT -e PGDATABASE -e PGUSER -e PGPASSWORD \
      -e PGSSLMODE -e PGSSLROOTCERT -e PGCONNECT_TIMEOUT "$PG_CONTAINER" "$@"
  else
    "$@"
  fi
}
export PGCONNECT_TIMEOUT=15
work=$(mktemp -d)
db="restore_check_${RANDOM}_$$"
created=false
cleanup() {
  rm -f "$work/source.dump"
  rmdir "$work"
  if [[ "$created" == true ]]; then pg_tool dropdb "$db"; fi
}
trap cleanup EXIT
archive="${RESTORE_ARCHIVE:-$work/source.dump}"
if [[ -z "${RESTORE_ARCHIVE:-}" ]]; then
  node scripts/dump-source.mjs > "$archive" || { echo "Database export failed" >&2; exit 1; }
fi
unset DATABASE_URL
pg_tool createdb "$db"
created=true
pg_tool pg_restore --exit-on-error --no-owner --no-privileges --dbname="$db" < "$archive" 2>/dev/null || {
  echo "Restore failed. Check the source version, archive and schema privately." >&2; exit 1;
}
# Validate the restored schema and cross-table invariants without printing customer data.
pg_tool psql -X -v ON_ERROR_STOP=1 -d "$db" <<'SQL'
do $$
begin
  if exists(select 1 from products p left join inventory i on i.product_id=p.id
            where p.active and (i.product_id is null or i.quantity < 0))
    or exists(select sku from products where sku is not null group by sku having count(*) > 1)
    or exists(select 1 from available_inventory where quantity < 0)
    or exists(select 1 from orders where refunded_cents < 0 or refunded_cents > total_cents)
    or exists(select 1 from order_items i left join orders o on i.order_id=o.id where o.id is null)
  then raise exception 'Restored inventory or order consistency check failed'; end if;
  perform 1 from shop_notices limit 1;
  perform provider_message_id from email_events limit 1;
  perform outcome from studio_email_delivery limit 1;
  perform extra_payment_reference from payment_events limit 1;
  perform 1 from shipping_rates limit 1;
  perform 1 from studio_passkeys limit 1;
end $$;
SQL
echo 'Restore drill passed'
# Optional off-site copy. Only store a dump after successfully restoring it.
if [[ -z "${RESTORE_ARCHIVE:-}" && -n "${BACKUP_BUCKET:-}" ]]; then
  : "${BACKUP_KMS_KEY:?a customer managed key is required}"
  key="sekanae/$(date -u +%Y/%m/%d/%H%M%S).dump"
  aws s3 cp "$work/source.dump" "s3://$BACKUP_BUCKET/$key" --sse aws:kms --sse-kms-key-id "$BACKUP_KMS_KEY" --only-show-errors
  echo "Encrypted off-site upload completed"
else
  echo "Restore only. No off-site copy created."
fi
