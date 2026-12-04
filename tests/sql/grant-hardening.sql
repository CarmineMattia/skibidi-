-- After 20261204132314_harden_effective_grants_rls.sql. Disposable PGlite only.

SELECT public.t_assert(
  NOT has_table_privilege('anon', 'public.orders', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.orders', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.order_items', 'SELECT'),
  'anon has no orders or order_items grants');
SELECT public.t_assert(
  has_table_privilege('authenticated', 'public.orders', 'SELECT')
  AND has_table_privilege('authenticated', 'public.orders', 'INSERT')
  AND has_table_privilege('authenticated', 'public.orders', 'UPDATE')
  AND has_table_privilege('authenticated', 'public.orders', 'DELETE')
  AND has_table_privilege('authenticated', 'public.order_items', 'SELECT')
  AND has_table_privilege('authenticated', 'public.order_items', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.order_items', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.order_items', 'DELETE'),
  'authenticated keeps orders arwd and order_items select+insert');
SELECT public.t_assert(
  (SELECT count(*) FROM pg_policies WHERE tablename = 'orders' AND policyname IN (
    'Anyone can create orders', 'orders_insert', 'Users can view own orders', 'orders_select',
    'Users can update own orders', 'orders_update')) = 6,
  'order policies were not removed');

SELECT public.t_assert(
  NOT has_table_privilege('anon', 'public.profiles', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.profiles', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.profiles', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
  AND has_table_privilege('anon', 'public.profiles', 'SELECT')
  AND has_table_privilege('authenticated', 'public.profiles', 'SELECT'),
  'profiles select stays; insert and update were not granted');

SELECT public.t_assert(
  has_table_privilege('anon', 'public.companies', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.companies', 'UPDATE')
  AND has_table_privilege('authenticated', 'public.companies', 'SELECT')
  AND has_column_privilege('authenticated', 'public.companies', 'settings', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.companies', 'max_order_total', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.companies', 'max_open_orders_per_user', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.companies', 'order_rate_limit_count', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.companies', 'order_rate_limit_window', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.companies', 'no_show_block_threshold', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.companies', 'require_turnstile', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.companies', 'name', 'UPDATE')
  AND NOT has_column_privilege('authenticated', 'public.companies', 'active', 'UPDATE'),
  'companies: read stays, update is settings only');
SELECT public.t_assert(
  has_column_privilege('service_role', 'public.companies', 'max_order_total', 'UPDATE')
  AND has_table_privilege('service_role', 'public.products', 'INSERT'),
  'service_role grants were not reduced');

SELECT public.t_assert(
  has_table_privilege('anon', 'public.products', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.products', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.products', 'UPDATE')
  AND NOT has_table_privilege('anon', 'public.products', 'DELETE')
  AND has_table_privilege('anon', 'public.categories', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.categories', 'INSERT')
  AND has_table_privilege('authenticated', 'public.products', 'INSERT')
  AND has_table_privilege('authenticated', 'public.products', 'UPDATE')
  AND has_table_privilege('authenticated', 'public.products', 'DELETE'),
  'menu stays readable; only authenticated staff keep product DML');
SELECT public.t_assert(
  NOT has_table_privilege('anon', 'public.fiscal_audit_log', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.fiscal_audit_log', 'INSERT')
  AND NOT has_table_privilege('anon', 'public.fiscal_retry_queue', 'DELETE')
  AND has_table_privilege('authenticated', 'public.fiscal_audit_log', 'SELECT')
  AND has_table_privilege('authenticated', 'public.fiscal_audit_log', 'INSERT')
  AND has_table_privilege('authenticated', 'public.fiscal_audit_log', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.fiscal_audit_log', 'DELETE')
  AND has_table_privilege('authenticated', 'public.fiscal_retry_queue', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.order_daily_counters', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.commission_rates', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.platform_owners', 'SELECT'),
  'fiscal grants match policies; counters and commission stay closed');

SELECT public.t_assert(
  NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE policyname IN (
      'Anyone can view products', 'Anyone can view categories',
      'Admins can insert products', 'Admins can update products', 'Admins can delete products',
      'Admins can insert categories', 'Admins can manage fiscal audit log', 'Admins can manage retry queue'
    )
  ),
  'staging-only loose policies are gone');
SELECT public.t_assert(
  EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'products_select')
  AND EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'products_insert'),
  'company-scoped product policies exist');

SELECT public.t_assert(
  to_regclass('public.current_user_context') IS NULL
  OR NOT has_table_privilege('anon', 'public.current_user_context', 'SELECT'),
  'current_user_context is absent or not readable by anon');
SELECT public.t_assert(
  to_regprocedure('public.is_admin(uuid)') IS NULL
  OR NOT has_function_privilege('anon', 'public.is_admin(uuid)', 'EXECUTE'),
  'is_admin(uuid) is absent or not executable by anon');
SELECT public.t_assert(
  NOT has_function_privilege('anon', 'public.get_order_tracking(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.get_order_tracking(uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.get_order_tracking(uuid)', 'EXECUTE'),
  'get_order_tracking stays authenticated and service_role only');
SELECT public.t_assert(
  NOT has_table_privilege('anon', 'public.extra_probe', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.extra_probe', 'INSERT')
  AND has_table_privilege('authenticated', 'public.loyalty_settings', 'SELECT'),
  'unexpected tables lose grants; loyalty grants are left alone');

-- Public menu: anon sees the active product of the active company only.
BEGIN;
SELECT public.t_as('anon', NULL);
SELECT public.t_assert((SELECT count(*) FROM public.products) = 1, 'anon sees one public product');
SELECT public.t_assert(
  (SELECT name FROM public.products) = 'Margherita',
  'anon sees the active menu item');
SELECT public.t_assert((SELECT count(*) FROM public.categories) = 1, 'anon sees the active category only');
SELECT public.t_assert((SELECT count(*) FROM public.companies) = 1, 'anon still reads the active company');
ROLLBACK;

BEGIN;
SELECT public.t_as('authenticated', '00000000-0000-0000-0000-0000000000d2');
SELECT public.t_assert(
  (SELECT count(*) FROM public.products WHERE company_id = '00000000-0000-0000-0000-000000000001') = 2,
  'customer still sees own company products, including inactive');
SELECT public.t_assert(
  NOT EXISTS (SELECT 1 FROM public.products WHERE company_id = '00000000-0000-0000-0000-000000000002'),
  'customer does not see the other company menu');
INSERT INTO public.orders (id, company_id, customer_id, status, total_amount)
VALUES ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-000000000001',
        '00000000-0000-0000-0000-0000000000d2', 'pending', 1);
SELECT public.t_assert(
  EXISTS (SELECT 1 FROM public.orders WHERE id = '00000000-0000-0000-0000-0000000000c2'),
  'customer can still insert an own order');
ROLLBACK;

BEGIN;
SELECT public.t_as('authenticated', '00000000-0000-0000-0000-0000000000d1');
UPDATE public.companies
SET settings = '{"checkoutLanguage":"en"}'::jsonb
WHERE id = '00000000-0000-0000-0000-000000000001';
SELECT public.t_assert(
  (SELECT settings ->> 'checkoutLanguage' FROM public.companies
   WHERE id = '00000000-0000-0000-0000-000000000001') = 'en',
  'admin can still update company settings');
SELECT public.t_assert(
  (SELECT max_order_total FROM public.companies
   WHERE id = '00000000-0000-0000-0000-000000000001') = 150,
  'settings update does not change the anti-abuse limit');
INSERT INTO public.products (id, name, active, company_id)
VALUES ('00000000-0000-0000-0000-0000000000a9', 'Nuova', true, '00000000-0000-0000-0000-000000000001');
SELECT public.t_assert(
  EXISTS (SELECT 1 FROM public.products WHERE id = '00000000-0000-0000-0000-0000000000a9'),
  'admin can still insert a product of their company');
DO $$
BEGIN
  BEGIN
    INSERT INTO public.products (id, name, active, company_id)
    VALUES ('00000000-0000-0000-0000-0000000000ba', 'Cross', true, '00000000-0000-0000-0000-000000000002');
    RAISE EXCEPTION 'ASSERT FAILED: admin inserted another company product';
  EXCEPTION WHEN insufficient_privilege OR check_violation OR raise_exception THEN
    IF SQLERRM LIKE 'ASSERT FAILED%' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.companies SET max_order_total = 999
    WHERE id = '00000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'ASSERT FAILED: admin changed max_order_total';
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
    IF SQLERRM LIKE 'ASSERT FAILED%' THEN RAISE; END IF;
  END;
END $$;
ROLLBACK;
RESET ROLE;
SELECT public.t_assert(
  (SELECT max_order_total FROM public.companies
   WHERE id = '00000000-0000-0000-0000-000000000001') = 150,
  'anti-abuse limit value is unchanged');

BEGIN;
SELECT public.t_as('service_role', NULL);
UPDATE public.companies SET max_order_total = 200
WHERE id = '00000000-0000-0000-0000-000000000001';
SELECT public.t_assert(
  (SELECT max_order_total FROM public.companies
   WHERE id = '00000000-0000-0000-0000-000000000001') = 200,
  'service_role can still change an anti-abuse limit');
ROLLBACK;

CREATE TABLE public.future_probe (id integer PRIMARY KEY);
SELECT public.t_assert(
  NOT has_table_privilege('anon', 'public.future_probe', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.future_probe', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.future_probe', 'UPDATE'),
  'new tables created by postgres grant nothing to anon or authenticated');

SELECT 'grant-hardening OK' AS status;
