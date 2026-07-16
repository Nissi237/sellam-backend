-- DANGER: destroys all data in these tables.
-- Run this only when you want a clean slate, then re-apply schema.sql:
--   psql "$DATABASE_URL" -f src/db/reset.sql
--   psql "$DATABASE_URL" -f src/db/schema.sql

DROP TABLE IF EXISTS corporate_profiles CASCADE;
DROP TABLE IF EXISTS seller_profiles CASCADE;
DROP TABLE IF EXISTS users CASCADE;
