#!/bin/sh
# Use Node inside the running dashboard, including on hosts without Node.js.
set -eu
cd "$(dirname "$0")/.."

usage() {
  printf '%s\n' 'Usage: sh scripts/check-install.sh [--demo]' >&2
  exit 2
}
[ "$#" -le 1 ] || usage
case "${1:-}" in
  '') mode=live; dashboard=web; services='db web collector' ;;
  --demo) mode=demo; dashboard=demo; services=demo ;;
  *) usage ;;
esac
compose() {
  if [ "$mode" = demo ]; then
    docker compose -f compose.demo.yaml "$@"
  else
    docker compose "$@"
  fi
}

compose config --quiet
running=$(compose ps --status running --services)
for service in $services; do
  if ! printf '%s\n' "$running" | grep -Fxq "$service"; then
    printf '%s is not running. Check service status and logs in INSTALL.md.\n' "$service" >&2
    exit 1
  fi
done

# Read the test from this checkout. Only the internal loopback port is used.
compose exec -T "$dashboard" node --input-type=module - "$mode" < tests/local-release.mjs
if [ "$mode" = live ]; then
  printf '%s\n' 'Check extension authorization in Roon and import progress in Listening Console.'
fi
