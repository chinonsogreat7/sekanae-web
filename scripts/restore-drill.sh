#!/usr/bin/env bash
# Restore only into a new, isolated loopback database. Never connect a web service.
set -euo pipefail
umask 077
: "${DATABASE_URL:?source URL required}"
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
pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-privileges --file="$work/source.dump" 2>/dev/null || { echo "Database export failed" >&2; exit 1; }
pg_restore --exit-on-error --no-owner --no-privileges --dbname="$db" "$work/source.dump"
psql -X -v ON_ERROR_STOP=1 -d "$db" -c "select count(*) from orders; select count(*) from inventory; select count(*) from shop_notices;"
echo 'Restore drill passed'
# Optional off-site copy. Only store a dump after successfully restoring it.
if [[ -n "${BACKUP_BUCKET:-}" ]]; then
  : "${BACKUP_KMS_KEY:?a customer managed key is required}"
  key="sekanae/$(date -u +%Y/%m/%d/%H%M%S).dump"
  aws s3 cp "$work/source.dump" "s3://$BACKUP_BUCKET/$key" --sse aws:kms --sse-kms-key-id "$BACKUP_KMS_KEY" --only-show-errors
fi
