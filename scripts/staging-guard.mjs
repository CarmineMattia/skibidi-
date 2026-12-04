/**
 * Guardia condivisa dallo script di seed. Non importa il codice dell'app:
 * lo script deve poter girare con node puro.
 * Tieni PROD_SUPABASE_REF allineato a lib/config/runtimeEnv.ts.
 */

export const PROD_SUPABASE_REF = 'zqubwvhstobaugifzoyb';
export const PROD_SITE_HOST = 'skibidi-eight-virid.vercel.app';
export const STAGING_SEED_CONFIRM = 'SKIBIDI-ORDERS-STAGING';

export function jwtRef(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    return typeof json.ref === 'string' ? json.ref.toLowerCase() : null;
  } catch {
    return null;
  }
}

function mentionsProduction(value) {
  if (!value) return false;
  const text = String(value).toLowerCase();
  return text.includes(PROD_SUPABASE_REF) || text.includes(PROD_SITE_HOST) || jwtRef(value) === PROD_SUPABASE_REF;
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {string[]} motivi del rifiuto. Vuoto = si può seminare.
 */
export function stagingSeedRefusals(env) {
  const problems = [];
  const appEnv = (env.EXPO_PUBLIC_APP_ENV || '').trim().toLowerCase();
  const url = (env.EXPO_PUBLIC_SUPABASE_URL || env.SUPABASE_URL || '').trim();
  const confirm = env.STAGING_SEED_CONFIRM || '';
  const service = env.SUPABASE_SERVICE_ROLE_KEY || '';
  const anon = env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
  const publishable = env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';

  if (appEnv !== 'staging') problems.push('EXPO_PUBLIC_APP_ENV deve essere staging');
  if (confirm !== STAGING_SEED_CONFIRM) {
    problems.push(`STAGING_SEED_CONFIRM deve essere ${STAGING_SEED_CONFIRM}`);
  }
  if (!url) problems.push('EXPO_PUBLIC_SUPABASE_URL è obbligatorio');
  if (!service) problems.push('SUPABASE_SERVICE_ROLE_KEY manca (solo nell’ambiente, mai nel repo)');
  if (!anon && !publishable) {
    problems.push('serve EXPO_PUBLIC_SUPABASE_ANON_KEY oppure EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  }
  for (const [name, value] of [
    ['URL', url],
    ['service role', service],
    ['anon key', anon],
    ['publishable key', publishable],
  ]) {
    if (mentionsProduction(value)) problems.push(`${name} punta al progetto di produzione`);
  }
  return problems;
}
