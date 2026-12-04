-- Local disposable database only. Proves create_order_with_items rejects a
-- closed, paused, or out-of-hours pickup before any kitchen row exists, and
-- that the timetable comes from companies.settings, not from the function.
SET TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.hours_of(p_days jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('orderCapacity', jsonb_build_object(
    'acceptingOrders', true,
    'businessHours', p_days))
$$;

-- Index 0 = Sunday. This is test data, not a timetable baked into the migration.
CREATE FUNCTION pg_temp.preview_week() RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(
    CASE
      WHEN d = 1 THEN '{"enabled":false,"intervals":[]}'::jsonb
      WHEN d BETWEEN 2 AND 5 THEN '{"enabled":true,"intervals":[{"start":"12:00","end":"14:00"},{"start":"18:00","end":"22:30"}]}'::jsonb
      ELSE '{"enabled":true,"intervals":[{"start":"18:00","end":"22:30"}]}'::jsonb
    END ORDER BY d)
  FROM generate_series(0, 6) AS d
$$;

INSERT INTO public.companies (id, settings) VALUES
  ('11111111-1111-1111-1111-111111111111', pg_temp.hours_of(pg_temp.preview_week())),
  ('22222222-2222-2222-2222-222222222222', pg_temp.hours_of(
    (SELECT jsonb_agg('{"enabled":true,"intervals":[{"start":"09:00","end":"12:00"}]}'::jsonb ORDER BY d)
     FROM generate_series(0, 6) AS d)));

CREATE FUNCTION pg_temp.expect_hours(p_sql text, p_code text, p_detail text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_msg text;
  v_detail text;
  v_before bigint;
  v_after bigint;
BEGIN
  SELECT count(*) INTO v_before FROM public.orders;
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    IF v_msg IS DISTINCT FROM p_code THEN
      RAISE EXCEPTION 'Expected % got % (detail %)', p_code, v_msg, v_detail;
    END IF;
    IF v_detail NOT LIKE p_detail THEN
      RAISE EXCEPTION 'Expected detail like % got %', p_detail, v_detail;
    END IF;
    SELECT count(*) INTO v_after FROM public.orders;
    IF v_after IS DISTINCT FROM v_before THEN
      RAISE EXCEPTION 'Rejected order still inserted a row (% -> %)', v_before, v_after;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'Expected % but the order was accepted', p_code;
END $$;

CREATE FUNCTION pg_temp.place(p_id uuid, p_company uuid, p_notes text) RETURNS text
LANGUAGE sql AS $$
  SELECT format(
    'SELECT public.create_order_with_items(%L::jsonb, %L::jsonb)',
    jsonb_build_object('id', p_id, 'company_id', p_company, 'notes', p_notes),
    '[]'::jsonb)
$$;

CREATE FUNCTION pg_temp.expect_true(p_sql text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_ok boolean;
BEGIN
  EXECUTE p_sql INTO v_ok;
  IF v_ok IS NOT TRUE THEN
    RAISE EXCEPTION '% failed', p_label;
  END IF;
END $$;

-- Fixed clock instants (not "now"): end is exclusive, the lunch gap names 18:00,
-- and 23:00 in Rome must stay closed even when the session zone is UTC.
SELECT pg_temp.expect_true($$
  SELECT public.order_is_open_at('2026-12-04 22:20:00+01', pg_temp.preview_week())
    AND NOT public.order_is_open_at('2026-12-04 22:30:00+01', pg_temp.preview_week())
    AND NOT public.order_is_open_at('2026-12-04 23:00:00+01', pg_temp.preview_week())
    AND NOT public.order_is_open_at('2026-12-04 14:40:00+01', pg_temp.preview_week())
    AND NOT public.order_is_open_at('2026-12-07 19:00:00+01', pg_temp.preview_week())
    AND to_char(public.order_next_opening('2026-12-04 14:40:00+01', pg_temp.preview_week())
      AT TIME ZONE 'Europe/Rome', 'HH24:MI') = '18:00'
$$, 'fixed rome intervals');

CREATE FUNCTION pg_temp.future_at(p_dow integer, p_hhmm text) RETURNS timestamptz
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_day timestamp;
  v_offset integer;
  v_candidate timestamp;
BEGIN
  v_day := date_trunc('day', now() AT TIME ZONE 'Europe/Rome');
  FOR v_offset IN 0..14 LOOP
    v_candidate := v_day + make_interval(days => v_offset);
    IF EXTRACT(DOW FROM v_candidate)::integer <> p_dow THEN
      CONTINUE;
    END IF;
    v_candidate := v_candidate + make_interval(mins => public.order_business_minute(p_hhmm));
    IF (v_candidate AT TIME ZONE 'Europe/Rome') > now() + interval '5 minutes' THEN
      RETURN v_candidate AT TIME ZONE 'Europe/Rome';
    END IF;
  END LOOP;
  RAISE EXCEPTION 'no future slot for % %', p_dow, p_hhmm;
END $$;

CREATE FUNCTION pg_temp.note_at(p_when timestamptz) RETURNS text
LANGUAGE sql AS $$
  SELECT 'Metodo di pagamento: alla cassa | [FULFILLMENT:'
    || to_char(p_when AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || ']'
$$;

-- Session clock is UTC on purpose: 23:00 in Rome is 22:00 UTC in winter, which
-- would look open if the function used the session zone instead of Europe/Rome.
SELECT pg_temp.expect_hours(
  pg_temp.place('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'::uuid, '11111111-1111-1111-1111-111111111111'::uuid,
    pg_temp.note_at(pg_temp.future_at(5, '23:00'))),
  'ORDER_HOURS_SLOT',
  '%chiuso in base agli orari di apertura%');

SELECT pg_temp.expect_hours(
  pg_temp.place('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2'::uuid, '11111111-1111-1111-1111-111111111111'::uuid,
    pg_temp.note_at(pg_temp.future_at(5, '14:40'))),
  'ORDER_HOURS_SLOT',
  '%Prossima apertura alle 18:00.%');

SELECT pg_temp.expect_hours(
  pg_temp.place('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'::uuid, '11111111-1111-1111-1111-111111111111'::uuid,
    pg_temp.note_at(pg_temp.future_at(5, '22:30'))),
  'ORDER_HOURS_SLOT',
  '%chiuso in base agli orari di apertura%');

SELECT pg_temp.expect_hours(
  pg_temp.place('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4'::uuid, '11111111-1111-1111-1111-111111111111'::uuid,
    pg_temp.note_at(pg_temp.future_at(1, '19:00'))),
  'ORDER_HOURS_SLOT',
  '%chiuso in base agli orari di apertura%');

-- 22:20 Rome is inside 18:00–22:30. Closing time itself is not.
SELECT pg_temp.expect_true(format($$
  SELECT public.create_order_with_items(
    jsonb_build_object('id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5',
      'company_id', '11111111-1111-1111-1111-111111111111',
      'notes', %L),
    '[]'::jsonb) ->> 'id' = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5'
$$, pg_temp.note_at(pg_temp.future_at(5, '22:20'))), 'accepted open slot');

-- Admin pauses after the customer already chose 22:20. No second kitchen row.
UPDATE public.companies
SET settings = jsonb_set(settings, '{orderCapacity,acceptingOrders}', 'false'::jsonb, true)
WHERE id = '11111111-1111-1111-1111-111111111111';
UPDATE public.companies
SET settings = jsonb_set(settings, '{orderCapacity,ordersPausedUntil}', to_jsonb((now() + interval '30 minutes')::text), true)
WHERE id = '11111111-1111-1111-1111-111111111111';

SELECT pg_temp.expect_hours(
  pg_temp.place('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6'::uuid, '11111111-1111-1111-1111-111111111111'::uuid,
    pg_temp.note_at(pg_temp.future_at(5, '22:20'))),
  'ORDER_HOURS_PAUSED',
  'Ordini in pausa fino alle %');

-- Stop without a clock time.
UPDATE public.companies
SET settings = settings #- '{orderCapacity,ordersPausedUntil}'
WHERE id = '11111111-1111-1111-1111-111111111111';
SELECT pg_temp.expect_hours(
  pg_temp.place('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa7'::uuid, '11111111-1111-1111-1111-111111111111'::uuid,
    pg_temp.note_at(pg_temp.future_at(5, '22:20'))),
  'ORDER_HOURS_CLOSED',
  'Questo ristorante non sta accettando ordini al momento.');

-- Reopen: the same slot is accepted once. The paused attempts left no rows.
UPDATE public.companies
SET settings = jsonb_set(settings, '{orderCapacity,acceptingOrders}', 'true'::jsonb, true)
WHERE id = '11111111-1111-1111-1111-111111111111';
SELECT pg_temp.expect_true(format($$
  SELECT public.create_order_with_items(
    jsonb_build_object('id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa8',
      'company_id', '11111111-1111-1111-1111-111111111111',
      'notes', %L),
    '[]'::jsonb) ->> 'id' IS NOT NULL
$$, pg_temp.note_at(pg_temp.future_at(5, '22:20'))), 'accepted after reopen');

-- A second company with different hours is not forced onto the first timetable.
-- Monday 10:00 is closed for company 1 and open for company 2.
SELECT pg_temp.expect_hours(
  pg_temp.place('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa9'::uuid, '11111111-1111-1111-1111-111111111111'::uuid,
    pg_temp.note_at(pg_temp.future_at(1, '10:00'))),
  'ORDER_HOURS_SLOT',
  '%chiuso in base agli orari di apertura%');
SELECT pg_temp.expect_true(format($$
  SELECT public.create_order_with_items(
    jsonb_build_object('id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'company_id', '22222222-2222-2222-2222-222222222222',
      'notes', %L),
    '[]'::jsonb) ->> 'id' IS NOT NULL
$$, pg_temp.note_at(pg_temp.future_at(1, '10:00'))), 'other company own hours');

-- ASAP with no slot uses now(). A fully closed week rejects it and inserts nothing.
UPDATE public.companies
SET settings = pg_temp.hours_of(
  (SELECT jsonb_agg('{"enabled":false,"intervals":[]}'::jsonb ORDER BY d) FROM generate_series(0, 6) AS d))
WHERE id = '22222222-2222-2222-2222-222222222222';
SELECT pg_temp.expect_hours(
  pg_temp.place('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaab'::uuid, '22222222-2222-2222-2222-222222222222'::uuid,
    'Metodo di pagamento: alla cassa'),
  'ORDER_HOURS_SLOT',
  '%chiuso in base agli orari di apertura%');

-- The check is before INSERT. Kitchen-visible rows are only the accepted ones.
SELECT pg_temp.expect_true($$SELECT count(*) = 3 FROM public.orders$$, 'only accepted orders');
SELECT pg_temp.expect_true($$SELECT count(*) FILTER (WHERE status = 'pending') = 3 FROM public.orders$$, 'pending only');
SELECT pg_temp.expect_true($$
  SELECT position('assert_order_business_hours' in pg_get_functiondef('public.create_order_with_items(jsonb, jsonb)'::regprocedure))
       < position('INSERT INTO public.orders' in pg_get_functiondef('public.create_order_with_items(jsonb, jsonb)'::regprocedure))
$$, 'check before insert');
