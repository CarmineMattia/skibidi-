-- Disposable PGlite fixture. Staging shape (loose policies + view + is_admin(uuid))
-- on top of the company-scoped policies prod already has. Not a hosted database.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text $$;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;

CREATE TYPE public.user_role AS ENUM ('admin', 'customer', 'kiosk');

CREATE TABLE public.companies (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL,
  plan text NOT NULL DEFAULT 'basic',
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  max_order_total numeric NOT NULL DEFAULT 150,
  max_open_orders_per_user integer NOT NULL DEFAULT 2,
  order_rate_limit_count integer NOT NULL DEFAULT 3,
  order_rate_limit_window interval NOT NULL DEFAULT interval '10 minutes',
  no_show_block_threshold integer NOT NULL DEFAULT 3,
  require_turnstile boolean NOT NULL DEFAULT false
);

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql
SET search_path TO public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;
CREATE TRIGGER update_companies_updated_at
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  role public.user_role NOT NULL DEFAULT 'customer',
  email text,
  company_id uuid REFERENCES public.companies(id)
);
CREATE TABLE public.categories (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  company_id uuid NOT NULL REFERENCES public.companies(id)
);
CREATE TABLE public.products (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  company_id uuid NOT NULL REFERENCES public.companies(id)
);
CREATE TABLE public.menu_pricing (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id),
  config jsonb NOT NULL
);
CREATE TABLE public.orders (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  customer_id uuid,
  status text NOT NULL DEFAULT 'pending',
  total_amount numeric NOT NULL DEFAULT 0
);
CREATE TABLE public.order_items (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.orders(id),
  product_id uuid REFERENCES public.products(id)
);
CREATE TABLE public.fiscal_audit_log (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  order_id uuid NOT NULL REFERENCES public.orders(id),
  action text NOT NULL
);
CREATE TABLE public.fiscal_retry_queue (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id),
  order_id uuid NOT NULL REFERENCES public.orders(id)
);
CREATE TABLE public.customer_restrictions (
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  PRIMARY KEY (company_id, customer_id)
);
CREATE TABLE public.order_no_shows (id uuid PRIMARY KEY, company_id uuid NOT NULL);
CREATE TABLE public.order_daily_counters (company_id uuid PRIMARY KEY, n integer NOT NULL DEFAULT 0);
CREATE TABLE public.order_captcha_passes (user_id uuid PRIMARY KEY);
CREATE TABLE public.order_receipt_claims (order_id uuid PRIMARY KEY);
CREATE TABLE public.commission_rates (id uuid PRIMARY KEY);
CREATE TABLE public.commission_month_snapshots (id uuid PRIMARY KEY);
CREATE TABLE public.platform_owners (user_id uuid PRIMARY KEY);
CREATE TABLE public.extra_probe (id integer PRIMARY KEY);
CREATE TABLE public.loyalty_settings (id integer PRIMARY KEY);

CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin') $$;
CREATE FUNCTION public.get_my_company_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO public AS $$
  SELECT company_id FROM public.profiles WHERE id = auth.uid() $$;
CREATE FUNCTION public.is_admin(user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = user_id AND role = 'admin') $$;
CREATE FUNCTION public.get_order_tracking(p_order_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT '{}'::jsonb $$;

CREATE VIEW public.current_user_context AS
SELECT auth.uid() AS user_id, public.is_admin() AS is_admin;

-- Wide grants, as audited before this migration (prod + the staging extras).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products, public.categories, public.fiscal_retry_queue TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.fiscal_audit_log TO anon, authenticated;
GRANT SELECT, UPDATE ON public.companies TO anon, authenticated;
GRANT SELECT ON public.profiles TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_items TO anon, authenticated;
GRANT SELECT ON public.menu_pricing TO anon, authenticated;
GRANT ALL ON public.extra_probe TO anon, authenticated;
GRANT SELECT ON public.loyalty_settings TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin(uuid) TO PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_company_id() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_order_tracking(uuid) TO anon, authenticated, service_role;
GRANT ALL ON public.current_user_context TO anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated;

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_retry_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_pricing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_no_shows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_daily_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_captcha_passes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_receipt_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_month_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.extra_probe ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_settings ENABLE ROW LEVEL SECURITY;

-- Prod-shaped policies.
CREATE POLICY companies_select ON public.companies FOR SELECT USING (active = true);
CREATE POLICY companies_update ON public.companies FOR UPDATE
  USING (public.is_admin() AND id = public.get_my_company_id())
  WITH CHECK (public.is_admin() AND id = public.get_my_company_id());
CREATE POLICY products_select ON public.products FOR SELECT USING (
  ((SELECT auth.uid()) IS NULL AND active AND EXISTS (
    SELECT 1 FROM public.companies c WHERE c.id = products.company_id AND c.active))
  OR ((SELECT auth.uid()) IS NOT NULL AND (
    company_id = (SELECT public.get_my_company_id())
    OR EXISTS (SELECT 1 FROM public.companies c WHERE c.id = products.company_id AND c.active)))
);
CREATE POLICY products_insert ON public.products FOR INSERT
  WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY products_update ON public.products FOR UPDATE
  USING (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY products_delete ON public.products FOR DELETE
  USING (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY categories_select ON public.categories FOR SELECT USING (
  ((SELECT auth.uid()) IS NULL AND active AND EXISTS (
    SELECT 1 FROM public.companies c WHERE c.id = categories.company_id AND c.active))
  OR ((SELECT auth.uid()) IS NOT NULL AND (
    company_id = (SELECT public.get_my_company_id())
    OR EXISTS (SELECT 1 FROM public.companies c WHERE c.id = categories.company_id AND c.active)))
);
CREATE POLICY categories_insert ON public.categories FOR INSERT
  WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY categories_update ON public.categories FOR UPDATE
  USING (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY categories_delete ON public.categories FOR DELETE
  USING (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY fiscal_audit_select ON public.fiscal_audit_log FOR SELECT
  USING (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY fiscal_audit_insert ON public.fiscal_audit_log FOR INSERT
  WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY fiscal_audit_update ON public.fiscal_audit_log FOR UPDATE
  USING (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY fiscal_retry_all ON public.fiscal_retry_queue FOR ALL
  USING (public.is_admin() AND company_id = public.get_my_company_id());
CREATE POLICY "Anyone can create orders" ON public.orders FOR INSERT TO authenticated
  WITH CHECK (
    company_id IS NOT NULL
    AND company_id IS NOT DISTINCT FROM public.get_my_company_id()
    AND (
      customer_id = auth.uid()
      OR EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = auth.uid() AND p.role IN ('admin', 'kiosk')
      )
    )
  );
CREATE POLICY orders_insert ON public.orders FOR INSERT TO authenticated
  WITH CHECK (coalesce(public.is_admin(), false) AND company_id = public.get_my_company_id());
CREATE POLICY "Users can view own orders" ON public.orders FOR SELECT TO authenticated
  USING (
    customer_id = auth.uid()
    OR (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'kiosk'))
      AND company_id IS NOT DISTINCT FROM public.get_my_company_id()
    )
  );
CREATE POLICY orders_select ON public.orders FOR SELECT TO authenticated
  USING ((public.is_admin() AND company_id = public.get_my_company_id()) OR auth.uid() = customer_id);
CREATE POLICY "Users can update own orders" ON public.orders FOR UPDATE TO authenticated
  USING (
    customer_id = auth.uid()
    OR (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'kiosk'))
      AND company_id IS NOT DISTINCT FROM public.get_my_company_id()
    )
  )
  WITH CHECK (
    customer_id = auth.uid()
    OR (
      EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role IN ('admin', 'kiosk'))
      AND company_id IS NOT DISTINCT FROM public.get_my_company_id()
    )
  );
CREATE POLICY orders_update ON public.orders FOR UPDATE TO authenticated
  USING (public.is_admin() AND company_id = public.get_my_company_id())
  WITH CHECK (public.is_admin() AND company_id = public.get_my_company_id());

-- Staging-only holes from prod_rls_fix. Absent on prod; the migration must drop them.
CREATE POLICY "Anyone can view products" ON public.products FOR SELECT USING (true);
CREATE POLICY "Admins can insert products" ON public.products FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));
CREATE POLICY "Admins can update products" ON public.products FOR UPDATE
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));
CREATE POLICY "Admins can delete products" ON public.products FOR DELETE
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));
CREATE POLICY "Anyone can view categories" ON public.categories FOR SELECT USING (true);
CREATE POLICY "Admins can insert categories" ON public.categories FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));
CREATE POLICY "Admins can manage fiscal audit log" ON public.fiscal_audit_log FOR ALL
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));
CREATE POLICY "Admins can manage retry queue" ON public.fiscal_retry_queue FOR ALL
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'));

INSERT INTO public.companies (id, name, slug, active) VALUES
  ('00000000-0000-0000-0000-000000000001', 'Ambrosia', 'ambrosia', true),
  ('00000000-0000-0000-0000-000000000002', 'Chiusa', 'chiusa', false);
INSERT INTO public.profiles (id, role, company_id) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'admin', '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000d2', 'customer', '00000000-0000-0000-0000-000000000001');
INSERT INTO public.categories (id, name, active, company_id) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'Classiche', true, '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000a2', 'Spente', false, '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000b1', 'Altro', true, '00000000-0000-0000-0000-000000000002');
INSERT INTO public.products (id, name, active, company_id) VALUES
  ('00000000-0000-0000-0000-0000000000a3', 'Margherita', true, '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000a5', 'Vecchia', false, '00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000b2', 'Altra', true, '00000000-0000-0000-0000-000000000002');
INSERT INTO public.orders (id, company_id, customer_id, status, total_amount) VALUES
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-0000000000d2', 'pending', 5);
INSERT INTO public.loyalty_settings (id) VALUES (1);

CREATE FUNCTION public.t_as(p_role text, p_sub uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    CASE WHEN p_sub IS NULL THEN jsonb_build_object('role', p_role)
         ELSE jsonb_build_object('role', p_role, 'sub', p_sub) END::text,
    true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
END $$;
CREATE FUNCTION public.t_assert(p_ok boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'ASSERT FAILED: %', p_msg;
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.t_as(text, uuid), public.t_assert(boolean, text) TO anon, authenticated;
SELECT 'grant-hardening fixture ready' AS status;
