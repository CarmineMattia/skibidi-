/**
 * Accesso cliente: Google (invariato) e magic link email, senza password.
 *
 * Redirect esatto, senza query string, da aggiungere in Supabase Auth
 * (Redirect URLs) per ogni origine usata, preview compresa:
 *   {origin}/login
 * Esempi: https://<host-preview>/login , http://localhost:8081/login ,
 * http://127.0.0.1:8081/login . Il nativo resta pizzeriaambrosia://login
 * (o EXPO_PUBLIC_AUTH_REDIRECT_URL). Supabase aggiunge da solo l'hash con
 * i token (flow implicito del client): non va messo in allowlist.
 *
 * Il carrello di questo browser resta in localStorage (`ambrosia.cart.v1`).
 * Google, nello stesso browser, torna al checkout salvato in
 * `ambrosia.authReturn.v1` (/modal oppure /one-screen-checkout).
 * Il magic link può aprirsi in un altro browser: il carrello per quel caso
 * sta su checkout_auth_stash, non nell'URL.
 */

import { readJsonStorage, removeStorageKey, writeJsonStorage } from '@/lib/utils/storage';

export const WEB_AUTH_REDIRECT_PATH = '/login';
export const NATIVE_AUTH_REDIRECT =
  process.env.EXPO_PUBLIC_AUTH_REDIRECT_URL ?? 'pizzeriaambrosia://login';

export const MAGIC_LINK_BUTTON_LABEL = 'Accedi via email';
export const GOOGLE_BUTTON_LABEL = 'Continua con Google';
export const MAGIC_LINK_SENT_COPY =
  'Controlla la posta su questo telefono e apri il link. Ritrovi il carrello e torni al checkout da cui sei partito.';

const AUTH_RETURN_KEY = 'ambrosia.authReturn.v1';
const AUTH_RETURN_TTL_MS = 30 * 60 * 1000;

export type CheckoutReturnPath = '/modal' | '/one-screen-checkout';

const CHECKOUT_PATHS = new Set<CheckoutReturnPath>(['/modal', '/one-screen-checkout']);

type StoredReturn = { path: CheckoutReturnPath; expiresAt: number };

export function webAuthRedirectUrl(origin: string): string {
  const base = origin.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/?#]+$/.test(base)) {
    throw new Error('Origine di accesso non valida.');
  }
  return `${base}${WEB_AUTH_REDIRECT_PATH}`;
}

export function authReturnForSegment(segment: string | undefined): CheckoutReturnPath | null {
  if (segment === 'modal') return '/modal';
  if (segment === 'one-screen-checkout') return '/one-screen-checkout';
  return null;
}

export function sanitizeAuthReturn(value: unknown): CheckoutReturnPath | null {
  if (typeof value !== 'string') return null;
  const path = value.split('?')[0]?.split('#')[0] ?? '';
  if (!CHECKOUT_PATHS.has(path as CheckoutReturnPath)) return null;
  return path as CheckoutReturnPath;
}

export function rememberAuthReturn(path: string): void {
  const safe = sanitizeAuthReturn(path);
  if (!safe) return;
  writeJsonStorage(
    AUTH_RETURN_KEY,
    { path: safe, expiresAt: Date.now() + AUTH_RETURN_TTL_MS } satisfies StoredReturn,
    'local'
  );
}

export function peekAuthReturn(now = Date.now()): CheckoutReturnPath | null {
  const pending = readJsonStorage<StoredReturn>(AUTH_RETURN_KEY, 'local');
  if (!pending || !Number.isFinite(pending.expiresAt) || pending.expiresAt <= now) return null;
  return sanitizeAuthReturn(pending.path);
}

export function consumeAuthReturn(now = Date.now()): CheckoutReturnPath | null {
  const pending = readJsonStorage<StoredReturn>(AUTH_RETURN_KEY, 'local');
  removeStorageKey(AUTH_RETURN_KEY, 'local');
  if (!pending || !Number.isFinite(pending.expiresAt) || pending.expiresAt <= now) return null;
  return sanitizeAuthReturn(pending.path);
}

export function normalizeMagicLinkEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  if (trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    throw new Error('Inserisci un’email valida.');
  }
  return trimmed;
}

/** Argomenti di signInWithOtp. Nessuna password. */
export function magicLinkSignInArgs(email: string, emailRedirectTo: string) {
  const redirect = emailRedirectTo.trim();
  if (!redirect || redirect.includes(' ') || /[\r\n]/.test(redirect)) {
    throw new Error('Indirizzo di ritorno non valido.');
  }
  return {
    email: normalizeMagicLinkEmail(email),
    options: {
      emailRedirectTo: redirect,
      shouldCreateUser: true as const,
    },
  };
}
