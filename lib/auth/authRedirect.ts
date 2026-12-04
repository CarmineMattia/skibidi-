/**
 * The implicit auth flow puts the session in the URL hash and the Supabase
 * client wipes that hash asynchronously. The type has to be read first, so
 * a magic link can be told apart from Google (both land on /login).
 * The cart is never put in the hash or in a query string.
 */

export type EmailAuthRedirectType = 'magiclink' | 'signup';

export function authRedirectTypeFromLocation(href: string): EmailAuthRedirectType | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const type = hash.get('type') ?? url.searchParams.get('type');
  if (type === 'magiclink' || type === 'signup') return type;
  return null;
}

let didCapture = false;
let captured: EmailAuthRedirectType | null = null;

export function captureInitialAuthRedirect(): void {
  if (didCapture) return;
  if (typeof window === 'undefined' || typeof window.location?.href !== 'string') return;
  didCapture = true;
  captured = authRedirectTypeFromLocation(window.location.href);
}

export function isEmailLinkRedirect(): boolean {
  return captured === 'magiclink' || captured === 'signup';
}
