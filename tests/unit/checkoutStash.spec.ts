import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/supabase', () => ({
  supabase: { rpc: vi.fn() },
}));

import { supabase } from '@/lib/api/supabase';
import { authRedirectTypeFromLocation } from '../../lib/auth/authRedirect';
import { CHECKOUT_STASH_FAILED, claimCheckoutStash, sanitizeStashCart, stashCheckoutBeforeMagicLink } from '../../lib/auth/checkoutStash';
import { rememberAuthReturn } from '../../lib/auth/customerLogin';

const rpc = supabase.rpc as unknown as ReturnType<typeof vi.fn>;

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

const margherita = {
  product: { id: 'margherita', name: 'Margherita', price: 7.5 },
  quantity: 2,
  notes: 'senza cipolla',
  modifiers: ['extra mozzarella'],
};

describe('magic link redirect type', () => {
  it('reads the email type and ignores a Google hash', () => {
    expect(authRedirectTypeFromLocation('https://preview.example.test/login#access_token=a&type=magiclink')).toBe('magiclink');
    expect(authRedirectTypeFromLocation('https://preview.example.test/login#access_token=a&type=signup')).toBe('signup');
    expect(authRedirectTypeFromLocation('https://preview.example.test/login#access_token=a&token_type=bearer')).toBeNull();
    expect(authRedirectTypeFromLocation('https://preview.example.test/login#type=recovery&access_token=a')).toBeNull();
    expect(authRedirectTypeFromLocation('https://preview.example.test/login')).toBeNull();
    expect(authRedirectTypeFromLocation('not a url')).toBeNull();
  });
});

describe('checkout stash', () => {
  beforeEach(() => {
    rpc.mockReset();
    installLocalStorage();
  });

  it('keeps a cart the database would accept and drops a bad one', () => {
    expect(sanitizeStashCart([margherita])).toEqual([margherita]);
    expect(sanitizeStashCart([{ ...margherita, quantity: 0 }])).toEqual([]);
    expect(sanitizeStashCart([])).toEqual([]);
    expect(sanitizeStashCart([{ product: { id: 'x', name: 'X', price: 1 }, quantity: 1, notes: 'a'.repeat(501) }])).toEqual([]);
  });

  it('writes the cart for that email and does not send when the write fails', async () => {
    const store = installLocalStorage();
    store.set('ambrosia.cart.v1', JSON.stringify([margherita]));
    rememberAuthReturn('/one-screen-checkout');
    rpc.mockResolvedValue({ error: null });

    await stashCheckoutBeforeMagicLink('  Cliente@Email.it ');

    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe('stash_checkout_for_email');
    expect(rpc.mock.calls[0][1].p_email).toBe('cliente@email.it');
    expect(rpc.mock.calls[0][1].p_return_path).toBe('/one-screen-checkout');
    expect(rpc.mock.calls[0][1].p_cart).toEqual([margherita]);
    expect(JSON.stringify(rpc.mock.calls[0][1])).not.toContain('password');

    rpc.mockResolvedValue({ error: { message: 'Could not find the function' } });
    await expect(stashCheckoutBeforeMagicLink('cliente@email.it')).rejects.toThrow(CHECKOUT_STASH_FAILED);
  });

  it('skips the write when the cart is empty', async () => {
    await stashCheckoutBeforeMagicLink('cliente@email.it');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('claims only a valid cart and path', async () => {
    rpc.mockResolvedValue({
      data: { items: [margherita], returnPath: '/modal' },
      error: null,
    });
    await expect(claimCheckoutStash()).resolves.toEqual({
      items: [margherita],
      returnPath: '/modal',
    });

    rpc.mockResolvedValue({
      data: { items: [margherita], returnPath: '/login' },
      error: null,
    });
    await expect(claimCheckoutStash()).resolves.toBeNull();

    rpc.mockResolvedValue({ data: null, error: { message: 'nope' } });
    await expect(claimCheckoutStash()).resolves.toBeNull();
  });
});
