-- Disposable schema for 20261204134249_order_business_hours_guard.sql.
-- Not applied to any hosted database.
CREATE TABLE public.companies (
  id uuid PRIMARY KEY,
  active boolean NOT NULL DEFAULT true,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE public.orders (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  status text NOT NULL,
  total_amount numeric,
  notes text
);
CREATE FUNCTION public.assert_order_antiabuse(p_company uuid, p_total numeric)
RETURNS void
LANGUAGE plpgsql
AS $$ BEGIN END $$;
CREATE FUNCTION public.create_order_with_items(p_order jsonb, p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_company uuid := (p_order->>'company_id')::uuid;
  v_total numeric := 10;
BEGIN
  PERFORM public.assert_order_antiabuse(v_company, v_total);
  INSERT INTO public.orders (id, company_id, status, total_amount, notes)
  VALUES ((p_order->>'id')::uuid, v_company, 'pending', v_total, p_order->>'notes');
  RETURN jsonb_build_object('id', p_order->>'id', 'status', 'pending');
END $$;
