import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { WeeklyBusinessHours } from '../../lib/utils/businessHours';
import {
  HOURS_COPY_IT,
  assessPickup,
  customerHoursNotice,
  listPickupSlots,
  pickupSchedulingBase,
  toOrderHoursError,
} from '../../lib/checkout/adminHours';

function local(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

function hoursFor(day: number, intervals: { start: string; end: string }[], enabled = true): WeeklyBusinessHours {
  return Array.from({ length: 7 }, (_, index) => (
    index === day
      ? { enabled, intervals: enabled ? intervals : [] }
      : { enabled: false, intervals: [] }
  ));
}

describe('pickup slots follow the admin timetable', () => {
  it('keeps a slot before closing and drops the closing minute', () => {
    const now = local(2026, 12, 4, 22, 15);
    const day = now.getDay();
    const hours = hoursFor(day, [{ start: '18:00', end: '22:30' }]);
    const slots = listPickupSlots(pickupSchedulingBase(now, 10), 10, hours);
    expect(slots.map((slot) => slot.key)).toContain('22:20');
    expect(slots.map((slot) => slot.key)).not.toContain('22:30');
    expect(slots.map((slot) => slot.key)).not.toContain('22:40');
  });

  it('offers no slot in a gap and names the next opening', () => {
    const now = local(2026, 12, 4, 14, 35);
    const day = now.getDay();
    const hours = hoursFor(day, [
      { start: '12:00', end: '14:00' },
      { start: '18:00', end: '22:30' },
    ]);
    const slots = listPickupSlots(pickupSchedulingBase(now, 10), 10, hours);
    expect(slots.map((slot) => slot.key)).not.toContain('14:40');
    const decision = assessPickup({
      now,
      requested: local(2026, 12, 4, 14, 40),
      acceptingOrders: true,
      ordersPausedUntil: null,
      businessHours: hours,
    });
    expect(decision).toMatchObject({
      ok: false,
      code: 'ORDER_HOURS_SLOT',
      keepCart: true,
      step: 'time',
      message: HOURS_COPY_IT.outsideNext('18:00'),
    });
  });

  it('uses whatever week the admin saved, not one fixed timetable', () => {
    const now = local(2026, 12, 7, 10, 0);
    const day = now.getDay();
    const morning = hoursFor(day, [{ start: '09:00', end: '12:00' }]);
    const evening = hoursFor(day, [{ start: '18:00', end: '22:30' }]);
    const requested = local(2026, 12, 7, 10, 30);
    expect(assessPickup({
      now, requested, acceptingOrders: true, ordersPausedUntil: null, businessHours: morning,
    })).toEqual({ ok: true });
    expect(assessPickup({
      now, requested, acceptingOrders: true, ordersPausedUntil: null, businessHours: evening,
    }).ok).toBe(false);
  });

  it('treats a pause as closed even when the slot is inside the timetable', () => {
    const now = local(2026, 12, 4, 19, 0);
    const hours = hoursFor(now.getDay(), [{ start: '18:00', end: '22:30' }]);
    const decision = assessPickup({
      now,
      requested: local(2026, 12, 4, 19, 20),
      acceptingOrders: false,
      ordersPausedUntil: local(2026, 12, 4, 19, 45).toISOString(),
      businessHours: hours,
    });
    expect(decision).toMatchObject({
      ok: false,
      code: 'ORDER_HOURS_PAUSED',
      keepCart: true,
      message: HOURS_COPY_IT.pausedUntil('19:45'),
    });
  });

  it('rejects a slot that has already passed and keeps the cart', () => {
    const now = local(2026, 12, 4, 19, 30);
    const hours = hoursFor(now.getDay(), [{ start: '18:00', end: '22:30' }]);
    const decision = assessPickup({
      now,
      requested: local(2026, 12, 4, 19, 0),
      acceptingOrders: true,
      ordersPausedUntil: null,
      businessHours: hours,
    });
    expect(decision).toMatchObject({ ok: false, keepCart: true, step: 'time', message: HOURS_COPY_IT.past });
    expect(customerHoursNotice(decision.ok ? '' : decision.message)).toContain('Il carrello è ancora qui');
  });
});

describe('server hours rejection', () => {
  it('shows the server detail and does not ask the checkout to drop the cart', () => {
    const error = toOrderHoursError({
      message: 'ORDER_HOURS_PAUSED',
      details: 'Ordini in pausa fino alle 19:45.',
    });
    expect(error).toMatchObject({
      message: 'Ordini in pausa fino alle 19:45.',
      code: 'ORDER_HOURS_PAUSED',
      keepCart: true,
    });
  });

  it('ignores unrelated database errors', () => {
    expect(toOrderHoursError({ message: 'Invalid order lines', details: 'ORDER_PRODUCT_UNAVAILABLE' })).toBeNull();
  });
});

describe('checkout wiring', () => {
  const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../../', file), 'utf8');

  it('standard and quick checkout re-read admin hours before confirm', () => {
    for (const file of ['app/modal.tsx', 'app/one-screen-checkout.tsx']) {
      const source = read(file);
      expect(source).toContain('refreshOrderSettings');
      expect(source).toContain('assessPickup');
      expect(source).toContain('isOrderHoursError');
      expect(source).toContain('customerHoursNotice');
    }
  });

  it('a rejected slot does not clear the cart', () => {
    const modal = read('app/modal.tsx');
    const rejection = modal.slice(modal.indexOf('const showHoursRejection'), modal.indexOf('const handlePayment'));
    expect(rejection).toContain("setStep('time')");
    expect(rejection).not.toContain('clearCart');
    const hoursBranch = modal.slice(modal.indexOf('isOrderHoursError(error) && error.keepCart'));
    expect(hoursBranch).toContain('showHoursRejection(error.message)');
    expect(hoursBranch.slice(0, hoursBranch.indexOf('await complete(false)'))).not.toContain('clearCart');
    const quick = read('app/one-screen-checkout.tsx');
    const quickBranch = quick.slice(quick.indexOf('isOrderHoursError(error) && error.keepCart'));
    expect(quickBranch.slice(0, quickBranch.indexOf('if (hoursMessage) return'))).not.toContain('clearCart');
  });
});

describe('migration 20261204134249', () => {
  const sql = fs.readFileSync(
    path.resolve(__dirname, '../../supabase/migrations/20261204134249_order_business_hours_guard.sql'),
    'utf8',
  );

  it('is newer than the last migration recorded on prod', () => {
    expect('20261204134249' > '20261113103218').toBe(true);
    expect(sql).toContain('assert_order_business_hours');
    expect(sql).toContain('PERFORM public.assert_order_business_hours(v_company, p_order);');
  });

  it('does not hardcode a pizzeria timetable or write company settings', () => {
    expect(sql).not.toContain('00000000-0000-0000-0000-000000000001');
    expect(sql).not.toMatch(/UPDATE\s+public\.companies/i);
    expect(sql).not.toContain('12:00');
    expect(sql).not.toContain('22:30');
  });
});
