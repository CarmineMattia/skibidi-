-- Disposable roles and auth stubs for the checkout stash test.
-- Not a migration. The hosted projects already have anon, authenticated, auth.uid and auth.jwt.
CREATE SCHEMA IF NOT EXISTS auth;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('test.auth_uid', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN coalesce(current_setting('test.auth_email', true), '') = '' THEN '{}'::jsonb
    ELSE jsonb_build_object('email', current_setting('test.auth_email', true))
  END
$$;
