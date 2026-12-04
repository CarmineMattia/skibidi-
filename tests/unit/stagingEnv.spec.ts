import { describe, expect, test } from 'vitest';

import {
  PROD_SITE_HOST,
  PROD_SUPABASE_REF,
  isStagingDeployment,
  jwtRef,
  readRuntimeEnv,
  realNotificationsEnabled,
  textPointsAtProduction,
} from '../../lib/config/runtimeEnv';
import { buildSupportLinks } from '../../lib/config/supportLinks';
import { isLoyaltySchemaMissing } from '../../lib/loyalty/errors';
import { PROD_SUPABASE_REF as GUARD_REF, stagingSeedRefusals } from '../../scripts/staging-guard.mjs';

function jwt(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `eyJhbGciOiJub25lIn0.${body}.sig`;
}

describe('runtime staging', () => {
  test('il ref di produzione è lo stesso nello script di seed', () => {
    expect(GUARD_REF).toBe(PROD_SUPABASE_REF);
  });

  test('staging vero: badge e niente notifiche reali', () => {
    const input = {
      appEnv: 'staging',
      supabaseUrl: 'https://staging-example.supabase.co',
      anonKey: 'anon-staging',
    };
    expect(isStagingDeployment(input)).toBe(true);
    expect(realNotificationsEnabled(input)).toBe(false);
    expect(readRuntimeEnv(input).stagingPointsAtProduction).toBe(false);
  });

  test('senza flag non è staging, anche con un altro progetto', () => {
    const input = { appEnv: '', supabaseUrl: 'https://staging-example.supabase.co', anonKey: 'k' };
    expect(isStagingDeployment(input)).toBe(false);
    expect(realNotificationsEnabled(input)).toBe(true);
  });

  test('flag staging sull’URL di produzione non accende lo staging', () => {
    const input = {
      appEnv: 'staging',
      supabaseUrl: `https://${PROD_SUPABASE_REF}.supabase.co`,
      anonKey: 'anon',
    };
    const runtime = readRuntimeEnv(input);
    expect(runtime.isStaging).toBe(false);
    expect(runtime.stagingPointsAtProduction).toBe(true);
    expect(realNotificationsEnabled(input)).toBe(true);
  });

  test('una anon key JWT col ref di produzione conta come produzione', () => {
    const key = jwt({ ref: PROD_SUPABASE_REF, role: 'anon' });
    expect(jwtRef(key)).toBe(PROD_SUPABASE_REF);
    expect(textPointsAtProduction('https://staging-example.supabase.co', key)).toBe(true);
    expect(textPointsAtProduction(undefined, `https://${PROD_SITE_HOST}`)).toBe(true);
  });

  test('la publishable key vale se l’anon è vuota', () => {
    const runtime = readRuntimeEnv({
      supabaseUrl: 'https://staging-example.supabase.co',
      anonKey: '  ',
      publishableKey: 'sb_publishable_staging',
    });
    expect(runtime.supabaseKey).toBe('sb_publishable_staging');
  });
});

describe('contatti tracking', () => {
  test('fuori staging i link sono il numero pubblico, e sono solo link', () => {
    const links = buildSupportLinks({
      staging: false,
      orderLabel: 'Ordine #7',
      publicPhoneHref: 'tel:+3905221717681',
      publicWhatsappDigits: '3905221717681',
    });
    expect(links.phoneHref).toBe('tel:+3905221717681');
    expect(links.whatsappHref).toContain('https://wa.me/3905221717681?text=');
    expect(links.whatsappHref).toContain(encodeURIComponent("Ciao, ho una domanda sull'ordine Ordine #7"));
  });

  test('su staging i link non usano il numero della pizzeria', () => {
    const links = buildSupportLinks({
      staging: true,
      orderLabel: 'FAKE #1',
      publicPhoneHref: 'tel:+3905221717681',
      publicWhatsappDigits: '3905221717681',
    });
    expect(links.phoneHref).toBe('tel:+390000000000');
    expect(links.whatsappHref).toContain('https://wa.me/390000000000?text=');
    expect(links.whatsappHref).not.toContain('3905221717681');
  });
});

describe('seed staging', () => {
  const ok = {
    EXPO_PUBLIC_APP_ENV: 'staging',
    EXPO_PUBLIC_SUPABASE_URL: 'https://staging-example.supabase.co',
    EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-staging',
    SUPABASE_SERVICE_ROLE_KEY: 'service-staging',
    STAGING_SEED_CONFIRM: 'SKIBIDI-ORDERS-STAGING',
  };

  test('accetta un progetto che non è produzione', () => {
    expect(stagingSeedRefusals(ok)).toEqual([]);
  });

  test('rifiuta URL, chiave e conferma sbagliata', () => {
    expect(stagingSeedRefusals({ ...ok, EXPO_PUBLIC_APP_ENV: 'production' }).length).toBeGreaterThan(0);
    expect(stagingSeedRefusals({ ...ok, STAGING_SEED_CONFIRM: 'si' }).length).toBeGreaterThan(0);
    expect(
      stagingSeedRefusals({ ...ok, EXPO_PUBLIC_SUPABASE_URL: `https://${PROD_SUPABASE_REF}.supabase.co` }).join(' '),
    ).toMatch(/produzione/);
    expect(
      stagingSeedRefusals({ ...ok, SUPABASE_SERVICE_ROLE_KEY: jwt({ ref: PROD_SUPABASE_REF, role: 'service_role' }) }).join(' '),
    ).toMatch(/produzione/);
    expect(stagingSeedRefusals({ ...ok, SUPABASE_SERVICE_ROLE_KEY: '' }).join(' ')).toMatch(/SERVICE_ROLE/);
  });
});

describe('Skibidi Coin senza migration', () => {
  test('un RPC assente non è un errore di saldo', () => {
    expect(isLoyaltySchemaMissing({ code: 'PGRST202', message: 'Could not find the function public.loyalty_my_summary' })).toBe(true);
    expect(isLoyaltySchemaMissing({ message: 'function loyalty_my_summary() does not exist' })).toBe(true);
    expect(isLoyaltySchemaMissing({ message: 'Punti insufficienti' })).toBe(false);
  });
});
