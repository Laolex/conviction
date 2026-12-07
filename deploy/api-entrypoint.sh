#!/bin/sh
# Runs migrations as the migrator, sets the runtime role password, seeds curated authorities, then starts the API as conviction_app.
set -eu
until pg_isready -h postgres -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; do sleep 1; done
export DATABASE_URL="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}"
./node_modules/.bin/tsx src/migrate.ts
PGPASSWORD="$POSTGRES_PASSWORD" psql -q -v ON_ERROR_STOP=1 -h postgres -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v pw="$APP_DB_PASSWORD" -v b="$BUILDER_AUTHORITY" <<'SQL'
ALTER ROLE conviction_app PASSWORD :'pw';
INSERT INTO market_authorities(authority,label,status,note,added_by) VALUES
 (:'b','Conviction demo builder','curated','Team-controlled builder wallet. No markets until the team authorizes market creation.','deploy'),
 ('ECNYh6fyFrf2nLZZJ6pghhLdqqwdwGA8V19vSrAo4JTS','Existing Devnet creator (not Conviction)','curated','Third-party Devnet wallet whose markets are used for the research demo. Conviction does not control it or its resolutions.','deploy')
ON CONFLICT (authority) DO NOTHING;
SQL
export APP_DATABASE_URL="postgres://conviction_app:${APP_DB_PASSWORD}@postgres:5432/${POSTGRES_DB}"
unset DATABASE_URL POSTGRES_PASSWORD
exec ./node_modules/.bin/tsx src/server.ts
