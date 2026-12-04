-- Least privilege from the catalog read on 2026-12-04.
-- Do not apply to prod or staging until Carmine says so. Not applied by this file's author.
--
-- Catalog (prod zqubwvhstobaugifzoyb and staging hjhsbggagmbqtemxwyho), not PR #53:
--   * anon has no grants on orders / order_items. authenticated has orders arwd and
--     order_items SELECT+INSERT. Those stay. Order policies are not equivalent
--     duplicates (orders_insert is admin-only; "Anyone can create orders" is how a
--     customer inserts). They are left in place.
--   * get_order_tracking: EXECUTE for authenticated and service_role only.
--   * profiles: neither database grants INSERT or UPDATE to anon/authenticated.
--     Prod also has SELECT+DELETE; staging has SELECT only. This file does not
--     GRANT INSERT, UPDATE, or DELETE. Existing DELETE is left as it is.
--   * companies: anon and authenticated have SELECT+UPDATE, and companies_update
--     lets a pizzeria admin change every column, including anti-abuse limits.
--     The client only writes companies.settings (language, delivery fee, capacity,
--     alerts). authenticated keeps UPDATE on settings only. The six anti-abuse
--     columns are not grantable to that role. service_role is unchanged and can
--     still update them. A trigger blocks a JWT session that is not a platform
--     owner if those columns change anyway.
--   * products, categories, fiscal_retry_queue: anon and authenticated have full
--     DML. fiscal_audit_log: anon and authenticated have INSERT/UPDATE/SELECT
--     (staging also DELETE). RLS already limits rows. Grants are reduced to what
--     the policies use. anon keeps SELECT on the menu tables.
--   * Staging-only policies from 20260210152600 ("Anyone can view …" USING true,
--     admin writes that ignore company_id, and the same shape on the fiscal
--     tables) are dropped. Company-scoped write policies are created with
--     DROP POLICY IF EXISTS so prod, which already has them, is unchanged in
--     effect. products_select / categories_select are not replaced: anon already
--     sees only active rows of active companies, and a logged-in user of a
--     company still sees that company's inactive rows (order embeds, kitchen).
--   * Staging view public.current_user_context and is_admin(uuid) are locked
--     only when present. Prod has neither.
--   * anon/authenticated do not have MAINTAIN on existing public tables (prod
--     catalog, 2026-12-04). service_role still has it; this file does not touch
--     service_role. Default privileges for postgres in public still grant new
--     tables arwdm to anon/authenticated. Those defaults are revoked here.
--     supabase_admin defaults are unchanged unless the migration role is a
--     member of supabase_admin (it is not on hosted Supabase).
--   * commission_rates, commission_month_snapshots, platform_owners stay with
--     no anon/authenticated grants. Loyalty/Coin tables are not created and,
--     if already present, are not modified.
--
-- Idempotent. Safe where the staging-only policies, view, and is_admin(uuid)
-- are absent.

-- ---------------------------------------------------------------------------
-- 1. Staging-only policies that do not separate pizzerias
-- ---------------------------------------------------------------------------

DO $drop_loose$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT * FROM (VALUES
      ('products', 'Anyone can view products'),
      ('products', 'Admins can insert products'),
      ('products', 'Admins can update products'),
      ('products', 'Admins can delete products'),
      ('categories', 'Anyone can view categories'),
      ('categories', 'Admins can insert categories'),
      ('categories', 'Admins can update categories'),
      ('categories', 'Admins can delete categories'),
      ('fiscal_audit_log', 'Admins can view fiscal audit log'),
      ('fiscal_audit_log', 'Admins can manage fiscal audit log'),
      ('fiscal_retry_queue', 'Admins can view retry queue'),
      ('fiscal_retry_queue', 'Admins can manage retry queue')
    ) AS v(tbl, pol)
  LOOP
    IF to_regclass('public.' || p.tbl) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.pol, p.tbl);
    END IF;
  END LOOP;
END
$drop_loose$;

DO $company_writes$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL
     OR to_regprocedure('public.get_my_company_id()') IS NULL THEN
    RAISE EXCEPTION 'is_admin() and get_my_company_id() are required before replacing menu or fiscal policies';
  END IF;

  IF to_regclass('public.products') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS products_insert ON public.products';
    EXECUTE $q$
      CREATE POLICY products_insert ON public.products
        FOR INSERT
        WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
    EXECUTE 'DROP POLICY IF EXISTS products_update ON public.products';
    EXECUTE $q$
      CREATE POLICY products_update ON public.products
        FOR UPDATE
        USING (public.is_admin() AND company_id = public.get_my_company_id())
        WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
    EXECUTE 'DROP POLICY IF EXISTS products_delete ON public.products';
    EXECUTE $q$
      CREATE POLICY products_delete ON public.products
        FOR DELETE
        USING (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
  END IF;

  IF to_regclass('public.categories') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS categories_insert ON public.categories';
    EXECUTE $q$
      CREATE POLICY categories_insert ON public.categories
        FOR INSERT
        WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
    EXECUTE 'DROP POLICY IF EXISTS categories_update ON public.categories';
    EXECUTE $q$
      CREATE POLICY categories_update ON public.categories
        FOR UPDATE
        USING (public.is_admin() AND company_id = public.get_my_company_id())
        WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
    EXECUTE 'DROP POLICY IF EXISTS categories_delete ON public.categories';
    EXECUTE $q$
      CREATE POLICY categories_delete ON public.categories
        FOR DELETE
        USING (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
  END IF;

  IF to_regclass('public.fiscal_audit_log') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS fiscal_audit_select ON public.fiscal_audit_log';
    EXECUTE $q$
      CREATE POLICY fiscal_audit_select ON public.fiscal_audit_log
        FOR SELECT
        USING (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
    EXECUTE 'DROP POLICY IF EXISTS fiscal_audit_insert ON public.fiscal_audit_log';
    EXECUTE $q$
      CREATE POLICY fiscal_audit_insert ON public.fiscal_audit_log
        FOR INSERT
        WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
    EXECUTE 'DROP POLICY IF EXISTS fiscal_audit_update ON public.fiscal_audit_log';
    EXECUTE $q$
      CREATE POLICY fiscal_audit_update ON public.fiscal_audit_log
        FOR UPDATE
        USING (public.is_admin() AND company_id = public.get_my_company_id())
        WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
  END IF;

  IF to_regclass('public.fiscal_retry_queue') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS fiscal_retry_all ON public.fiscal_retry_queue';
    EXECUTE $q$
      CREATE POLICY fiscal_retry_all ON public.fiscal_retry_queue
        FOR ALL
        USING (public.is_admin() AND company_id = public.get_my_company_id())
        WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id())
    $q$;
  END IF;
END
$company_writes$;

-- ---------------------------------------------------------------------------
-- 2. companies: pizzeria admin cannot change anti-abuse limits
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.prevent_company_antiabuse_client_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_platform boolean := false;
BEGIN
  -- SQL editor, migrations, and service_role are not the pizzeria JWT.
  IF coalesce(auth.role(), '') NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  -- Authenticated platform owner keeps a path if a later grant restores
  -- table-level UPDATE. The column grants below do not give them those columns.
  IF to_regprocedure('public.is_platform_owner()') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(public.is_platform_owner(), false)' INTO v_platform;
    IF v_platform THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.max_order_total IS DISTINCT FROM OLD.max_order_total
     OR NEW.max_open_orders_per_user IS DISTINCT FROM OLD.max_open_orders_per_user
     OR NEW.order_rate_limit_count IS DISTINCT FROM OLD.order_rate_limit_count
     OR NEW.order_rate_limit_window IS DISTINCT FROM OLD.order_rate_limit_window
     OR NEW.no_show_block_threshold IS DISTINCT FROM OLD.no_show_block_threshold
     OR NEW.require_turnstile IS DISTINCT FROM OLD.require_turnstile
  THEN
    RAISE EXCEPTION 'Anti-abuse company limits cannot be changed by a pizzeria admin'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.prevent_company_antiabuse_client_update() FROM PUBLIC;
DO $company_limits$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.prevent_company_antiabuse_client_update() FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.prevent_company_antiabuse_client_update() FROM authenticated';
  END IF;

  IF to_regclass('public.companies') IS NULL THEN
    RAISE NOTICE 'public.companies missing; anti-abuse column grants skipped';
    RETURN;
  END IF;

  EXECUTE 'REVOKE ALL ON TABLE public.companies FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.companies FROM anon';
    EXECUTE 'GRANT SELECT ON TABLE public.companies TO anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.companies FROM authenticated';
    EXECUTE 'GRANT SELECT ON TABLE public.companies TO authenticated';
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'companies' AND column_name = 'settings'
    ) THEN
      EXECUTE 'GRANT UPDATE (settings) ON TABLE public.companies TO authenticated';
    ELSE
      RAISE NOTICE 'companies.settings missing; authenticated has no UPDATE';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'companies' AND column_name = 'max_order_total'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'companies' AND column_name = 'require_turnstile'
  ) THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_prevent_company_antiabuse_client_update ON public.companies';
    EXECUTE 'CREATE TRIGGER trg_prevent_company_antiabuse_client_update BEFORE UPDATE ON public.companies FOR EACH ROW EXECUTE FUNCTION public.prevent_company_antiabuse_client_update()';
  ELSE
    RAISE NOTICE 'anti-abuse columns missing; trigger not installed';
  END IF;
END
$company_limits$;

-- ---------------------------------------------------------------------------
-- 3. Table grants. profiles is never widened.
-- ---------------------------------------------------------------------------

DO $grants$
DECLARE
  r record;
  rel regclass;
  known text[] := ARRAY[
    'categories', 'products', 'companies', 'menu_pricing', 'orders', 'order_items', 'profiles',
    'customer_restrictions', 'order_no_shows', 'fiscal_audit_log', 'fiscal_retry_queue',
    'order_daily_counters', 'order_captcha_passes', 'order_receipt_claims',
    'commission_rates', 'commission_month_snapshots', 'platform_owners'
  ];
  has_anon boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon');
  has_auth boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
BEGIN
  -- profiles: revoke write privileges that must not exist. Do not revoke
  -- SELECT or DELETE, and do not grant anything.
  IF to_regclass('public.profiles') IS NOT NULL THEN
    EXECUTE 'REVOKE INSERT, UPDATE, TRUNCATE, TRIGGER, REFERENCES ON TABLE public.profiles FROM PUBLIC';
    IF has_anon THEN
      EXECUTE 'REVOKE INSERT, UPDATE, TRUNCATE, TRIGGER, REFERENCES ON TABLE public.profiles FROM anon';
    END IF;
    IF has_auth THEN
      EXECUTE 'REVOKE INSERT, UPDATE, TRUNCATE, TRIGGER, REFERENCES ON TABLE public.profiles FROM authenticated';
    END IF;
    IF current_setting('server_version_num')::int >= 170000 THEN
      EXECUTE 'REVOKE MAINTAIN ON TABLE public.profiles FROM PUBLIC';
      IF has_anon THEN
        EXECUTE 'REVOKE MAINTAIN ON TABLE public.profiles FROM anon';
      END IF;
      IF has_auth THEN
        EXECUTE 'REVOKE MAINTAIN ON TABLE public.profiles FROM authenticated';
      END IF;
    END IF;
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
      ('categories',              'SELECT', 'SELECT, INSERT, UPDATE, DELETE'),
      ('products',                'SELECT', 'SELECT, INSERT, UPDATE, DELETE'),
      ('menu_pricing',            'SELECT', 'SELECT'),
      ('orders',                  '',       'SELECT, INSERT, UPDATE, DELETE'),
      ('order_items',             '',       'SELECT, INSERT'),
      ('customer_restrictions',   '',       'SELECT'),
      ('order_no_shows',          '',       'SELECT'),
      ('fiscal_audit_log',        '',       'SELECT, INSERT, UPDATE'),
      ('fiscal_retry_queue',      '',       'SELECT, INSERT, UPDATE, DELETE'),
      ('order_daily_counters',    '',       ''),
      ('order_captcha_passes',    '',       ''),
      ('order_receipt_claims',    '',       ''),
      ('commission_rates',        '',       ''),
      ('commission_month_snapshots', '',    ''),
      ('platform_owners',         '',       '')
    ) AS m(tbl, anon_privs, auth_privs)
  LOOP
    rel := to_regclass('public.' || r.tbl);
    CONTINUE WHEN rel IS NULL;
    EXECUTE format('REVOKE ALL ON TABLE %s FROM PUBLIC', rel);
    IF has_anon THEN
      EXECUTE format('REVOKE ALL ON TABLE %s FROM anon', rel);
      IF r.anon_privs <> '' THEN
        EXECUTE format('GRANT %s ON TABLE %s TO anon', r.anon_privs, rel);
      END IF;
    END IF;
    IF has_auth THEN
      EXECUTE format('REVOKE ALL ON TABLE %s FROM authenticated', rel);
      IF r.auth_privs <> '' THEN
        EXECUTE format('GRANT %s ON TABLE %s TO authenticated', r.auth_privs, rel);
      END IF;
    END IF;
  END LOOP;

  -- Any other public table (not Coin) must not keep a broad default grant.
  -- loyalty_* is left exactly as the Coin migration set it, and is not required.
  FOR rel IN
    SELECT c.oid::regclass
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind IN ('r', 'p')
      AND c.relname <> ALL (known)
      AND c.relname NOT LIKE 'loyalty\_%' ESCAPE '\'
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE %s FROM PUBLIC', rel);
    IF has_anon THEN
      EXECUTE format('REVOKE ALL ON TABLE %s FROM anon', rel);
    END IF;
    IF has_auth THEN
      EXECUTE format('REVOKE ALL ON TABLE %s FROM authenticated', rel);
    END IF;
    RAISE NOTICE 'revoked anon/authenticated on unexpected public table %', rel;
  END LOOP;
END
$grants$;

-- ---------------------------------------------------------------------------
-- 4. Staging-only view and is_admin(uuid). Prod has neither.
-- ---------------------------------------------------------------------------

DO $views$
DECLARE
  rel regclass;
  relname text;
BEGIN
  FOR rel, relname IN
    SELECT c.oid::regclass, c.relname
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind = 'v'
      AND c.relname NOT LIKE 'loyalty\_%' ESCAPE '\'
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE %s FROM PUBLIC', rel);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE %s FROM anon', rel);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE %s FROM authenticated', rel);
    END IF;
    EXECUTE format('ALTER VIEW %s SET (security_invoker = true)', rel);
    RAISE NOTICE 'locked public view %', relname;
  END LOOP;
END
$views$;

DO $is_admin_uuid$
BEGIN
  IF to_regprocedure('public.is_admin(uuid)') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.is_admin(uuid) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.is_admin(uuid) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.is_admin(uuid) FROM authenticated';
  END IF;
END
$is_admin_uuid$;

DO $tracking$
BEGIN
  IF to_regprocedure('public.get_order_tracking(uuid)') IS NULL THEN
    RAISE NOTICE 'get_order_tracking(uuid) missing; grants unchanged';
    RETURN;
  END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.get_order_tracking(uuid) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.get_order_tracking(uuid) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.get_order_tracking(uuid) FROM authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_order_tracking(uuid) TO authenticated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_order_tracking(uuid) TO service_role';
  END IF;
END
$tracking$;

-- ---------------------------------------------------------------------------
-- 5. Default privileges for objects postgres creates in public.
--    supabase_admin defaults need Supabase support; postgres is not a member.
-- ---------------------------------------------------------------------------

DO $defaults$
DECLARE
  roles text := NULL;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    roles := 'anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    roles := CASE WHEN roles IS NULL THEN 'authenticated' ELSE roles || ', authenticated' END;
  END IF;
  IF roles IS NULL THEN
    RETURN;
  END IF;
  IF current_user <> 'postgres' AND NOT pg_has_role(current_user, 'postgres', 'MEMBER') THEN
    RAISE NOTICE 'default privileges for postgres left unchanged (current user %)', current_user;
  ELSE
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM %s', roles);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %s', roles);
    EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %s', roles);
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC';
  END IF;

  FOR roles IN
    SELECT c.oid::regclass::text
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
  LOOP
    EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', roles);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM anon', roles);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM authenticated', roles);
      EXECUTE format('GRANT USAGE ON SEQUENCE %s TO authenticated', roles);
    END IF;
  END LOOP;
END
$defaults$;

DO $supabase_admin_defaults$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin')
     AND pg_has_role(current_user, 'supabase_admin', 'MEMBER')
     AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
  ELSE
    RAISE NOTICE 'supabase_admin default privileges in public were not changed (role % is not a non-superuser member of supabase_admin). Hosted Supabase requires their support to close those defaults.', current_user;
  END IF;
END
$supabase_admin_defaults$;
