#!/bin/sh
set -eu
umask 077
if [ "$(id -u)" = 0 ] || [ "$(id -g)" = 0 ]; then
  echo "Use a non-root UID and GID for chat." >&2
  exit 1
fi
if [ ! -w "${DATA_DIR:-/data}" ]; then
  echo "The chat user needs write access to ./data. Check CHAT_UID and CHAT_GID." >&2
  exit 1
fi
exec "$@"
