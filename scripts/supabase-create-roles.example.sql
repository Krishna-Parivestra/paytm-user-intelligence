-- Run once in Supabase SQL Editor as the postgres role.
-- Replace both password placeholders with unique, long random passwords.
-- Store the matching connection strings in GitHub/Vercel environment secrets.

CREATE ROLE paytm_app
  LOGIN PASSWORD 'REPLACE_WITH_RANDOM_PAYTM_APP_PASSWORD'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

CREATE ROLE paytm_worker
  LOGIN PASSWORD 'REPLACE_WITH_RANDOM_PAYTM_WORKER_PASSWORD'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;
