#!/bin/sh
# Generate a private Compose configuration without contacting the Roon Server.
set -eu
cd "$(dirname "$0")/.."
umask 077
if [ -e .env ] || [ -L .env ]; then
  printf '%s\n' 'Keeping your existing .env. Edit that file to change settings.'
  exit 0
fi
if ! command -v openssl >/dev/null 2>&1; then
  printf '%s\n' 'Install OpenSSL to generate a database password, or follow the manual setup in INSTALL.md.' >&2
  exit 1
fi

host=${ROON_HOST:-}
zone=${LISTENING_TIMEZONE:-}
if [ -z "$host" ]; then
  printf '%s' 'Roon Server hostname or IPv4 address > '
  IFS= read -r host || exit 1
fi
case "$host" in
  ''|*[!a-zA-Z0-9._-]*|[-.]*|*..*|*[-.]|localhost|127.*|0.0.0.0)
    printf '%s\n' 'Enter the server’s network hostname or IPv4 address without a scheme, port or path. Use its LAN address even when running on the same host.' >&2
    exit 1 ;;
esac
if [ -z "$zone" ]; then
  printf '%s' 'IANA listening time zone [UTC] > '
  IFS= read -r zone || zone=UTC
  zone=${zone:-UTC}
fi
case "$zone" in
  /*|*..*|*//*|*/|*[!a-zA-Z0-9_+/-]*)
    printf '%s\n' 'Invalid time zone. Use an IANA name such as Asia/Tokyo.' >&2
    exit 1 ;;
esac
if [ "$zone" != UTC ] && [ -d /usr/share/zoneinfo ] && [ ! -f "/usr/share/zoneinfo/$zone" ]; then
  printf '%s\n' 'Unknown time zone. Use an IANA name such as Asia/Tokyo.' >&2
  exit 1
fi
password=$(openssl rand -hex 32)
[ "${#password}" -eq 64 ] || exit 1
# Noclobber also protects a configuration created while a prompt was open.
set -C
cat > .env <<EOF
ROON_HOST=$host
ROON_PORT=9330
ROON_CORE_ID=
LISTENING_TIMEZONE=$zone
DB_PASSWORD=$password
WEB_BIND=127.0.0.1
WEB_PORT=3120
EOF
printf '%s\n' 'Created .env. Keep it private and backed up.' 'Next, run docker compose up -d --build'
