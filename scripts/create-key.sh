#!/bin/sh
# For Linux Compose hosts without Node.js. Run from the project directory.
set -eu
umask 077
test -f compose.yaml
if [ -e data/chat.db ] && [ "$(head -c 15 data/chat.db)" != 'SQLite format 3' ]; then
  echo 'Already encrypted or invalid. Restore the original key.' >&2
  exit 1
fi
mkdir -p secrets
chmod 700 secrets
if [ -e secrets/sqlite.key ] || [ -L secrets/sqlite.key ]; then
  echo 'Key already exists. Keep the original file.' >&2
  exit 1
fi
set -C
head -c 32 /dev/urandom > secrets/sqlite.key
test "$(wc -c < secrets/sqlite.key)" -eq 32
chmod 400 secrets/sqlite.key
echo 'SQLite key created. Back it up separately from the database.'
