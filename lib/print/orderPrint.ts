/**
 * Stampa ordini — template Pizzeria Ambrosia (formato termico 80mm)
 *
 * - Documento commerciale: layout conforme allo schema Agenzia delle Entrate
 *   (DM 7/12/2016 e provv. RT). Finché l'emissione non passa dal Registratore
 *   Telematico viene stampato come copia di cortesia, con dicitura esplicita
 *   "non valido ai fini fiscali".
 * - Comanda cucina: ticket operativo senza prezzi, per rotolo termico ~80mm.
 *   Nessun comando fiscale e nessun collegamento a un registratore telematico:
 *   la stampa resta la finestra di stampa del sistema (browser in cassa).
 */

import { BRAND, BRAND_LOGO } from '@/lib/data/brand';
import { AMOUNT_DUE_LABEL, receiptPointsView } from '@/lib/loyalty/points';
import { getOrderDisplayCode } from '@/lib/utils/orderDisplayCode';
import { cleanKitchenOrderNotes, parseOrderItemNotes } from '@/lib/utils/orderItemDetails';
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import { Platform } from 'react-native';

export interface PrintOrderItem {
  name: string;
  quantity: number;
  unitPrice: number; // euro
  totalPrice: number; // euro
  notes?: string | null;
}

export interface PrintOrderData {
  id: string;
  displayCode?: string | null;
  createdAt: string;
  orderType?: string | null; // eat_in | take_away | delivery
  tableNumber?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  deliveryAddress?: string | null;
  notes?: string | null;
  totalAmount: number; // euro, lordo. Lo sconto punti non lo modifica.
  pointsRequested?: number | null;
  pointsRedeemed?: number | null;
  pointsDiscountEur?: number | null;
  fiscalExternalId?: string | null;
  items: PrintOrderItem[];
}

/** Opzioni della comanda. `prova` marca il foglio come comanda di prova, non uno scontrino. */
export type ComandaPrintOptions = {
  prova?: boolean;
};

const VAT_RATE = 22; // Allineato a useCreateOrder/cartToFiscalItems

let cachedLogoSrc: string | null = null;

async function getLogoSrc(): Promise<string | null> {
  if (cachedLogoSrc) return cachedLogoSrc;
  try {
    const asset = Asset.fromModule(BRAND_LOGO);
    if (!asset.downloaded) {
      await asset.downloadAsync();
    }
    if (Platform.OS === 'web') {
      cachedLogoSrc = asset.uri;
      return cachedLogoSrc;
    }
    const localUri = asset.localUri ?? asset.uri;
    const base64 = await FileSystem.readAsStringAsync(localUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    cachedLogoSrc = `data:image/png;base64,${base64}`;
    return cachedLogoSrc;
  } catch (error) {
    console.error('[orderPrint] Caricamento logo fallito:', error);
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatEuro(value: number): string {
  return value.toFixed(2).replace('.', ',');
}

const TICKET_TIME_ZONE = 'Europe/Rome';

function fulfillmentDate(notes?: string | null): Date | null {
  if (!notes) return null;
  const match = notes.match(/\[FULFILLMENT:([^\]]+)\]/);
  if (!match) return null;
  const date = new Date(match[1]);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

/** Estrae l'orario di consegna/ritiro dal token tecnico [FULFILLMENT:iso] */
export function extractFulfillmentTime(notes?: string | null): string | null {
  const date = fulfillmentDate(notes);
  if (!date) return null;
  return date.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
}

/** Orologio della comanda, sempre sull'ora della pizzeria (non sull'orologio del server). */
export function formatTicketClock(date: Date): string | null {
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TICKET_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === 'hour')?.value ?? '';
  const minute = parts.find((part) => part.type === 'minute')?.value ?? '';
  return `${hour}:${minute}`;
}

function formatTicketDate(date: Date): string | null {
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TICKET_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const day = parts.find((part) => part.type === 'day')?.value ?? '';
  const month = parts.find((part) => part.type === 'month')?.value ?? '';
  const year = parts.find((part) => part.type === 'year')?.value ?? '';
  return `${day}/${month}/${year}`;
}

/** Etichetta pagamento in stile documento commerciale */
export function extractPaymentLabel(notes?: string | null): string {
  const normalized = (notes ?? '').toLowerCase();
  if (normalized.includes('pagamento: cash') || normalized.includes('pagamento: contant') || normalized.includes('metodo di pagamento: cash')) {
    return 'Pagamento contante';
  }
  if (normalized.includes('pagamento: alla cassa')) {
    return 'Pagamento alla cassa';
  }
  if (normalized.includes('satispay')) {
    return 'Pagamento elettronico (Satispay)';
  }
  if (normalized.includes('stripe') || normalized.includes('terminal') || normalized.includes('card')) {
    return 'Pagamento elettronico';
  }
  return 'Pagamento contante';
}

/** Rimuove i token tecnici dalle note ordine per la stampa */
function cleanOrderNotes(notes?: string | null): string {
  return cleanKitchenOrderNotes(notes);
}

function formatItemNotesForPrint(raw?: string | null): string {
  const { modifiers, freeNote } = parseOrderItemNotes(raw);
  const lines = [...modifiers];
  if (freeNote) lines.push(`Nota: ${freeNote}`);
  if (lines.length > 0) return lines.join(' · ');
  // Avoid dumping the [P] product snapshot into the notes line.
  return (raw ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^\[P\]\s*/i.test(line))
    .join(' · ');
}

function orderTypeLabel(orderType?: string | null, tableNumber?: string | null): string {
  switch (orderType) {
    case 'eat_in':
      return tableNumber ? `TAVOLO ${tableNumber}` : 'AL TAVOLO';
    case 'take_away':
      return 'ASPORTO';
    case 'delivery':
      return 'DELIVERY';
    default:
      return '';
  }
}

const RECEIPT_BASE_STYLE = `
  @page { margin: 0; }
  * { box-sizing: border-box; }
  body {
    width: 72mm;
    margin: 0 auto;
    padding: 4mm 2mm;
    font-family: 'Courier New', Courier, monospace;
    font-size: 11px;
    color: #000;
    background: #fff;
  }
  .center { text-align: center; }
  .bold { font-weight: bold; }
  .small { font-size: 9px; }
  .divider { border-top: 1px dashed #000; margin: 6px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; }
  .row .desc { flex: 1; }
  .logo { max-width: 48mm; max-height: 24mm; margin: 0 auto 4px; display: block; }
  h1 { font-size: 14px; margin: 2px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 1px 0; }
  td.qty { white-space: nowrap; padding-right: 4px; }
  td.amount { text-align: right; white-space: nowrap; }
  td.vat { text-align: right; white-space: nowrap; width: 28px; }
  .item-notes { font-size: 9px; padding-left: 10px; }
`;

function brandHeaderHtml(logoSrc: string | null): string {
  return `
    <div class="center">
      ${logoSrc ? `<img class="logo" src="${logoSrc}" alt="${escapeHtml(BRAND.name)}" />` : ''}
      <h1 class="bold">${escapeHtml(BRAND.name.toUpperCase())}</h1>
      <div class="small">${escapeHtml(BRAND.tagline)}</div>
      <div class="small">${escapeHtml(BRAND.address)}</div>
      <div class="small">Tel. ${escapeHtml(BRAND.phone)}</div>
      <div class="small">${escapeHtml(BRAND.vatNumber)}</div>
    </div>
  `;
}

/**
 * Documento commerciale (copia di cortesia) — layout AdE:
 * descrizione/IVA/prezzo, totale complessivo con scorporo IVA,
 * modalità di pagamento, data/ora e numero documento.
 */
export function buildDocumentoCommercialeHtml(order: PrintOrderData, logoSrc: string | null): string {
  const createdAt = new Date(order.createdAt);
  const dateLabel = createdAt.toLocaleDateString('it-IT');
  const timeLabel = createdAt.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const docNumber = getOrderDisplayCode(order);
  const vatAmount = (order.totalAmount * VAT_RATE) / (100 + VAT_RATE);
  const paymentLabel = extractPaymentLabel(order.notes);

  const itemsHtml = order.items
    .map((item) => {
      const notesHtml = item.notes
        ? `<tr><td colspan="3" class="item-notes">${escapeHtml(formatItemNotesForPrint(item.notes))}</td></tr>`
        : '';
      return `
        <tr>
          <td class="desc">${item.quantity} x ${escapeHtml(item.name)}</td>
          <td class="vat">${VAT_RATE}%</td>
          <td class="amount">${formatEuro(item.totalPrice)}</td>
        </tr>
        ${notesHtml}
      `;
    })
    .join('');

  const pointsView = receiptPointsView({
    totalAmount: order.totalAmount,
    pointsRequested: order.pointsRequested,
    pointsRedeemed: order.pointsRedeemed,
    pointsDiscountEur: order.pointsDiscountEur,
  });
  const pointsHtml = pointsView.kind === 'confirmed'
    ? `<div class="row"><span>${escapeHtml(pointsView.discountLine)}</span></div>
  <div class="row bold"><span>${escapeHtml(AMOUNT_DUE_LABEL)}</span><span>€ ${formatEuro(pointsView.amountDue)}</span></div>`
    : pointsView.kind === 'requested'
      ? `<div class="row"><span>${escapeHtml(pointsView.line)}</span></div>`
      : '';
  // TOTALE COMPLESSIVO e l'IVA restano sul lordo. Importo pagato e la riga del metodo seguono lo sconto già confermato.
  const paidAmount = pointsView.kind === 'confirmed' ? pointsView.amountDue : order.totalAmount;

  const fiscalFooter = order.fiscalExternalId
    ? `<div class="center small">Rif. scontrino RT: ${escapeHtml(order.fiscalExternalId)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="it">
<head><meta charset="utf-8" /><style>${RECEIPT_BASE_STYLE}</style></head>
<body>
  ${brandHeaderHtml(logoSrc)}
  <div class="divider"></div>
  <div class="center bold">DOCUMENTO COMMERCIALE</div>
  <div class="center small">di vendita o prestazione</div>
  <div class="divider"></div>
  <table>
    <tr class="small">
      <td class="desc bold">DESCRIZIONE</td>
      <td class="vat bold">IVA</td>
      <td class="amount bold">EURO</td>
    </tr>
    ${itemsHtml}
  </table>
  <div class="divider"></div>
  <div class="row bold"><span>TOTALE COMPLESSIVO</span><span>€ ${formatEuro(order.totalAmount)}</span></div>
  <div class="row small"><span>di cui IVA sul totale (${VAT_RATE}%)</span><span>€ ${formatEuro(vatAmount)}</span></div>
  ${pointsHtml}
  <div class="divider"></div>
  <div class="row"><span>${escapeHtml(paymentLabel)}</span><span>€ ${formatEuro(paidAmount)}</span></div>
  <div class="row"><span>Importo pagato</span><span>€ ${formatEuro(paidAmount)}</span></div>
  <div class="divider"></div>
  <div class="row small"><span>${dateLabel} ${timeLabel}</span><span>DOC. N. ${docNumber}</span></div>
  ${fiscalFooter}
  <div class="divider"></div>
  <div class="center bold small">*** COPIA DI CORTESIA ***</div>
  <div class="center bold small">NON VALIDO AI FINI FISCALI</div>
  <div class="center small">Il documento commerciale valido è emesso dal registratore telematico</div>
  <div class="divider"></div>
  <div class="center small">Grazie e arrivederci!</div>
  <div class="center small">${escapeHtml(BRAND.website.replace('https://', ''))}</div>
</body>
</html>`;
}

type ModKind = 'remove' | 'extra' | 'choice';

/** Etichetta da cucina: SENZA / EXTRA restano sulla propria riga, il testo originale sta in data-mod. */
function modificationLabel(modifier: string): { kind: ModKind; text: string } {
  const trimmed = modifier.trim();
  const removed = trimmed.match(/^no\s+(.+)$/i);
  if (removed) return { kind: 'remove', text: `SENZA ${removed[1]}` };
  const extra = trimmed.match(/^extra\s+(.+)$/i);
  if (extra) return { kind: 'extra', text: `EXTRA ${extra[1]}` };
  const plus = trimmed.match(/^\+\s*(.+)$/);
  if (plus) return { kind: 'extra', text: `EXTRA ${plus[1]}` };
  return { kind: 'choice', text: `» ${trimmed}` };
}

function ticketOrderCode(order: PrintOrderData): string {
  // PrintOrderData porta displayCode; getOrderDisplayCode legge display_code (riga DB).
  return getOrderDisplayCode({ id: order.id, display_code: order.displayCode ?? null });
}

function ticketQty(quantity: number): string {
  if (!Number.isFinite(quantity)) return '?';
  return String(quantity);
}

function ticketItemName(name: string): string {
  const trimmed = name.trim();
  return escapeHtml((trimmed || 'PRODOTTO').toUpperCase());
}

/**
 * Righe modifica, una per riga. La nota cliente resta un blocco a parte:
 * tutto ciò che segue "Nota:" non diventa una modifica.
 */
function comandaItemDetailsHtml(raw?: string | null): string {
  const { modifiers, freeNote } = parseOrderItemNotes(raw);
  const mods = modifiers
    .filter((modifier) => modifier.trim())
    .map((modifier) => {
      const label = modificationLabel(modifier);
      return `<div class="mod mod-${label.kind}" data-mod="${escapeHtml(modifier.trim())}">${escapeHtml(label.text)}</div>`;
    })
    .join('');
  const note = freeNote
    ? `<div class="item-note" data-note="${escapeHtml(freeNote)}"><span class="note-label">NOTA</span> ${escapeHtml(freeNote)}</div>`
    : '';
  if (mods || note) return `${mods}${note}`;

  const fallback = (raw ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^\[P\]\s*/i.test(line))
    .join(' ');
  if (!fallback) return '';
  return `<div class="item-note" data-note="${escapeHtml(fallback)}"><span class="note-label">NOTA</span> ${escapeHtml(fallback)}</div>`;
}

/**
 * Comanda cucina per rotolo ~80mm. Niente prezzi, niente IVA, niente logo scontrino.
 * `logoSrc` resta nel signature perché i chiamanti esistenti lo passano: non viene stampato.
 */
export function buildComandaHtml(
  order: PrintOrderData,
  logoSrc: string | null,
  options?: ComandaPrintOptions,
): string {
  void logoSrc;
  const prova = options?.prova === true;
  const createdAt = new Date(order.createdAt);
  const timeLabel = formatTicketClock(createdAt);
  const dateLabel = formatTicketDate(createdAt);
  const readyAt = fulfillmentDate(order.notes);
  const fulfillmentTime = readyAt ? formatTicketClock(readyAt) : null;
  const typeLabel = orderTypeLabel(order.orderType, order.tableNumber);
  const cleanedNotes = cleanOrderNotes(order.notes);
  const orderCode = ticketOrderCode(order);
  const title = prova ? 'Comanda di prova NON FISCALE' : 'Comanda cucina NON FISCALE';

  const itemsHtml = order.items
    .map((item) => {
      const qty = ticketQty(item.quantity);
      const details = comandaItemDetailsHtml(item.notes);
      return `<div class="item">
  <table class="item-head"><tr>
    <td class="qty" data-qty="${escapeHtml(qty)}">${escapeHtml(qty)}×</td>
    <td class="name">${ticketItemName(item.name)}</td>
  </tr></table>
  ${details}
</div>`;
    })
    .join('');

  const provaBanner = prova ? '<div class="prova">COMANDA DI PROVA</div>' : '';
  const provaComment = prova
    ? '<!-- Comanda di prova, NON fiscale. Non è uno scontrino. Anteprima di ciò che stampa il pulsante già presente in Cucina (icona stampante, Stampa comanda): si apre la finestra di stampa del browser, scegliere la CUSTOM KUBE II già collegata. Non modificare driver, impostazioni Windows della stampante, né cassa o gestionale. -->'
    : '<!-- Comanda cucina NON fiscale. Nessun comando al registratore telematico. -->';

  return `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page { size: 80mm 300mm; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    width: 80mm;
    padding: 3mm;
    font-family: Arial, Helvetica, "Liberation Sans", sans-serif;
    color: #000;
    background: #fff;
  }
  .shop { text-align: center; font-size: 9pt; font-weight: 700; letter-spacing: 0.4px; }
  .banner {
    text-align: center;
    border: 0.7mm solid #000;
    padding: 1.6mm 1mm 1.4mm;
    margin: 1.4mm 0 2mm;
  }
  .prova { font-size: 14pt; font-weight: 900; letter-spacing: 0.6px; }
  .banner-title { font-size: 13pt; font-weight: 900; letter-spacing: 0.3px; margin-top: 0.4mm; }
  .banner-sub { font-size: 10.5pt; font-weight: 800; margin-top: 0.5mm; }
  .order-no {
    text-align: center;
    font-size: 26pt;
    font-weight: 900;
    line-height: 1;
    margin: 1mm 0 0;
  }
  .date { text-align: center; font-size: 10pt; font-weight: 700; margin-top: 1mm; }
  .clock-label, .when-label {
    text-align: center;
    font-size: 8pt;
    font-weight: 800;
    letter-spacing: 1px;
    margin-top: 1.6mm;
  }
  .time { text-align: center; font-size: 20pt; font-weight: 900; line-height: 1; }
  .service { text-align: center; font-size: 14pt; font-weight: 900; margin-top: 1.4mm; }
  .when { text-align: center; font-size: 18pt; font-weight: 900; line-height: 1; }
  .item { border-top: 0.45mm dashed #000; padding: 1.8mm 0 1.2mm; }
  table.item-head { width: 100%; border-collapse: collapse; }
  td.qty {
    width: 16mm;
    font-size: 22pt;
    font-weight: 900;
    line-height: 0.95;
    vertical-align: top;
    padding: 0 1.5mm 0 0;
  }
  td.name {
    font-size: 15pt;
    font-weight: 800;
    line-height: 1.15;
    vertical-align: top;
    padding-top: 1mm;
  }
  .mod {
    font-size: 12.5pt;
    font-weight: 800;
    line-height: 1.25;
    margin: 1.1mm 0 0 1mm;
    padding: 0.3mm 0 0.3mm 2.4mm;
    border-left: 0.9mm solid #000;
    overflow-wrap: anywhere;
  }
  .mod-remove { border-left-width: 1.6mm; }
  .item-note {
    font-size: 12.5pt;
    font-weight: 700;
    line-height: 1.25;
    margin: 1.4mm 0 0 1mm;
    padding: 1mm 1.4mm;
    border: 0.45mm dashed #000;
    overflow-wrap: anywhere;
  }
  .note-label { font-weight: 900; letter-spacing: 0.4px; }
  .order-notes { border-top: 0.45mm dashed #000; padding-top: 1.6mm; margin-top: 0.4mm; font-size: 12pt; font-weight: 700; overflow-wrap: anywhere; }
  .who { margin-top: 1.4mm; font-size: 11pt; font-weight: 700; overflow-wrap: anywhere; }
  .foot {
    text-align: center;
    font-size: 9.5pt;
    font-weight: 900;
    border-top: 0.7mm solid #000;
    margin-top: 2.2mm;
    padding-top: 1.4mm;
  }
  @media screen {
    html { background: #e6e6e6; }
    body { margin: 8mm auto; }
  }
</style>
</head>
<body data-ticket="comanda-cucina" data-prova="${prova ? 'true' : 'false'}">
  ${provaComment}
  <div class="shop">${escapeHtml(BRAND.name.toUpperCase())}</div>
  <div class="banner">
    ${provaBanner}
    <div class="banner-title">COMANDA CUCINA</div>
    <div class="banner-sub">NON FISCALE</div>
    <div class="banner-sub">NON È UNO SCONTRINO</div>
  </div>
  <div class="order-no" data-order-code="${escapeHtml(orderCode)}">${escapeHtml(orderCode)}</div>
  ${dateLabel ? `<div class="date">${escapeHtml(dateLabel)}</div>` : ''}
  ${timeLabel ? `<div class="clock-label">ORA ORDINE</div><div class="time" data-time="${escapeHtml(timeLabel)}">${escapeHtml(timeLabel)}</div>` : ''}
  ${typeLabel ? `<div class="service">${escapeHtml(typeLabel)}</div>` : ''}
  ${fulfillmentTime ? `<div class="when-label">PER LE</div><div class="when" data-fulfillment="${escapeHtml(fulfillmentTime)}">${escapeHtml(fulfillmentTime)}</div>` : ''}
  ${itemsHtml}
  ${cleanedNotes ? `<div class="order-notes" data-order-note="${escapeHtml(cleanedNotes)}"><div class="note-label">NOTE ORDINE</div><div>${escapeHtml(cleanedNotes)}</div></div>` : ''}
  ${order.customerName ? `<div class="who">Cliente: ${escapeHtml(order.customerName)}${order.customerPhone ? ` · ${escapeHtml(order.customerPhone)}` : ''}</div>` : ''}
  ${order.orderType === 'delivery' && order.deliveryAddress ? `<div class="who">Consegna: ${escapeHtml(order.deliveryAddress)}</div>` : ''}
  <div class="foot">
    ${prova ? '<div>COMANDA DI PROVA</div>' : ''}
    <div>NON FISCALE</div>
    <div>NON È UNO SCONTRINO</div>
  </div>
  <script>
    (function () {
      var heightPx = document.body ? document.body.scrollHeight : 0;
      var heightMm = Math.max(40, Math.ceil(heightPx * 25.4 / 96) + 6);
      var style = document.createElement('style');
      style.setAttribute('data-ticket-page', '1');
      style.textContent = '@page { size: 80mm ' + heightMm + 'mm; margin: 0; }';
      document.head.appendChild(style);
    })();
  </script>
</body>
</html>`;
}

async function printHtml(html: string): Promise<void> {
  await Print.printAsync({ html });
}

/**
 * Su web, expo-print chiama window.print() e ignora l'HTML: il pulsante
 * stamperebbe la pagina della cucina, non il ticket. La comanda va in un iframe
 * e si apre la stessa finestra di stampa del browser. Nessun driver, nessun URL
 * di stampante, nessun comando fiscale. Su native resta Print.printAsync({ html }).
 * Il pre-conto non passa di qui.
 */
async function printTicketHtml(html: string): Promise<void> {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    await printHtmlDocument(html);
    return;
  }
  await printHtml(html);
}

/** Larghezza 80mm e altezza del contenuto, così il dialogo di stampa non parte da un A4. */
function applyTicketPageSize(frameDocument: Document): void {
  const head = frameDocument.head;
  const body = frameDocument.body;
  if (!head || !body) return;
  const heightPx = body.scrollHeight;
  if (heightPx < 20) return;
  const heightMm = Math.max(40, Math.ceil((heightPx * 25.4) / 96) + 6);
  const style = frameDocument.createElement('style');
  style.setAttribute('data-ticket-page', '1');
  style.textContent = `@page { size: 80mm ${heightMm}mm; margin: 0; }`;
  head.appendChild(style);
}

function printHtmlDocument(html: string): Promise<void> {
  if (!document.body) {
    return Promise.reject(new Error('Stampa non disponibile in questo browser'));
  }

  document.querySelectorAll('iframe[data-skibidi-print]').forEach((node) => node.remove());

  const iframe = document.createElement('iframe');
  iframe.setAttribute('data-skibidi-print', 'ticket');
  iframe.setAttribute('title', 'Stampa');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = '80mm';
  iframe.style.height = '100%';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const frameWindow = iframe.contentWindow;
  if (!frameWindow) {
    iframe.remove();
    return Promise.reject(new Error('Stampa non disponibile in questo browser'));
  }

  const frameDocument = frameWindow.document;
  frameDocument.open();
  frameDocument.write(html);
  frameDocument.close();
  applyTicketPageSize(frameDocument);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => iframe.remove(), 120_000);
    const remove = () => {
      clearTimeout(timeout);
      frameWindow.removeEventListener('afterprint', remove);
      iframe.remove();
    };
    frameWindow.addEventListener('afterprint', remove);
    try {
      frameWindow.focus();
      frameWindow.print();
      resolve();
    } catch (error) {
      remove();
      reject(error instanceof Error ? error : new Error('Stampa non riuscita'));
    }
  });
}

/** Stampa il documento commerciale (copia di cortesia) di un ordine. */
export async function printDocumentoCommerciale(order: PrintOrderData): Promise<void> {
  const logoSrc = await getLogoSrc();
  await printHtml(buildDocumentoCommercialeHtml(order, logoSrc));
}

/** Stampa la comanda cucina di un ordine. È il pulsante «Stampa comanda» in cucina. */
export async function printComanda(order: PrintOrderData, options?: ComandaPrintOptions): Promise<void> {
  await printTicketHtml(buildComandaHtml(order, null, options));
}
