#!/bin/sh
# Choose migration strategy based on the configured database mode.
# - Built-in database: wait for postgres, then let Prisma deploy migrations.
# - External database: wait for the external DB port, skip auto-migration;
#   the admin must run "初始化表结构" from the Web console first.
set -eu

CONFIG_PATH="${DATABASE_CONFIG_PATH:-/app/config/database.json}"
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

# Wait for the target database TCP port to be reachable (max 60s).
wait_for_db() {
  node -e '
    const net = require("net");
    const host = process.argv[1];
    const port = Number(process.argv[2]);
    let attempt = 0;
    const tryConnect = () => {
      const socket = net.createConnection({ host, port });
      const fail = () => {
        socket.destroy();
        attempt += 1;
        if (attempt >= 60) {
          console.error(`[start-backend] database ${host}:${port} not reachable after 60s`);
          process.exit(1);
        }
        setTimeout(tryConnect, 1000);
      };
      socket.setTimeout(1500);
      socket.once("connect", () => { socket.destroy(); process.exit(0); });
      socket.once("error", fail);
      socket.once("timeout", fail);
    };
    tryConnect();
  ' "$1" "$2"
}

if [ "$MODE" = "external" ]; then
  DB_HOST=$(node -e '
    try {
      const fs = require("fs");
      const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      process.stdout.write((data.external && data.external.host) || "127.0.0.1");
    } catch (e) {
      process.stdout.write("127.0.0.1");
    }
  ' "$CONFIG_PATH")
  DB_PORT=$(node -e '
    try {
      const fs = require("fs");
      const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      process.stdout.write(String((data.external && data.external.port) || 5432));
    } catch (e) {
      process.stdout.write("5432");
    }
  ' "$CONFIG_PATH")
  echo "[start-backend] external database mode: waiting for ${DB_HOST}:${DB_PORT}"
  wait_for_db "$DB_HOST" "$DB_PORT"
  echo "[start-backend] external database reachable; skipping built-in migration"
  exec npm run start
fi

echo "[start-backend] built-in database mode: waiting for postgres:5432"
wait_for_db "postgres" "5432"
echo "[start-backend] built-in database ready: deploying Prisma migrations"
npx prisma migrate deploy
exec npm run start
