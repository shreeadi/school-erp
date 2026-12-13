#!/bin/sh
# Demo container entrypoint: prepare the database, migrate, seed, then run API + web.
set -e
cd /app
export API_PORT=4000 ENABLE_JOBS=false STORAGE_DRIVER="${STORAGE_DRIVER:-local}" STORAGE_DIR=/app/storage

# MIGRATION_DATABASE_URL is the database owner (from render.yaml). bootstrap.mjs creates the
# restricted erp_app runtime role when it can and prints the URL the API should use.
DATABASE_URL="$(node bootstrap.mjs)"
export DATABASE_URL

echo "Applying migrations"
(cd api && node node_modules/prisma/build/index.js migrate deploy)

if [ "${SEED_DEMO:-true}" = "true" ]; then
  echo "Loading demo data (existing schools are skipped)"
  (cd api && node --enable-source-maps dist/prisma/seed.js)
fi

export CORS_ORIGINS="${CORS_ORIGINS:-${RENDER_EXTERNAL_URL:-http://localhost:${PORT:-10000}}}"

(cd api && node --enable-source-maps dist/src/main.js) &
API_PID=$!

# Wait for the API before taking traffic.
i=0
until node -e "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; do
  i=$((i+1)); [ "$i" -gt 60 ] && { echo "API did not start"; exit 1; }
  kill -0 "$API_PID" 2>/dev/null || { echo "API exited"; exit 1; }
  sleep 1
done

cd web
PORT="${PORT:-10000}" node apps/web/server.js &
WEB_PID=$!

# Stop the container if either process dies, so the host restarts it.
while kill -0 "$API_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do sleep 5; done
echo "A process exited; stopping"
kill "$API_PID" "$WEB_PID" 2>/dev/null || true
exit 1
