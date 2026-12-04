import { expect, test } from '@playwright/test';
import { MOCK_USER_ID, mockLoggedInAdmin, mockLoggedInCustomer } from './fixtures/mockSession';

// "I miei ordini" -> "Traccia ordine" must open the tracking page of THAT order,
// and /order-tracking without an order id must be a friendly empty state.
// Every backend request is mocked: no real orders, never prod.
const orderId = '00000000-0000-0000-0000-000000000031';
const row = {
  id: orderId,
  display_code: 'Ordine #7',
  status: 'pending',
  order_type: 'take_away',
  created_at: new Date().toISOString(),
  total_amount: 9.5,
  customer_id: MOCK_USER_ID,
  order_items: [],
};

test.describe('my orders and tracking entry points', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  let trackingCalls: string[];
  let orderQueries: string[];

  test.beforeEach(async ({ page }) => {
    trackingCalls = [];
    orderQueries = [];
    await page.route('**/rest/v1/**', (route) => route.fulfill({ json: [] }));
    await page.route('**/functions/v1/**', (route) => route.fulfill({ status: 503, json: { error: 'test only' } }));
    await page.route('**/rest/v1/orders?**', (route) => {
      orderQueries.push(route.request().url());
      return route.fulfill({ json: [row] });
    });
    await page.route('**/rest/v1/rpc/get_order_tracking', async (route) => {
      const body = route.request().postDataJSON() as { p_order_id?: string };
      trackingCalls.push(body?.p_order_id ?? '');
      return route.fulfill({ json: { ...row, order_items: undefined } });
    });
  });

  test('tracking without an order id: friendly empty state, no fake code, no server call', async ({ page }) => {
    await page.goto('/order-tracking');
    await expect(page.getByText('Scegli un ordine da tracciare')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Margherita #1')).toHaveCount(0);
    await expect(page.getByText('Stato dell’ordine non verificabile')).toHaveCount(0);
    await expect(page.getByText('Nuovo ordine')).toHaveCount(0);
    expect(trackingCalls).toHaveLength(0);
  });

  test('a tracking link with an order id shows that order, not the empty state', async ({ page }) => {
    await page.goto(`/order-tracking?orderId=${orderId}&orderType=take_away`);
    await expect(page.getByText('Ordine inviato. La cucina deve ancora accettarlo.')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Scegli un ordine da tracciare')).toHaveCount(0);
    expect(trackingCalls).toContain(orderId);
  });

  test('logged-in customer: orders list is filtered by own id and "Traccia ordine" opens that order', async ({ page }) => {
    await mockLoggedInCustomer(page);
    // Registered last: wins over the generic mocks above.
    await page.route('**/rest/v1/orders?**', (route) => {
      orderQueries.push(route.request().url());
      return route.fulfill({ json: [row] });
    });
    await page.goto('/two');
    await expect(page.getByText('Ordine #7')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('In attesa di conferma', { exact: true })).toBeVisible();
    await expect(page.getByText('Tracking live →')).toHaveCount(0);
    expect(orderQueries.length).toBeGreaterThan(0);
    for (const url of orderQueries) expect(decodeURIComponent(url)).toContain(`customer_id=eq.${MOCK_USER_ID}`);
    await page.getByRole('button', { name: 'Traccia Ordine #7' }).click();
    await expect(page).toHaveURL(new RegExp(`order-tracking\\?.*orderId=${orderId}`));
    await expect(page.getByText('Ordine inviato. La cucina deve ancora accettarlo.')).toBeVisible({ timeout: 15000 });
  });

  test('logged-in customer: orders failure shows a retry, not an empty list', async ({ page }) => {
    await mockLoggedInCustomer(page);
    await page.route('**/rest/v1/orders?**', (route) => route.fulfill({ status: 503, json: { message: 'down' } }));
    await page.goto('/two');
    await expect(page.getByText('Impossibile caricare gli ordini.')).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole('button', { name: 'Riprova' })).toBeVisible();
  });

  test('delivery tracking: Chiama and WhatsApp are links', async ({ page }) => {
    await page.route('**/rest/v1/rpc/get_order_tracking', async (route) => {
      return route.fulfill({
        json: { ...row, order_type: 'delivery', display_code: 'FAKE #1', status: 'accepted' },
      });
    });
    await page.goto(`/order-tracking?orderId=${orderId}&orderType=delivery`);
    const call = page.getByRole('link', { name: 'Chiama la pizzeria' });
    await expect(call).toBeVisible({ timeout: 15000 });
    await expect(call).toHaveAttribute('href', 'tel:+3905221717681');
    const wa = page.getByRole('link', { name: 'WhatsApp' });
    await expect(wa).toHaveAttribute('href', /^https:\/\/wa\.me\/3905221717681\?text=/);
    await expect(page.getByText('Chat', { exact: true })).toHaveCount(0);
  });

  test('logged-in admin: a pending order keeps the new-order badge', async ({ page }) => {
    await mockLoggedInAdmin(page);
    await page.goto('/two');
    await expect(page.getByText('Storico ordini', { exact: true })).toBeVisible();
    await expect(page.getByText('Nuovo', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Traccia Ordine #7' })).toHaveCount(0);
  });
});
