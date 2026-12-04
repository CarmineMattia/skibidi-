/**
 * Ordine finto per la comanda di prova. Non è un ordine vero e non va inviato in cassa.
 * Stesso HTML del pulsante «Stampa comanda», con la dicitura COMANDA DI PROVA.
 */
import { buildComandaHtml, type PrintOrderData } from '@/lib/print/orderPrint';

export const COMANDA_DI_PROVA: PrintOrderData = {
  id: '00000000-0000-4000-8000-000000000042',
  displayCode: 'Ordine #42',
  createdAt: '2026-12-04T18:30:00+01:00',
  orderType: 'take_away',
  tableNumber: null,
  customerName: 'Cliente Prova',
  customerPhone: null,
  deliveryAddress: null,
  notes: '[FULFILLMENT:2026-12-04T19:15:00+01:00] Citofono piano 2, non suonare',
  totalAmount: 23,
  pointsRequested: null,
  pointsRedeemed: null,
  pointsDiscountEur: null,
  fiscalExternalId: null,
  items: [
    {
      name: 'Margherita',
      quantity: 2,
      unitPrice: 7,
      totalPrice: 14,
      notes: '[P] Margherita\nNo cipolla\nExtra mozzarella\nImpasto: Integrale\nNota: ben cotta, senza bordo',
    },
    {
      name: 'Diavola',
      quantity: 1,
      unitPrice: 9,
      totalPrice: 9,
      notes: '[P] Diavola\nNo olive\n+ Bufala\nTaglia: Mezzo metro\nNota: poco piccante',
    },
  ],
};

export function renderComandaDiProvaHtml(): string {
  return buildComandaHtml(COMANDA_DI_PROVA, null, { prova: true });
}
