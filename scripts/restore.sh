#!/bin/sh
# Runs inside the "backup" container: restore.sh <backup file name> <new database name>
# It always restores into a new database, so the current one is never touched.
set -eu
file="/backups/${1:?Give the backup file name}"
database="${2:?Give a name for the new database}"
[ -f "$file" ] || { echo "There is no $file" >&2; exit 1; }
createdb "$database"
if ! pg_restore --exit-on-error --single-transaction --no-owner --dbname="$database" "$file"; then
  dropdb "$database"
  echo "The restore failed. Nothing was changed." >&2
  exit 1
fi
echo "Restored $1 into the new database $database"
