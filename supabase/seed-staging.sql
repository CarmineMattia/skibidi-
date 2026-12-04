-- =============================================================================
-- SEED STAGING — solo progetto "SKIBIDI ORDERS STAGING"
-- =============================================================================
-- Non eseguirlo su zqubwvhstobaugifzoyb. Non è una migration: non sta in
-- supabase/migrations e non parte con `supabase db push`.
--
-- Percorso preferito (controlla l'URL e rifiuta la produzione):
--   node scripts/seed-staging.mjs
-- Vedi docs/STAGING.md.
--
-- Questo file è il ripiego per il SQL editor dello STESSO progetto staging.
-- Prima di eseguirlo sostituisci il segnaposto qui sotto con il ref dello
-- staging (Settings → General → Reference ID). Se lasci il segnaposto, o se
-- scrivi il ref di produzione, lo script si ferma.
-- =============================================================================

DO $guard$
DECLARE
  expected text := 'REPLACE_WITH_STAGING_PROJECT_REF';
BEGIN
  IF expected = 'REPLACE_WITH_STAGING_PROJECT_REF' THEN
    RAISE EXCEPTION
      'Seed staging non eseguito. Sostituisci REPLACE_WITH_STAGING_PROJECT_REF con il ref del progetto STAGING, poi rilancia nel SQL editor di quel progetto. Mai su zqubwvhstobaugifzoyb.';
  END IF;
  IF expected = 'zqubwvhstobaugifzoyb' THEN
    RAISE EXCEPTION 'Rifiutato: questo è il ref di produzione.';
  END IF;
END
$guard$;

DO $users$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE email = 'staging-customer@skibidi.test')
     OR NOT EXISTS (SELECT 1 FROM auth.users WHERE email = 'staging-admin@skibidi.test') THEN
    RAISE EXCEPTION
      'Mancano gli utenti di prova. Crealo prima dal dashboard STAGING (Authentication → Users → Add user, Auto Confirm): staging-customer@skibidi.test e staging-admin@skibidi.test. Poi rilancia. In alternativa usa node scripts/seed-staging.mjs.';
  END IF;
END
$users$;

INSERT INTO public.companies (id, name, slug, active, plan, settings)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'Pizzeria Ambrosia',
  'ambrosia-staging',
  true,
  'staging',
  jsonb_build_object(
    'staging', true,
    'fakeData', true,
    'note', 'SKIBIDI ORDERS STAGING — ordini e clienti finti'
  )
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  slug = EXCLUDED.slug,
  active = true,
  settings = public.companies.settings || EXCLUDED.settings;

INSERT INTO public.categories (id, company_id, name, description, display_order, active)
VALUES
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001', 'Classiche', 'Listino finto di staging, sullo stile Ambrosia.', 1, true),
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-000000000001', 'Bevande', 'Listino finto di staging.', 2, true)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  active = true,
  company_id = EXCLUDED.company_id;

INSERT INTO public.products (id, category_id, company_id, name, description, price, active, display_order)
VALUES
  ('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001', 'Margherita', 'Pomodoro, fior di latte, basilico. Voce finta di staging.', 7, true, 1),
  ('00000000-0000-0000-0000-0000000000a6', '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000001', 'Diavola', 'Pomodoro, fior di latte, salame piccante. Voce finta di staging.', 8.5, true, 2),
  ('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-000000000001', 'Acqua', 'Bottiglia finta di staging.', 1.5, true, 1)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  active = true,
  company_id = EXCLUDED.company_id;

UPDATE public.profiles
SET role = 'customer',
    full_name = 'Cliente Finto Staging',
    company_id = '00000000-0000-0000-0000-000000000001',
    email = 'staging-customer@skibidi.test'
WHERE id = (SELECT id FROM auth.users WHERE email = 'staging-customer@skibidi.test');

UPDATE public.profiles
SET role = 'admin',
    full_name = 'Admin Cucina Finto Staging',
    company_id = '00000000-0000-0000-0000-000000000001',
    email = 'staging-admin@skibidi.test'
WHERE id = (SELECT id FROM auth.users WHERE email = 'staging-admin@skibidi.test');

-- Gli ordini nascono pending. Lo stato successivo lo scrive solo un admin
-- nell'app, oppure questo blocco con il trigger di approvazione spento
-- per il tempo della transazione (si riaccende anche se qualcosa fallisce).
BEGIN;

ALTER TABLE public.orders DISABLE TRIGGER trg_enforce_order_manual_approval;

INSERT INTO public.orders (
  id, company_id, customer_id, display_code, status, fiscal_status,
  total_amount, notes, order_type, customer_name, customer_phone, delivery_address
)
SELECT
  seed.id,
  '00000000-0000-0000-0000-000000000001',
  (SELECT id FROM auth.users WHERE email = 'staging-customer@skibidi.test'),
  seed.code,
  seed.status::public.order_status,
  'pending',
  seed.price,
  'ORDINE FINTO STAGING — non cucinare, non consegnare, non contattare.',
  seed.order_type,
  'Cliente Finto Staging',
  '+390000000001',
  seed.address
FROM (VALUES
  ('00000000-0000-0000-0000-0000000000c1'::uuid, 'FAKE #1', 'pending',   'take_away', 7::numeric,   NULL::text),
  ('00000000-0000-0000-0000-0000000000c2'::uuid, 'FAKE #2', 'accepted',  'take_away', 8.5,         NULL),
  ('00000000-0000-0000-0000-0000000000c3'::uuid, 'FAKE #3', 'preparing', 'take_away', 7,           NULL),
  ('00000000-0000-0000-0000-0000000000c4'::uuid, 'FAKE #4', 'ready',     'take_away', 8.5,         NULL),
  ('00000000-0000-0000-0000-0000000000c5'::uuid, 'FAKE #5', 'delivered', 'take_away', 7,           NULL),
  ('00000000-0000-0000-0000-0000000000c6'::uuid, 'FAKE #6', 'rejected',  'delivery',  8.5,         'Via Finta 1, 00000 Città Finta (STAGING)'),
  ('00000000-0000-0000-0000-0000000000c7'::uuid, 'FAKE #7', 'cancelled', 'delivery',  7,           'Via Finta 1, 00000 Città Finta (STAGING)'),
  ('00000000-0000-0000-0000-0000000000c8'::uuid, 'FAKE #8', 'pending',   'delivery',  1.5,         'Via Finta 1, 00000 Città Finta (STAGING)')
) AS seed(id, code, status, order_type, price, address)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.order_items (order_id, product_id, quantity, unit_price, total_price, notes)
SELECT seed.order_id, seed.product_id, 1, seed.price, seed.price,
       'ORDINE FINTO STAGING — non cucinare, non consegnare, non contattare.'
FROM (VALUES
  ('00000000-0000-0000-0000-0000000000c1'::uuid, '00000000-0000-0000-0000-0000000000a3'::uuid, 7::numeric),
  ('00000000-0000-0000-0000-0000000000c2'::uuid, '00000000-0000-0000-0000-0000000000a6'::uuid, 8.5),
  ('00000000-0000-0000-0000-0000000000c3'::uuid, '00000000-0000-0000-0000-0000000000a3'::uuid, 7),
  ('00000000-0000-0000-0000-0000000000c4'::uuid, '00000000-0000-0000-0000-0000000000a6'::uuid, 8.5),
  ('00000000-0000-0000-0000-0000000000c5'::uuid, '00000000-0000-0000-0000-0000000000a3'::uuid, 7),
  ('00000000-0000-0000-0000-0000000000c6'::uuid, '00000000-0000-0000-0000-0000000000a6'::uuid, 8.5),
  ('00000000-0000-0000-0000-0000000000c7'::uuid, '00000000-0000-0000-0000-0000000000a3'::uuid, 7),
  ('00000000-0000-0000-0000-0000000000c8'::uuid, '00000000-0000-0000-0000-0000000000a4'::uuid, 1.5)
) AS seed(order_id, product_id, price)
WHERE NOT EXISTS (
  SELECT 1 FROM public.order_items oi WHERE oi.order_id = seed.order_id
);

ALTER TABLE public.orders ENABLE TRIGGER trg_enforce_order_manual_approval;

COMMIT;
