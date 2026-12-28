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
[[ "${PGHOST:-}" == "127.0.0.1" ]]
work=$(mktemp -d)
db="restore_check_${RANDOM}_$$"
createdb "$db"
cleanup() {
  dropdb "$db"
  rm -f "$work/source.dump"
  rmdir "$work"
}
trap cleanup EXIT
archive="${RESTORE_ARCHIVE:-$work/source.dump}"
if [[ -z "${RESTORE_ARCHIVE:-}" ]]; then
  pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-privileges --file="$archive" 2>/dev/null || { echo "Database export failed" >&2; exit 1; }
fi
pg_restore --exit-on-error --no-owner --no-privileges --dbname="$db" "$archive"
# Validate the restored schema and cross-table invariants without printing customer data.
psql -X -v ON_ERROR_STOP=1 -d "$db" <<'SQL'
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
  perform 1 from email_events limit 1;
  perform 1 from payment_events limit 1;
end $$;
SQL
echo 'Restore drill passed'
# Optional off-site copy. Only store a dump after successfully restoring it.
if [[ -z "${RESTORE_ARCHIVE:-}" && -n "${BACKUP_BUCKET:-}" ]]; then
  : "${BACKUP_KMS_KEY:?a customer managed key is required}"
  key="sekanae/$(date -u +%Y/%m/%d/%H%M%S).dump"
  aws s3 cp "$work/source.dump" "s3://$BACKUP_BUCKET/$key" --sse aws:kms --sse-kms-key-id "$BACKUP_KMS_KEY" --only-show-errors
fi
