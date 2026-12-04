/**
 * Seed SOLO per il progetto Supabase "SKIBIDI ORDERS STAGING".
 *
 * Rifiuta il progetto di produzione (zqubwvhstobaugifzoyb) e il sito
 * skibidi-eight-virid.vercel.app. Non scrive segreti. La service role
 * resta nell'ambiente di chi lo lancia.
 *
 *   EXPO_PUBLIC_APP_ENV=staging \
 *   EXPO_PUBLIC_SUPABASE_URL=https://<ref-staging>.supabase.co \
 *   EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon oppure publishable> \
 *   SUPABASE_SERVICE_ROLE_KEY=<service role dello staging> \
 *   STAGING_SEED_CONFIRM=SKIBIDI-ORDERS-STAGING \
 *   node scripts/seed-staging.mjs
 *
 * Password di default (sovrascrivibili, non sono segreti di produzione):
 *   STAGING_CUSTOMER_PASSWORD  STAGING_ADMIN_PASSWORD
 */

import { createClient } from '@supabase/supabase-js';
import { config as loadEnv } from 'dotenv';

import { stagingSeedRefusals } from './staging-guard.mjs';

loadEnv();

const COMPANY_ID = '00000000-0000-0000-0000-000000000001';
const CAT_CLASSICHE = '00000000-0000-0000-0000-0000000000a1';
const CAT_BEVANDE = '00000000-0000-0000-0000-0000000000a2';
const PIZZA_MARGHERITA = '00000000-0000-0000-0000-0000000000a3';
const PIZZA_DIAVOLA = '00000000-0000-0000-0000-0000000000a6';
const DRINK_ACQUA = '00000000-0000-0000-0000-0000000000a4';

const CUSTOMER_ID = '00000000-0000-0000-0000-0000000000d2';
const ADMIN_ID = '00000000-0000-0000-0000-0000000000d1';
const CUSTOMER_EMAIL = 'staging-customer@skibidi.test';
const ADMIN_EMAIL = 'staging-admin@skibidi.test';
const DEFAULT_PASSWORD = 'StagingOnly-2026!';

const FAKE_NOTE = 'ORDINE FINTO STAGING — non cucinare, non consegnare, non contattare.';
const FAKE_NAME = 'Cliente Finto Staging';
const FAKE_PHONE = '+390000000001';
const FAKE_ADDRESS = 'Via Finta 1, 00000 Città Finta (STAGING)';

const ORDERS = [
  { id: '00000000-0000-0000-0000-0000000000c1', code: 'FAKE #1', type: 'take_away', target: 'pending', product: PIZZA_MARGHERITA, price: 7 },
  { id: '00000000-0000-0000-0000-0000000000c2', code: 'FAKE #2', type: 'take_away', target: 'accepted', product: PIZZA_DIAVOLA, price: 8.5 },
  { id: '00000000-0000-0000-0000-0000000000c3', code: 'FAKE #3', type: 'take_away', target: 'preparing', product: PIZZA_MARGHERITA, price: 7 },
  { id: '00000000-0000-0000-0000-0000000000c4', code: 'FAKE #4', type: 'take_away', target: 'ready', product: PIZZA_DIAVOLA, price: 8.5 },
  { id: '00000000-0000-0000-0000-0000000000c5', code: 'FAKE #5', type: 'take_away', target: 'delivered', product: PIZZA_MARGHERITA, price: 7 },
  { id: '00000000-0000-0000-0000-0000000000c6', code: 'FAKE #6', type: 'delivery', target: 'rejected', product: PIZZA_DIAVOLA, price: 8.5 },
  { id: '00000000-0000-0000-0000-0000000000c7', code: 'FAKE #7', type: 'delivery', target: 'cancelled', product: PIZZA_MARGHERITA, price: 7 },
  { id: '00000000-0000-0000-0000-0000000000c8', code: 'FAKE #8', type: 'delivery', target: 'pending', product: DRINK_ACQUA, price: 1.5 },
];

const STEPS = {
  pending: [],
  accepted: ['accepted'],
  preparing: ['accepted', 'preparing'],
  ready: ['accepted', 'preparing', 'ready'],
  delivered: ['accepted', 'preparing', 'ready', 'delivered'],
  rejected: ['rejected'],
  cancelled: ['cancelled'],
};

function fail(message) {
  console.error(message);
  process.exit(1);
}

const refusals = stagingSeedRefusals(process.env);
if (refusals.length) {
  fail(`Seed staging rifiutato:\n- ${refusals.join('\n- ')}`);
}

const url = process.env.EXPO_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const anon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const customerPassword = process.env.STAGING_CUSTOMER_PASSWORD || DEFAULT_PASSWORD;
const adminPassword = process.env.STAGING_ADMIN_PASSWORD || DEFAULT_PASSWORD;

const service = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function hostOf(value) {
  try {
    return new URL(value).host;
  } catch {
    return '(url non valido)';
  }
}

async function upsertFlexible(table, row) {
  const payload = { ...row };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { error } = await service.from(table).upsert(payload, { onConflict: 'id' });
    if (!error) return;
    const match = /Could not find the '([^']+)' column/.exec(error.message || '');
    if (!match || !(match[1] in payload)) {
      throw new Error(`${table}: ${error.message}`);
    }
    delete payload[match[1]];
  }
  throw new Error(`${table}: troppe colonne sconosciute`);
}

async function ensureUser({ id, email, password, fullName }) {
  const created = await service.auth.admin.createUser({
    id,
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (!created.error && created.data.user) return created.data.user;

  const listed = await service.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (listed.error) throw listed.error;
  const found = (listed.data?.users || []).find(
    (user) => user.id === id || user.email?.toLowerCase() === email.toLowerCase(),
  );
  if (!found) throw created.error || new Error(`utente ${email} non creato`);
  if (found.id !== id) {
    throw new Error(`${email} esiste già con un id diverso. Non lo sovrascrivo.`);
  }
  const updated = await service.auth.admin.updateUserById(id, {
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (updated.error) throw updated.error;
  return updated.data.user;
}

async function main() {
  console.log(`Seed staging su ${hostOf(url)} (non è il progetto di produzione).`);

  await upsertFlexible('companies', {
    id: COMPANY_ID,
    name: 'Pizzeria Ambrosia',
    slug: 'ambrosia-staging',
    active: true,
    plan: 'staging',
    settings: {
      staging: true,
      fakeData: true,
      note: 'SKIBIDI ORDERS STAGING — ordini e clienti finti',
    },
  });
  const turnstile = await service.from('companies').update({ require_turnstile: false }).eq('id', COMPANY_ID);
  if (turnstile.error && !/require_turnstile|schema cache|column/i.test(turnstile.error.message || '')) {
    throw new Error(turnstile.error.message);
  }

  await upsertFlexible('categories', {
    id: CAT_CLASSICHE,
    company_id: COMPANY_ID,
    name: 'Classiche',
    description: 'Listino finto di staging, sullo stile Ambrosia.',
    display_order: 1,
    active: true,
  });
  await upsertFlexible('categories', {
    id: CAT_BEVANDE,
    company_id: COMPANY_ID,
    name: 'Bevande',
    description: 'Listino finto di staging.',
    display_order: 2,
    active: true,
  });

  const products = [
    { id: PIZZA_MARGHERITA, category_id: CAT_CLASSICHE, name: 'Margherita', description: 'Pomodoro, fior di latte, basilico. Voce finta di staging.', price: 7, display_order: 1 },
    { id: PIZZA_DIAVOLA, category_id: CAT_CLASSICHE, name: 'Diavola', description: 'Pomodoro, fior di latte, salame piccante. Voce finta di staging.', price: 8.5, display_order: 2 },
    { id: DRINK_ACQUA, category_id: CAT_BEVANDE, name: 'Acqua', description: 'Bottiglia finta di staging.', price: 1.5, display_order: 1 },
  ];
  for (const product of products) {
    await upsertFlexible('products', { ...product, company_id: COMPANY_ID, active: true });
  }

  const customer = await ensureUser({
    id: CUSTOMER_ID,
    email: CUSTOMER_EMAIL,
    password: customerPassword,
    fullName: 'Cliente Finto Staging',
  });
  const admin = await ensureUser({
    id: ADMIN_ID,
    email: ADMIN_EMAIL,
    password: adminPassword,
    fullName: 'Admin Cucina Finto Staging',
  });

  await upsertFlexible('profiles', {
    id: customer.id,
    email: CUSTOMER_EMAIL,
    full_name: 'Cliente Finto Staging',
    role: 'customer',
    company_id: COMPANY_ID,
  });
  await upsertFlexible('profiles', {
    id: admin.id,
    email: ADMIN_EMAIL,
    full_name: 'Admin Cucina Finto Staging',
    role: 'admin',
    company_id: COMPANY_ID,
  });

  for (const order of ORDERS) {
    const existing = await service.from('orders').select('id, status').eq('id', order.id).maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    if (!existing.data) {
      const inserted = await service.from('orders').insert({
        id: order.id,
        company_id: COMPANY_ID,
        customer_id: CUSTOMER_ID,
        display_code: order.code,
        status: 'pending',
        fiscal_status: 'pending',
        total_amount: order.price,
        notes: FAKE_NOTE,
        order_type: order.type,
        customer_name: FAKE_NAME,
        customer_phone: FAKE_PHONE,
        delivery_address: order.type === 'delivery' ? FAKE_ADDRESS : null,
      });
      if (inserted.error) throw new Error(`ordine ${order.code}: ${inserted.error.message}`);
      const line = await service.from('order_items').insert({
        order_id: order.id,
        product_id: order.product,
        quantity: 1,
        unit_price: order.price,
        total_price: order.price,
        notes: FAKE_NOTE,
      });
      if (line.error) throw new Error(`riga ${order.code}: ${line.error.message}`);
    }
  }

  const adminClient = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signedIn = await adminClient.auth.signInWithPassword({
    email: ADMIN_EMAIL,
    password: adminPassword,
  });
  if (signedIn.error) {
    throw new Error(
      `Login admin di prova non riuscito (${signedIn.error.message}). ` +
        'Sul progetto STAGING abilita il provider Email (Authentication → Providers → Email) e rilancia. Non cambiare l’Auth di produzione.',
    );
  }

  for (const order of ORDERS) {
    const current = await adminClient.from('orders').select('status').eq('id', order.id).single();
    if (current.error) throw new Error(current.error.message);
    if (current.data.status === order.target) continue;
    if (current.data.status !== 'pending') {
      console.log(`${order.code} è già ${current.data.status}, non lo riporto a ${order.target}.`);
      continue;
    }
    for (const status of STEPS[order.target]) {
      const patch = {
        status,
        updated_at: new Date().toISOString(),
        decline_reason_preset: status === 'rejected' ? 'Altro' : null,
        decline_reason_note: status === 'rejected' || status === 'cancelled' ? FAKE_NOTE : null,
        declined_at: status === 'rejected' || status === 'cancelled' ? new Date().toISOString() : null,
      };
      const updated = await adminClient.from('orders').update(patch).eq('id', order.id).select('status').single();
      if (updated.error) throw new Error(`${order.code} → ${status}: ${updated.error.message}`);
    }
  }

  console.log('Seed staging completato.');
  console.log(`Cliente: ${CUSTOMER_EMAIL}`);
  console.log(`Admin/cucina: ${ADMIN_EMAIL} (in questa app la cucina è il ruolo admin)`);
  if (!process.env.STAGING_CUSTOMER_PASSWORD || !process.env.STAGING_ADMIN_PASSWORD) {
    console.log(`Password di default usata dove non hai sovrascritto: ${DEFAULT_PASSWORD}`);
  }
  console.log('Nessuna mail, SMS o WhatsApp è stato inviato.');
}

main().catch((error) => {
  fail(error instanceof Error ? error.message : String(error));
});
