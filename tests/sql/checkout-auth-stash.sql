-- Local disposable database only. Proves the magic-link cart stash:
-- anon can write and cannot read, claim uses the JWT email, one consume, 30 min TTL.
SELECT set_config('test.auth_uid', '', false);
SELECT set_config('test.auth_email', '', false);

DO $$
BEGIN
  IF has_table_privilege('anon', 'public.checkout_auth_stash', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL anon can read the stash table';
  END IF;
  IF has_table_privilege('authenticated', 'public.checkout_auth_stash', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL authenticated can read the stash table';
  END IF;
  IF NOT has_function_privilege('anon', 'public.stash_checkout_for_email(text, jsonb, text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL anon cannot stash';
  END IF;
  IF has_function_privilege('anon', 'public.claim_checkout_stash()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL anon can claim';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.claim_checkout_stash()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL authenticated cannot claim';
  END IF;
END
$$;

DO $$
BEGIN
  EXECUTE 'SET ROLE anon';
  BEGIN
    PERFORM count(*) FROM public.checkout_auth_stash;
    RAISE EXCEPTION 'FAIL anon select succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  BEGIN
    PERFORM public.claim_checkout_stash();
    RAISE EXCEPTION 'FAIL anon claim succeeded';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
  EXECUTE 'RESET ROLE';
END
$$;

DO $$
DECLARE
  v_cart jsonb := '[{"product":{"id":"margherita","name":"Margherita","price":7.5},"quantity":2,"notes":"senza cipolla","modifiers":["extra mozzarella"]}]'::jsonb;
BEGIN
  EXECUTE 'SET ROLE anon';
  PERFORM public.stash_checkout_for_email('  Cliente@Example.Test ', v_cart, '/one-screen-checkout');
  EXECUTE 'RESET ROLE';
END
$$;

DO $$
DECLARE
  v_email text;
  v_path text;
  v_left interval;
BEGIN
  SELECT email, return_path, expires_at - now() INTO v_email, v_path, v_left
  FROM public.checkout_auth_stash;
  IF v_email <> 'cliente@example.test' OR v_path <> '/one-screen-checkout' THEN
    RAISE EXCEPTION 'FAIL stored % %', v_email, v_path;
  END IF;
  IF v_left < interval '29 minutes' OR v_left > interval '31 minutes' THEN
    RAISE EXCEPTION 'FAIL ttl %', v_left;
  END IF;
END
$$;

-- A different account does not receive the cart and does not delete it.
DO $$
DECLARE
  v jsonb;
  n int;
BEGIN
  PERFORM set_config('test.auth_uid', '22222222-2222-2222-2222-222222222222', false);
  PERFORM set_config('test.auth_email', 'altro@example.test', false);
  v := public.claim_checkout_stash();
  IF v IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL other account received %', v;
  END IF;
  SELECT count(*) INTO n FROM public.checkout_auth_stash WHERE email = 'cliente@example.test';
  IF n <> 1 THEN
    RAISE EXCEPTION 'FAIL other account removed the row';
  END IF;
END
$$;

-- The matching account receives it once.
DO $$
DECLARE
  v jsonb;
BEGIN
  PERFORM set_config('test.auth_uid', '11111111-1111-1111-1111-111111111111', false);
  PERFORM set_config('test.auth_email', 'Cliente@Example.Test', false);
  EXECUTE 'SET ROLE authenticated';
  v := public.claim_checkout_stash();
  EXECUTE 'RESET ROLE';
  IF v->>'returnPath' <> '/one-screen-checkout' THEN
    RAISE EXCEPTION 'FAIL claim path %', v;
  END IF;
  IF jsonb_array_length(v->'items') <> 1 OR v->'items'->0->'product'->>'name' <> 'Margherita' THEN
    RAISE EXCEPTION 'FAIL claim items %', v;
  END IF;
  v := public.claim_checkout_stash();
  IF v IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL second claim %', v;
  END IF;
END
$$;

-- Expired rows are deleted and not restored.
DO $$
DECLARE
  v jsonb;
  n int;
BEGIN
  PERFORM set_config('test.auth_uid', '', false);
  PERFORM set_config('test.auth_email', '', false);
  PERFORM public.stash_checkout_for_email(
    'cliente@example.test',
    '[{"product":{"id":"margherita","name":"Margherita","price":7.5},"quantity":1}]'::jsonb,
    '/modal'
  );
  UPDATE public.checkout_auth_stash SET expires_at = now() - interval '1 minute' WHERE email = 'cliente@example.test';
  PERFORM set_config('test.auth_uid', '11111111-1111-1111-1111-111111111111', false);
  PERFORM set_config('test.auth_email', 'cliente@example.test', false);
  v := public.claim_checkout_stash();
  IF v IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL expired claim %', v;
  END IF;
  SELECT count(*) INTO n FROM public.checkout_auth_stash;
  IF n <> 0 THEN
    RAISE EXCEPTION 'FAIL expired row remained';
  END IF;
END
$$;

-- A signed-in user cannot plant a cart on someone else's email.
DO $$
BEGIN
  PERFORM set_config('test.auth_uid', '11111111-1111-1111-1111-111111111111', false);
  PERFORM set_config('test.auth_email', 'cliente@example.test', false);
  BEGIN
    PERFORM public.stash_checkout_for_email(
      'altro@example.test',
      '[{"product":{"id":"margherita","name":"Margherita","price":7.5},"quantity":1}]'::jsonb,
      '/modal'
    );
    RAISE EXCEPTION 'FAIL cross-account stash was accepted';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END
$$;

DO $$
BEGIN
  PERFORM set_config('test.auth_uid', '', false);
  PERFORM set_config('test.auth_email', '', false);
  BEGIN
    PERFORM public.stash_checkout_for_email('cliente@example.test', '[]'::jsonb, '/modal');
    RAISE EXCEPTION 'FAIL empty cart was accepted';
  EXCEPTION
    WHEN check_violation OR invalid_parameter_value THEN
      NULL;
  END;
  BEGIN
    PERFORM public.stash_checkout_for_email(
      'cliente@example.test',
      '[{"product":{"id":"margherita","name":"Margherita","price":7.5},"quantity":1}]'::jsonb,
      '/login'
    );
    RAISE EXCEPTION 'FAIL bad path was accepted';
  EXCEPTION
    WHEN check_violation OR invalid_parameter_value THEN
      NULL;
  END;
END
$$;

-- No session does not claim and does not need a row present.
DO $$
DECLARE
  v jsonb;
BEGIN
  PERFORM set_config('test.auth_uid', '', false);
  PERFORM set_config('test.auth_email', '', false);
  v := public.claim_checkout_stash();
  IF v IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL anon-session claim %', v;
  END IF;
END
$$;
