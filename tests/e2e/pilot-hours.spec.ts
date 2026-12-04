import { expect, test } from '@playwright/test';
import { mockEmptyBackend } from './fixtures/mockBackend';
import { mockLoggedInCustomer } from './fixtures/mockSession';

test.use({ timezoneId: 'Europe/Rome' });
test.beforeEach(async ({ page }) => {
  await mockEmptyBackend(page);
  await mockLoggedInCustomer(page);
  const businessHours = Array.from({ length: 7 }, (_, day) => ({
    enabled: day !== 1,
    intervals: day === 1 ? [] : [
      ...(day >= 2 && day <= 5 ? [{ start: '12:00', end: '14:00' }] : []),
      { start: '18:00', end: '22:30' },
    ],
  }));
  await page.route('**/rest/v1/companies?**', r => r.fulfill({
    json: { id: '00000000-0000-0000-0000-000000000001', settings: { orderCapacity: { businessHours } } },
  }));
  await page.addInitScript(schedule => {
    localStorage.setItem('skibidi_order_capacity_settings', JSON.stringify({ businessHours: schedule }));
    const authKey = Object.keys(localStorage).find(key => key.startsWith('sb-') && key.endsWith('-auth-token'));
    if (authKey) {
      const session = JSON.parse(localStorage.getItem(authKey)!);
      session.expires_at = Math.floor(Date.now() / 1000) + 3600;
      localStorage.setItem(authKey, JSON.stringify(session));
    }
    localStorage.setItem('ambrosia.cart.v1', JSON.stringify([
      { product: { id: 'pizza-test', company_id: '00000000-0000-0000-0000-000000000001', name: 'Diavola', price: 8.5, active: true }, quantity: 1 },
    ]));
  }, businessHours);
});
test('checkout lists in-hours pickup slots but not slots at or after closing', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-04T22:15:00+01:00'));
  await page.goto('/modal');
  await page.getByText('Da asporto', { exact: true }).first().click();
  await page.getByText('Continua', { exact: true }).last().click();
  await expect(page.getByRole('button', { name: '22:20', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '22:30', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '22:40', exact: true })).toHaveCount(0);
});
test('checkout does not offer a 14:40 pickup during the lunch-to-dinner closure', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-04T14:35:00+01:00'));
  await page.goto('/modal');
  await page.getByText('Da asporto', { exact: true }).first().click();
  await page.getByText('Continua', { exact: true }).last().click();
  await expect(page.getByText(/chiuso in base agli orari di apertura/i)).toContainText('18:00');
  await expect(page.getByRole('button', { name: '14:40', exact: true })).toHaveCount(0);
});
