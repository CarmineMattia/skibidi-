import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_BUTTON_LABEL,
  MAGIC_LINK_BUTTON_LABEL,
  MAGIC_LINK_SENT_COPY,
  authReturnForSegment,
  consumeAuthReturn,
  magicLinkSignInArgs,
  normalizeMagicLinkEmail,
  peekAuthReturn,
  rememberAuthReturn,
  sanitizeAuthReturn,
  webAuthRedirectUrl,
} from '../../lib/auth/customerLogin';

function installLocalStorage() {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal('window', { localStorage, sessionStorage: localStorage });
  vi.stubGlobal('localStorage', localStorage);
  return store;
}

describe('customer login redirect', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps Google and adds the email magic-link label', () => {
    expect(GOOGLE_BUTTON_LABEL).toBe('Continua con Google');
    expect(MAGIC_LINK_BUTTON_LABEL).toBe('Accedi via email');
    expect(MAGIC_LINK_SENT_COPY).toContain('questo telefono');
    expect(MAGIC_LINK_SENT_COPY.toLowerCase()).not.toContain('stesso browser');
  });

  it('builds the exact /login redirect on the current origin', () => {
    expect(webAuthRedirectUrl('https://preview.example.test')).toBe('https://preview.example.test/login');
    expect(webAuthRedirectUrl('http://localhost:8081/')).toBe('http://localhost:8081/login');
    expect(() => webAuthRedirectUrl('https://evil.test/login')).toThrow();
    expect(() => webAuthRedirectUrl('javascript:alert(1)')).toThrow();
  });

  it('remembers only the two checkout paths', () => {
    expect(authReturnForSegment('modal')).toBe('/modal');
    expect(authReturnForSegment('one-screen-checkout')).toBe('/one-screen-checkout');
    expect(authReturnForSegment('login')).toBeNull();
    expect(sanitizeAuthReturn('/modal')).toBe('/modal');
    expect(sanitizeAuthReturn('/one-screen-checkout?x=1')).toBe('/one-screen-checkout');
    expect(sanitizeAuthReturn('https://evil.test/modal')).toBeNull();
    expect(sanitizeAuthReturn('//evil.test/modal')).toBeNull();
    expect(sanitizeAuthReturn('/login')).toBeNull();
    expect(sanitizeAuthReturn('/menu')).toBeNull();
  });

  it('round-trips the checkout path in localStorage and drops an expired one', () => {
    installLocalStorage();
    rememberAuthReturn('/modal');
    expect(peekAuthReturn()).toBe('/modal');
    expect(consumeAuthReturn()).toBe('/modal');
    expect(consumeAuthReturn()).toBeNull();

    rememberAuthReturn('/one-screen-checkout');
    expect(consumeAuthReturn(Date.now() + 31 * 60 * 1000)).toBeNull();
  });

  it('sends a magic link with no password', () => {
    const args = magicLinkSignInArgs('  Cliente@Email.it ', 'https://preview.example.test/login');
    expect(args.email).toBe('cliente@email.it');
    expect(args.options.emailRedirectTo).toBe('https://preview.example.test/login');
    expect(args.options.shouldCreateUser).toBe(true);
    expect(args).not.toHaveProperty('password');
    expect(args.options).not.toHaveProperty('password');
    expect(() => normalizeMagicLinkEmail('non-una-email')).toThrow(/email valida/);
  });
});
