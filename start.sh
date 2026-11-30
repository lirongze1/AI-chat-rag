#!/bin/sh
# One-command launcher that respects the Web-configured database mode.
# - Built-in database: start all services including PostgreSQL.
# - External database: skip the built-in PostgreSQL container.
set -eu

CONFIG_PATH="${DATABASE_CONFIG_PATH:-./config/database.json}"
MODE="internal"

if [ -f "$CONFIG_PATH" ]; then
  MODE=$(node -e '
    try {
      const fs = require("fs");
      const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      process.stdout.write(data.mode === "external" ? "external" : "internal");
    } catch (e) {
      process.stdout.write("internal");
    }
  ' "$CONFIG_PATH")
fi

# Allow callers to pass extra compose arguments, e.g. ./start.sh down
ACTION="${1:-up}"
if [ "$#" -gt 0 ]; then
  shift
fi

if [ "$MODE" = "external" ] && [ "$ACTION" = "up" ]; then
  echo "[start] external database mode: built-in PostgreSQL will not be started"
  exec docker compose -f docker-compose.yml -f docker-compose.external.yml up -d --build "$@"
fi

if [ "$ACTION" = "up" ]; then
  echo "[start] built-in database mode: starting all services"
  exec docker compose -f docker-compose.yml up -d --build "$@"
fi

exec docker compose -f docker-compose.yml "$ACTION" "$@"
