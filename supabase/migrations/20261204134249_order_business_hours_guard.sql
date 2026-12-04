-- Pickup / ASAP must fall inside the hours the pizzeria admin saved in
-- companies.settings.orderCapacity (businessHours, acceptingOrders, ordersPausedUntil).
-- Nothing here writes a timetable. Ambrosia's hours are not hardcoded.
-- The wall clock is Europe/Rome, the same zone already used for commission months.
--
-- Customer orders are created only by create_order_with_items (SECURITY DEFINER).
-- Direct INSERT is limited to staff of the same company by orders_insert.
-- This check runs before the order row is inserted, so a rejection never
-- reaches the kitchen and does not consume a display code (it is placed
-- before reserve_order_display_code, or immediately before INSERT if that
-- anchor is the only one present).
--
-- Idempotent retries of an order that was already saved return earlier in
-- create_order_with_items and are not rejected if the shop closes afterwards.
--
-- Rollback is in the pull request body. Do not apply this file from here.

CREATE OR REPLACE FUNCTION public.order_business_minute(p_hhmm text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $fn$
  SELECT CASE
    WHEN p_hhmm ~ '^\d{2}:\d{2}$'
     AND split_part(p_hhmm, ':', 1)::integer BETWEEN 0 AND 23
     AND split_part(p_hhmm, ':', 2)::integer BETWEEN 0 AND 59
    THEN split_part(p_hhmm, ':', 1)::integer * 60 + split_part(p_hhmm, ':', 2)::integer
    ELSE NULL
  END
$fn$;

CREATE OR REPLACE FUNCTION public.order_minute_in_interval(p_minute integer, p_start integer, p_end integer)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $fn$
  SELECT CASE
    WHEN p_start IS NULL OR p_end IS NULL THEN false
    WHEN p_start = p_end THEN true
    WHEN p_start < p_end THEN p_minute >= p_start AND p_minute < p_end
    ELSE p_minute >= p_start OR p_minute < p_end
  END
$fn$;

-- Same rules as lib/utils/businessHours.ts isOpenAt. A weekly array that is
-- missing or not 7 days long means "no restriction" (the client default).
CREATE OR REPLACE FUNCTION public.order_is_open_at(p_when timestamptz, p_hours jsonb)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $fn$
DECLARE
  v_local timestamp;
  v_dow integer;
  v_minute integer;
  v_today jsonb;
  v_prev jsonb;
  v_interval jsonb;
  v_start integer;
  v_end integer;
BEGIN
  IF p_hours IS NULL OR jsonb_typeof(p_hours) <> 'array' OR jsonb_array_length(p_hours) <> 7 THEN
    RETURN true;
  END IF;
  v_local := p_when AT TIME ZONE 'Europe/Rome';
  v_dow := EXTRACT(DOW FROM v_local)::integer;
  v_minute := EXTRACT(HOUR FROM v_local)::integer * 60 + EXTRACT(MINUTE FROM v_local)::integer;
  v_today := p_hours -> v_dow;
  IF COALESCE((v_today->>'enabled')::boolean, false)
     AND jsonb_typeof(v_today->'intervals') = 'array' THEN
    FOR v_interval IN SELECT value FROM jsonb_array_elements(v_today->'intervals')
    LOOP
      v_start := public.order_business_minute(v_interval->>'start');
      v_end := public.order_business_minute(v_interval->>'end');
      IF public.order_minute_in_interval(v_minute, v_start, v_end) THEN
        RETURN true;
      END IF;
    END LOOP;
  END IF;
  v_prev := p_hours -> ((v_dow + 6) % 7);
  IF NOT COALESCE((v_prev->>'enabled')::boolean, false)
     OR jsonb_typeof(v_prev->'intervals') <> 'array' THEN
    RETURN false;
  END IF;
  FOR v_interval IN SELECT value FROM jsonb_array_elements(v_prev->'intervals')
  LOOP
    v_start := public.order_business_minute(v_interval->>'start');
    v_end := public.order_business_minute(v_interval->>'end');
    IF v_start IS NOT NULL AND v_end IS NOT NULL AND v_start > v_end AND v_minute < v_end THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END
$fn$;

CREATE OR REPLACE FUNCTION public.order_next_opening(p_when timestamptz, p_hours jsonb)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $fn$
DECLARE
  v_local_midnight timestamp;
  v_day timestamp;
  v_offset integer;
  v_dow integer;
  v_day_hours jsonb;
  v_interval jsonb;
  v_start integer;
  v_candidate timestamp;
  v_candidate_tz timestamptz;
BEGIN
  IF public.order_is_open_at(p_when, p_hours) THEN
    RETURN p_when;
  END IF;
  IF p_hours IS NULL OR jsonb_typeof(p_hours) <> 'array' OR jsonb_array_length(p_hours) <> 7 THEN
    RETURN NULL;
  END IF;
  v_local_midnight := date_trunc('day', p_when AT TIME ZONE 'Europe/Rome');
  FOR v_offset IN 0..7 LOOP
    v_day := v_local_midnight + make_interval(days => v_offset);
    v_dow := EXTRACT(DOW FROM v_day)::integer;
    v_day_hours := p_hours -> v_dow;
    IF NOT COALESCE((v_day_hours->>'enabled')::boolean, false) THEN
      CONTINUE;
    END IF;
    IF jsonb_typeof(v_day_hours->'intervals') <> 'array' THEN
      CONTINUE;
    END IF;
    FOR v_interval IN SELECT value FROM jsonb_array_elements(v_day_hours->'intervals')
    LOOP
      v_start := public.order_business_minute(v_interval->>'start');
      IF v_start IS NULL THEN
        CONTINUE;
      END IF;
      v_candidate := v_day + make_interval(mins => v_start);
      v_candidate_tz := v_candidate AT TIME ZONE 'Europe/Rome';
      IF v_candidate_tz > p_when THEN
        RETURN v_candidate_tz;
      END IF;
    END LOOP;
  END LOOP;
  RETURN NULL;
END
$fn$;

CREATE OR REPLACE FUNCTION public.assert_order_business_hours(p_company uuid, p_order jsonb)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_settings jsonb;
  v_capacity jsonb;
  v_accepting boolean := true;
  v_paused timestamptz;
  v_paused_text text;
  v_hours jsonb;
  v_notes text;
  v_raw text;
  v_when timestamptz;
  v_next timestamptz;
BEGIN
  SELECT c.settings INTO v_settings
  FROM public.companies c
  WHERE c.id = p_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Restaurant not available';
  END IF;

  v_capacity := COALESCE(v_settings->'orderCapacity', '{}'::jsonb);
  IF jsonb_typeof(v_capacity) IS DISTINCT FROM 'object' THEN
    v_capacity := '{}'::jsonb;
  END IF;

  IF v_capacity ? 'acceptingOrders' THEN
    BEGIN
      v_accepting := COALESCE((v_capacity->>'acceptingOrders')::boolean, true);
    EXCEPTION WHEN OTHERS THEN
      v_accepting := true;
    END;
  END IF;

  v_paused_text := NULLIF(btrim(COALESCE(v_capacity->>'ordersPausedUntil', '')), '');
  IF v_paused_text IS NOT NULL THEN
    BEGIN
      v_paused := v_paused_text::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_paused := NULL;
    END;
  END IF;

  -- Pause / stop applies now, even if the chosen slot would otherwise be open.
  IF NOT v_accepting OR (v_paused IS NOT NULL AND v_paused > now()) THEN
    IF v_paused IS NOT NULL THEN
      RAISE EXCEPTION 'ORDER_HOURS_PAUSED'
        USING DETAIL = 'Ordini in pausa fino alle '
          || to_char(v_paused AT TIME ZONE 'Europe/Rome', 'HH24:MI') || '.';
    END IF;
    RAISE EXCEPTION 'ORDER_HOURS_CLOSED'
      USING DETAIL = 'Questo ristorante non sta accettando ordini al momento.';
  END IF;

  v_hours := v_capacity->'businessHours';
  v_notes := COALESCE(p_order->>'notes', '');
  v_raw := substring(v_notes from '\[FULFILLMENT:([^]]+)\]');
  IF v_raw IS NULL THEN
    v_raw := substring(v_notes from 'Fulfillment at:[[:space:]]*([^[:space:]]+)');
  END IF;
  IF v_raw IS NULL OR btrim(v_raw) = '' THEN
    v_raw := NULLIF(btrim(COALESCE(p_order->>'fulfillment_at', '')), '');
  END IF;

  IF v_raw IS NULL THEN
    v_when := now();
  ELSE
    BEGIN
      v_when := v_raw::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'ORDER_HOURS_SLOT'
        USING DETAIL = 'Orario di ritiro non valido. Scegli un altro orario.';
    END;
    IF v_when < now() - interval '2 minutes' THEN
      RAISE EXCEPTION 'ORDER_HOURS_SLOT'
        USING DETAIL = 'Questo orario di ritiro è passato. Scegli un altro orario ancora valido.';
    END IF;
  END IF;

  IF NOT public.order_is_open_at(v_when, v_hours) THEN
    v_next := public.order_next_opening(v_when, v_hours);
    IF v_next IS NOT NULL AND v_next > v_when THEN
      RAISE EXCEPTION 'ORDER_HOURS_SLOT'
        USING DETAIL = 'Il ristorante è chiuso in base agli orari di apertura. Prossima apertura alle '
          || to_char(v_next AT TIME ZONE 'Europe/Rome', 'HH24:MI') || '.';
    END IF;
    RAISE EXCEPTION 'ORDER_HOURS_SLOT'
      USING DETAIL = 'Il ristorante è chiuso in base agli orari di apertura.';
  END IF;
END
$fn$;

REVOKE ALL ON FUNCTION public.order_business_minute(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.order_minute_in_interval(integer, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.order_is_open_at(timestamptz, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.order_next_opening(timestamptz, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assert_order_business_hours(uuid, jsonb) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.assert_order_business_hours(uuid, jsonb) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.order_is_open_at(timestamptz, jsonb) FROM anon';
    EXECUTE 'REVOKE ALL ON FUNCTION public.order_next_opening(timestamptz, jsonb) FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.assert_order_business_hours(uuid, jsonb) FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.order_is_open_at(timestamptz, jsonb) FROM authenticated';
    EXECUTE 'REVOKE ALL ON FUNCTION public.order_next_opening(timestamptz, jsonb) FROM authenticated';
  END IF;
END
$grants$;

-- Wire the check into whatever create_order_with_items is already installed
-- (notes hardening, security rewire, coin). Do not rewrite that function.
DO $patch$
DECLARE
  src text;
  anchor text := 'PERFORM public.assert_order_antiabuse(v_company, v_total);';
  call text := 'PERFORM public.assert_order_business_hours(v_company, p_order);';
  insert_at text := 'INSERT INTO public.orders';
  insert_count integer;
BEGIN
  IF to_regprocedure('public.create_order_with_items(jsonb, jsonb)') IS NULL THEN
    RAISE NOTICE 'order hours: create_order_with_items assente, nessun collegamento';
    RETURN;
  END IF;
  src := pg_get_functiondef('public.create_order_with_items(jsonb, jsonb)'::regprocedure);
  IF position(call in src) > 0 THEN
    RAISE NOTICE 'order hours: create_order_with_items già collegato';
    RETURN;
  END IF;
  IF position(anchor in src) > 0 THEN
    src := replace(src, anchor, anchor || E'\n  ' || call);
  ELSE
    insert_count := (length(src) - length(replace(src, insert_at, ''))) / length(insert_at);
    IF insert_count <> 1 THEN
      RAISE EXCEPTION 'create_order_with_items: ancoraggio orari non trovato';
    END IF;
    src := replace(src, insert_at, call || E'\n  ' || insert_at);
  END IF;
  IF position(call in src) = 0 OR position(call in src) > position(insert_at in src) THEN
    RAISE EXCEPTION 'create_order_with_items: il controllo orari non è finito prima dell''INSERT';
  END IF;
  EXECUTE src;
END
$patch$;
