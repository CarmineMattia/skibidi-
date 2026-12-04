/**
 * Orari di ritiro letti da Admin → Orari negozio
 * (`companies.settings.orderCapacity`). Nessun orario di una pizzeria è
 * scritto qui: il chiamante passa gli orari appena letti.
 *
 * Il controllo che blocca davvero l'ordine è nel database
 * (`assert_order_business_hours`). Queste funzioni tengono il checkout
 * allineato a quella regola e spiegano al cliente perché la fascia non va.
 */
import { getNextOpening, isOpenAt, type WeeklyBusinessHours } from '@/lib/utils/businessHours';

export const ORDER_HOURS_CODES = ['ORDER_HOURS_PAUSED', 'ORDER_HOURS_CLOSED', 'ORDER_HOURS_SLOT'] as const;
export type OrderHoursCode = (typeof ORDER_HOURS_CODES)[number];

/** Frasi italiane identiche al DETAIL di assert_order_business_hours. */
export const HOURS_COPY_IT = {
  pausedUntil: (hm: string) => `Ordini in pausa fino alle ${hm}.`,
  closed: 'Questo ristorante non sta accettando ordini al momento.',
  outside: 'Il ristorante è chiuso in base agli orari di apertura.',
  outsideNext: (hm: string) => `Il ristorante è chiuso in base agli orari di apertura. Prossima apertura alle ${hm}.`,
  past: 'Questo orario di ritiro è passato. Scegli un altro orario ancora valido.',
  invalid: 'Orario di ritiro non valido. Scegli un altro orario.',
  disabled: 'Questa fascia oraria è disattivata dal ristorante.',
} as const;

const HOURS_COPY_EN = {
  pausedUntil: (hm: string) => `Orders are paused until ${hm}.`,
  closed: 'This restaurant is not taking orders right now.',
  outside: 'The restaurant is currently closed based on working hours.',
  outsideNext: (hm: string) => `The restaurant is currently closed based on working hours. Next opening at ${hm}.`,
  past: 'This pickup time has already passed. Choose another time that is still open.',
  invalid: 'That pickup time is not valid. Choose another time.',
  disabled: 'This time slot is disabled by the restaurant.',
} as const;

export type PickupSlot = { iso: string; label: string; key: string };

export type PickupAssessment =
  | { ok: true }
  | { ok: false; code: OrderHoursCode; message: string; keepCart: true; step: 'time' };

export function formatPickupLabel(date: Date): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function pickupSlotKey(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatHm(date: Date): string {
  return pickupSlotKey(date);
}

export function floorToPickupWindow(target: Date, windowMinutes: number): Date {
  const normalizedWindow = Math.max(5, windowMinutes);
  const copy = new Date(target);
  copy.setSeconds(0, 0);
  const roundedMinutes = Math.floor(copy.getMinutes() / normalizedWindow) * normalizedWindow;
  copy.setMinutes(roundedMinutes);
  return copy;
}

export function pickupSchedulingBase(now: Date, windowMinutes: number): Date {
  return floorToPickupWindow(new Date(now.getTime() + Math.max(5, windowMinutes) * 60_000), windowMinutes);
}

export function listPickupSlots(
  schedulingBase: Date,
  windowMinutes: number,
  businessHours: WeeklyBusinessHours,
  slotCount = 18,
): PickupSlot[] {
  const slots: PickupSlot[] = [];
  const step = Math.max(5, windowMinutes) * 60_000;
  for (let index = 0; index < slotCount; index += 1) {
    const slot = new Date(schedulingBase.getTime() + index * step);
    if (!isOpenAt(slot, businessHours)) continue;
    slots.push({
      iso: slot.toISOString(),
      label: formatPickupLabel(slot),
      key: pickupSlotKey(slot),
    });
  }
  return slots;
}

export function fulfillmentNoteToken(iso: string): string {
  return `[FULFILLMENT:${iso}]`;
}

function copyFor(language: 'it' | 'en') {
  return language === 'en' ? HOURS_COPY_EN : HOURS_COPY_IT;
}

function parsePause(value: string | null): Date | null {
  if (!value || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Stessa decisione del server, sull'orario appena riletto.
 * La pausa blocca qualunque fascia. La fascia richiesta deve cadere dentro
 * gli intervalli correnti (fine esclusa, come isOpenAt).
 */
export function assessPickup(input: {
  now: Date;
  requested: Date | null;
  acceptingOrders: boolean;
  ordersPausedUntil: string | null;
  businessHours: WeeklyBusinessHours;
  disabledTimeSlots?: string[];
  language?: 'it' | 'en';
}): PickupAssessment {
  const language = input.language === 'en' ? 'en' : 'it';
  const copy = copyFor(language);
  const until = parsePause(input.ordersPausedUntil);
  const paused = !input.acceptingOrders || (until !== null && until.getTime() > input.now.getTime());
  if (paused) {
    return {
      ok: false,
      code: until ? 'ORDER_HOURS_PAUSED' : 'ORDER_HOURS_CLOSED',
      message: until ? copy.pausedUntil(formatHm(until)) : copy.closed,
      keepCart: true,
      step: 'time',
    };
  }

  const when = input.requested ?? input.now;
  if (input.requested && input.requested.getTime() < input.now.getTime() - 2 * 60_000) {
    return { ok: false, code: 'ORDER_HOURS_SLOT', message: copy.past, keepCart: true, step: 'time' };
  }
  if (!isOpenAt(when, input.businessHours)) {
    const next = getNextOpening(when, input.businessHours);
    const message = next && next.getTime() > input.now.getTime()
      ? copy.outsideNext(formatHm(next))
      : copy.outside;
    return { ok: false, code: 'ORDER_HOURS_SLOT', message, keepCart: true, step: 'time' };
  }
  if (input.requested && input.disabledTimeSlots?.includes(pickupSlotKey(input.requested))) {
    return { ok: false, code: 'ORDER_HOURS_SLOT', message: copy.disabled, keepCart: true, step: 'time' };
  }
  return { ok: true };
}

export function customerHoursNotice(reason: string, language: 'it' | 'en' = 'it'): string {
  const note = language === 'en'
    ? 'Your cart is still here: choose another time that is still open.'
    : 'Il carrello è ancora qui: scegli un altro orario ancora valido.';
  return reason.includes(note) ? reason : `${reason} ${note}`;
}

/** Errori di disponibilità già mostrati dal checkout, da ignorare se la rilettura dice che la fascia è aperta. */
export function isHoursAvailabilityCopy(message: string): boolean {
  return /orari di apertura|working hours|in pausa|paused until|non sta accettando|not taking orders|orario di ritiro|pickup time|carrello è ancora qui|cart is still here|fascia oraria è disattivata|time slot is disabled/i.test(message);
}

export class OrderHoursError extends Error {
  readonly code: OrderHoursCode;
  readonly keepCart = true;
  constructor(message: string, code: OrderHoursCode) {
    super(message);
    this.name = 'OrderHoursError';
    this.code = code;
  }
}

export function isOrderHoursError(error: unknown): error is OrderHoursError {
  return error instanceof OrderHoursError;
}

const FALLBACK_IT: Record<OrderHoursCode, string> = {
  ORDER_HOURS_PAUSED: 'Ordini in pausa. Il carrello è ancora qui: scegli un altro orario quando la pizzeria riapre.',
  ORDER_HOURS_CLOSED: HOURS_COPY_IT.closed,
  ORDER_HOURS_SLOT: HOURS_COPY_IT.outside,
};

/**
 * Traduce l'errore di create_order_with_items. Il testo mostrato è il DETAIL
 * del server (il motivo), non un messaggio generico.
 */
export function toOrderHoursError(
  error: { message?: string | null; details?: string | null } | null | undefined,
): OrderHoursError | null {
  if (!error) return null;
  const blob = `${error.message ?? ''}\n${error.details ?? ''}`;
  const code = ORDER_HOURS_CODES.find((candidate) => blob.includes(candidate));
  if (!code) return null;
  const detail = error.details?.trim();
  const message = detail && !ORDER_HOURS_CODES.some((candidate) => detail.includes(candidate))
    ? detail
    : FALLBACK_IT[code];
  return new OrderHoursError(message, code);
}
