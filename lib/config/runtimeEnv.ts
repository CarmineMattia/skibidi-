/**
 * Ambiente di esecuzione letto dalle variabili EXPO_PUBLIC_*.
 * Expo inlinea solo gli accessi scritti per intero (`process.env.EXPO_PUBLIC_…`).
 *
 * Staging è attivo solo se EXPO_PUBLIC_APP_ENV=staging E l'URL/chiave non sono
 * il progetto di produzione. Un flag staging puntato alla produzione non
 * accende il badge, il login di prova o lo spegnimento di Turnstile.
 */

export const PROD_SUPABASE_REF = 'zqubwvhstobaugifzoyb';
export const PROD_SITE_HOST = 'skibidi-eight-virid.vercel.app';

export type RuntimeEnvInput = {
  appEnv?: string;
  supabaseUrl?: string;
  anonKey?: string;
  publishableKey?: string;
};

export type RuntimeConfig = {
  appEnv: string;
  supabaseUrl: string;
  supabaseKey: string;
  /** Staging vero: flag staging e target diverso dalla produzione. */
  isStaging: boolean;
  /** Flag staging insieme a URL o chiave del progetto di produzione. */
  stagingPointsAtProduction: boolean;
};

function defaultInput(): RuntimeEnvInput {
  return {
    appEnv: process.env.EXPO_PUBLIC_APP_ENV,
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    anonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    publishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  };
}

export function jwtRef(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = JSON.parse(globalThis.atob(padded)) as { ref?: unknown };
    return typeof json.ref === 'string' ? json.ref.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function textPointsAtProduction(...values: Array<string | undefined>): boolean {
  const haystack = values.filter(Boolean).join('\n').toLowerCase();
  if (haystack.includes(PROD_SUPABASE_REF) || haystack.includes(PROD_SITE_HOST)) return true;
  return values.some((value) => jwtRef(value) === PROD_SUPABASE_REF);
}

export function readRuntimeEnv(input: RuntimeEnvInput = defaultInput()): RuntimeConfig {
  const appEnv = (input.appEnv ?? '').trim().toLowerCase();
  const supabaseUrl = (input.supabaseUrl ?? '').trim();
  const anonKey = (input.anonKey ?? '').trim();
  const publishableKey = (input.publishableKey ?? '').trim();
  const supabaseKey = anonKey || publishableKey;
  const stagingPointsAtProduction =
    appEnv === 'staging' && textPointsAtProduction(supabaseUrl, anonKey, publishableKey);
  const isStaging = appEnv === 'staging' && !stagingPointsAtProduction && !textPointsAtProduction(supabaseUrl, supabaseKey);
  return { appEnv, supabaseUrl, supabaseKey, isStaging, stagingPointsAtProduction };
}

export function isStagingDeployment(input?: RuntimeEnvInput): boolean {
  return readRuntimeEnv(input).isStaging;
}

/**
 * Invii reali (email, SMS, WhatsApp automatico, Turnstile).
 * Su staging è sempre falso. In questo codice non c'è un mittente email/SMS:
 * la funzione è il punto unico che un invio futuro deve consultare.
 */
export function realNotificationsEnabled(input?: RuntimeEnvInput): boolean {
  return !isStagingDeployment(input);
}
