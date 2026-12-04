-- Cart held for the email magic link.
-- The redirect stays exactly {origin}/login (no query). The phone mail app
-- often opens that URL in a different browser, which has the session from
-- the hash and does not have this browser's localStorage cart.
--
-- Anon may write one row for the email they are about to use, and cannot
-- read any row. claim_checkout_stash reads the email from the JWT only,
-- deletes that row, and returns nothing for a different account.
-- TTL is 30 minutes. Not applied by this change.

CREATE TABLE IF NOT EXISTS public.checkout_auth_stash (
  email text PRIMARY KEY,
  cart jsonb NOT NULL,
  return_path text NOT NULL CHECK (return_path IN ('/modal', '/one-screen-checkout')),
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.checkout_auth_stash ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.checkout_auth_stash FROM PUBLIC;

COMMENT ON TABLE public.checkout_auth_stash IS
  'One checkout cart per email, written before a magic link and consumed once by that account. No policies: only the security definer functions touch it.';

CREATE OR REPLACE FUNCTION public.checkout_stash_cart_ok(p_cart jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $fn$
DECLARE
  el jsonb;
  n int;
  qty numeric;
  price numeric;
  override jsonb;
  notes jsonb;
  mods jsonb;
  mod text;
BEGIN
  IF p_cart IS NULL OR jsonb_typeof(p_cart) <> 'array' THEN
    RETURN false;
  END IF;
  n := jsonb_array_length(p_cart);
  IF n < 1 OR n > 40 THEN
    RETURN false;
  END IF;
  IF octet_length(p_cart::text) > 48000 THEN
    RETURN false;
  END IF;
  FOR el IN SELECT value FROM jsonb_array_elements(p_cart)
  LOOP
    IF jsonb_typeof(el) <> 'object' THEN RETURN false; END IF;
    IF jsonb_typeof(el->'product') <> 'object' THEN RETURN false; END IF;
    IF jsonb_typeof(el->'product'->'id') <> 'string' THEN RETURN false; END IF;
    IF char_length(el->'product'->>'id') < 1 OR char_length(el->'product'->>'id') > 80 THEN RETURN false; END IF;
    IF jsonb_typeof(el->'product'->'name') <> 'string' THEN RETURN false; END IF;
    IF char_length(el->'product'->>'name') < 1 OR char_length(el->'product'->>'name') > 200 THEN RETURN false; END IF;
    IF jsonb_typeof(el->'product'->'price') <> 'number' THEN RETURN false; END IF;
    price := (el->'product'->>'price')::numeric;
    IF price < 0 OR price > 10000 THEN RETURN false; END IF;
    IF jsonb_typeof(el->'quantity') <> 'number' THEN RETURN false; END IF;
    qty := (el->>'quantity')::numeric;
    IF qty <> trunc(qty) OR qty < 1 OR qty > 99 THEN RETURN false; END IF;
    notes := el->'notes';
    IF notes IS NOT NULL AND jsonb_typeof(notes) <> 'null' THEN
      IF jsonb_typeof(notes) <> 'string' OR char_length(el->>'notes') > 500 THEN RETURN false; END IF;
    END IF;
    override := el->'unitPriceOverride';
    IF override IS NOT NULL AND jsonb_typeof(override) <> 'null' THEN
      IF jsonb_typeof(override) <> 'number' THEN RETURN false; END IF;
      IF (el->>'unitPriceOverride')::numeric < 0 OR (el->>'unitPriceOverride')::numeric > 10000 THEN RETURN false; END IF;
    END IF;
    mods := el->'modifiers';
    IF mods IS NOT NULL AND jsonb_typeof(mods) <> 'null' THEN
      IF jsonb_typeof(mods) <> 'array' OR jsonb_array_length(mods) > 20 THEN RETURN false; END IF;
      FOR mod IN SELECT value FROM jsonb_array_elements_text(mods)
      LOOP
        IF char_length(mod) > 80 THEN RETURN false; END IF;
      END LOOP;
    END IF;
  END LOOP;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END
$fn$;

CREATE OR REPLACE FUNCTION public.stash_checkout_for_email(
  p_email text,
  p_cart jsonb,
  p_return_path text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_email text;
  v_session text;
BEGIN
  v_email := lower(btrim(coalesce(p_email, '')));
  IF char_length(v_email) > 254
     OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'CHECKOUT_STASH_INVALID' USING ERRCODE = '22023';
  END IF;
  IF p_return_path IS NULL OR p_return_path NOT IN ('/modal', '/one-screen-checkout') THEN
    RAISE EXCEPTION 'CHECKOUT_STASH_INVALID' USING ERRCODE = '22023';
  END IF;
  IF NOT public.checkout_stash_cart_ok(p_cart) THEN
    RAISE EXCEPTION 'CHECKOUT_STASH_INVALID' USING ERRCODE = '22023';
  END IF;

  -- A session may refresh its own row only. Anon is the customer who has
  -- not signed in yet and is about to request the link for this email.
  IF auth.uid() IS NOT NULL THEN
    v_session := lower(btrim(coalesce(auth.jwt() ->> 'email', '')));
    IF v_session = '' OR v_session <> v_email THEN
      RAISE EXCEPTION 'CHECKOUT_STASH_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.checkout_auth_stash (email, cart, return_path, expires_at, updated_at)
  VALUES (v_email, p_cart, p_return_path, now() + interval '30 minutes', now())
  ON CONFLICT (email) DO UPDATE
    SET cart = EXCLUDED.cart,
        return_path = EXCLUDED.return_path,
        expires_at = EXCLUDED.expires_at,
        updated_at = now();
END
$fn$;

CREATE OR REPLACE FUNCTION public.claim_checkout_stash()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_email text;
  v_cart jsonb;
  v_path text;
  v_expires timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;
  v_email := lower(btrim(coalesce(auth.jwt() ->> 'email', '')));
  IF v_email = '' THEN
    RETURN NULL;
  END IF;

  DELETE FROM public.checkout_auth_stash
  WHERE email = v_email
  RETURNING cart, return_path, expires_at
  INTO v_cart, v_path, v_expires;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_expires <= now()
     OR v_path NOT IN ('/modal', '/one-screen-checkout')
     OR NOT public.checkout_stash_cart_ok(v_cart) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('items', v_cart, 'returnPath', v_path);
END
$fn$;

REVOKE ALL ON FUNCTION public.checkout_stash_cart_ok(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.stash_checkout_for_email(text, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_checkout_stash() FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.checkout_auth_stash FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.checkout_stash_cart_ok(jsonb) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.claim_checkout_stash() FROM anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.stash_checkout_for_email(text, jsonb, text) TO anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.checkout_auth_stash FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.checkout_stash_cart_ok(jsonb) FROM authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.stash_checkout_for_email(text, jsonb, text) TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.claim_checkout_stash() TO authenticated';
  END IF;
END
$grants$;
