#!/bin/sh
# Runs inside the "backup" container. "daily" keeps running and saves a copy every night at 2 AM; anything else saves one now.
set -eu

save() {
  name="mmrc-cafe-$(TZ=IST-5:30 date +%Y-%m-%d-%H%M%S).dump"
  rm -f /backups/*.part
  # Written under another name first, so a half-finished file is never mistaken for a backup.
  pg_dump --format=custom --file="/backups/$name.part" || return 1
  pg_restore --list "/backups/$name.part" >/dev/null || return 1
  mv "/backups/$name.part" "/backups/$name" || return 1
  # Old copies go only after a new one is safe.
  find /backups -maxdepth 1 -name 'mmrc-cafe-*.dump' -mtime "+${KEEP_DAYS:-35}" -delete
  echo "Saved $name"
}

if [ "${1:-now}" != daily ]; then
  save
  exit
fi

# After a restart, catch up if the last copy is older than a day.
[ -n "$(find /backups -maxdepth 1 -name 'mmrc-cafe-*.dump' -mmin -1440)" ] || save || echo "BACKUP FAILED" >&2
while true; do
  seconds_today=$((($(date +%s) + 19800) % 86400)) # in India
  sleep $(((7200 - seconds_today + 86399) % 86400 + 1))
  save || echo "BACKUP FAILED" >&2
done
