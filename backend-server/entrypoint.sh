#!/bin/sh
# Auto-generate shared secrets on first start and persist them in a volume.
# Explicit environment variables always take precedence over generated ones.
set -eu

SECRET_DIR="${SECRET_DIR:-/app/secrets}"
mkdir -p "$SECRET_DIR"
chmod 700 "$SECRET_DIR"

generate_secret() {
  # node is guaranteed to exist in this image
  node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))'
}

if [ -z "${JWT_SECRET:-}" ]; then
  if [ ! -s "$SECRET_DIR/jwt_secret" ]; then
    generate_secret > "$SECRET_DIR/jwt_secret"
    chmod 600 "$SECRET_DIR/jwt_secret"
    echo "[entrypoint] generated JWT_SECRET (persisted in /app/secrets/jwt_secret)"
  fi
  JWT_SECRET="$(cat "$SECRET_DIR/jwt_secret")"
  export JWT_SECRET
fi

if [ -z "${AI_SERVICE_SHARED_SECRET:-}" ]; then
  if [ ! -s "$SECRET_DIR/ai_shared_secret" ]; then
    generate_secret > "$SECRET_DIR/ai_shared_secret"
    chmod 600 "$SECRET_DIR/ai_shared_secret"
    echo "[entrypoint] generated AI_SERVICE_SHARED_SECRET (persisted in /app/secrets/ai_shared_secret)"
  fi
  AI_SERVICE_SHARED_SECRET="$(cat "$SECRET_DIR/ai_shared_secret")"
  export AI_SERVICE_SHARED_SECRET
fi

exec "$@"
