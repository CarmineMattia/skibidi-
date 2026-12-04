/**
 * Magic-link cart, for the browser that opens the email.
 * localStorage does not cross from Chrome/Safari into a mail in-app browser.
 * The redirect stays exactly {origin}/login, so the cart goes to
 * checkout_auth_stash keyed by the email, and comes back only for that user.
 * Google keeps the localStorage path and does not claim this row.
 */

import { supabase } from '@/lib/api/supabase';
import { CART_STORAGE_KEY, type CartItem } from '@/lib/stores/CartContext';
import { readJsonStorage } from '@/lib/utils/storage';
import {
  normalizeMagicLinkEmail,
  peekAuthReturn,
  sanitizeAuthReturn,
  type CheckoutReturnPath,
} from '@/lib/auth/customerLogin';

export const CHECKOUT_STASH_FAILED =
  'Non siamo riusciti a tenere da parte il carrello. Riprova.';

const MAX_ITEMS = 40;
const MAX_BYTES = 48000;

function utf8Size(value: unknown): number {
  const json = JSON.stringify(value);
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(json).length;
  return json.length;
}

function sanitizeStashItem(value: unknown): CartItem | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as CartItem;
  const product = item.product;
  if (!product || typeof product !== 'object') return null;
  if (typeof product.id !== 'string' || product.id.length < 1 || product.id.length > 80) return null;
  if (typeof product.name !== 'string' || product.name.length < 1 || product.name.length > 200) return null;
  if (typeof product.price !== 'number' || !Number.isFinite(product.price) || product.price < 0 || product.price > 10000) {
    return null;
  }
  if (typeof item.quantity !== 'number' || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) {
    return null;
  }
  if (item.notes != null && (typeof item.notes !== 'string' || item.notes.length > 500)) return null;
  if (item.unitPriceOverride != null) {
    const override = item.unitPriceOverride;
    if (typeof override !== 'number' || !Number.isFinite(override) || override < 0 || override > 10000) return null;
  }
  if (item.modifiers != null) {
    if (!Array.isArray(item.modifiers) || item.modifiers.length > 20) return null;
    if (!item.modifiers.every((modifier) => typeof modifier === 'string' && modifier.length <= 80)) return null;
  }
  return item;
}

/** Same shape the database accepts. A single bad line rejects the whole cart. */
export function sanitizeStashCart(value: unknown): CartItem[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ITEMS) return [];
  const items: CartItem[] = [];
  for (const entry of value) {
    const clean = sanitizeStashItem(entry);
    if (!clean) return [];
    items.push(clean);
  }
  if (utf8Size(items) > MAX_BYTES) return [];
  return items;
}

type StashRpc = (
  fn: 'stash_checkout_for_email',
  args: { p_email: string; p_cart: CartItem[]; p_return_path: CheckoutReturnPath }
) => Promise<{ error: { message: string } | null }>;

type ClaimRpc = (fn: 'claim_checkout_stash') => Promise<{
  data: { items?: unknown; returnPath?: unknown } | null;
  error: { message: string } | null;
}>;

/**
 * Call before signInWithOtp. An empty cart skips the write and still sends
 * the link. A rejected cart, or a failed write, does not send the link.
 */
export async function stashCheckoutBeforeMagicLink(email: string): Promise<void> {
  const normalized = normalizeMagicLinkEmail(email);
  const raw = readJsonStorage<unknown>(CART_STORAGE_KEY, 'local');
  const hasLines = Array.isArray(raw) && raw.length > 0;
  const items = sanitizeStashCart(raw);
  if (!hasLines) return;
  if (items.length === 0) throw new Error(CHECKOUT_STASH_FAILED);

  const returnPath = peekAuthReturn() ?? '/modal';
  const { error } = await (supabase.rpc as unknown as StashRpc)('stash_checkout_for_email', {
    p_email: normalized,
    p_cart: items,
    p_return_path: returnPath,
  });
  if (error) throw new Error(CHECKOUT_STASH_FAILED);
}

export type ClaimedCheckout = { items: CartItem[]; returnPath: CheckoutReturnPath };

/** One shot, for the signed-in email. Null means there is nothing to restore. */
export async function claimCheckoutStash(): Promise<ClaimedCheckout | null> {
  const { data, error } = await (supabase.rpc as unknown as ClaimRpc)('claim_checkout_stash');
  if (error || !data) return null;
  const items = sanitizeStashCart(data.items);
  const returnPath = sanitizeAuthReturn(data.returnPath);
  if (items.length === 0 || !returnPath) return null;
  return { items, returnPath };
}
