import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const printAsync = vi.hoisted(() => vi.fn(async (_options: { html: string }) => undefined));

vi.mock('@/lib/data/brand', () => ({
  BRAND: {
    name: 'Pizzeria Ambrosia',
    tagline: 't',
    address: 'a',
    phone: 'p',
    vatNumber: 'P.IVA 00000000000',
    website: 'https://example.test',
  },
  BRAND_LOGO: 1,
}));
vi.mock('expo-asset', () => ({ Asset: { fromModule: () => ({ downloadAsync: async () => undefined }) } }));
vi.mock('expo-file-system/legacy', () => ({}));
vi.mock('expo-print', () => ({ printAsync }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

import { COMANDA_DI_PROVA, renderComandaDiProvaHtml } from '@/lib/print/comandaDiProva';
import { buildComandaHtml, printComanda, type PrintOrderData } from '@/lib/print/orderPrint';

const previewPath = path.resolve(__dirname, '../../docs/print/comanda-di-prova.html');

function sampleHtml(): string {
  return buildComandaHtml(COMANDA_DI_PROVA, 'data:image/png;base64,LOGO_CHE_NON_DEVE_USCIRE', { prova: true });
}

describe('comanda cucina per rotolo 80mm', () => {
  it('è una comanda di prova, non uno scontrino e non stampa prezzi né logo', () => {
    const html = sampleHtml();
    expect(html).toContain('data-ticket="comanda-cucina"');
    expect(html).toContain('data-prova="true"');
    expect(html).toContain('COMANDA DI PROVA');
    expect(html).toContain('COMANDA CUCINA');
    expect(html).toContain('NON FISCALE');
    expect(html).toContain('NON È UNO SCONTRINO');
    expect(html).toContain('size: 80mm 300mm');
    expect(html).toContain('width: 80mm');
    expect(html).toContain("style.textContent = '@page { size: 80mm ' + heightMm + 'mm; margin: 0; }'");
    expect(html).not.toContain('DOCUMENTO COMMERCIALE');
    expect(html).not.toContain('LOGO_CHE_NON_DEVE_USCIRE');
    expect(html).not.toContain('€');
    expect(html).not.toContain('7,00');
    expect(html).not.toContain('14,00');
    expect(html).not.toContain('9,00');
    expect(html).not.toContain('23,00');
    expect(html).not.toContain('IVA');
    expect(html).not.toContain('P.IVA');
    expect(html).not.toContain('Importo pagato');
    expect(html).not.toMatch(/\x1B/);
  });

  it('mostra numero ordine e orario di Roma in corpo grande', () => {
    const html = sampleHtml();
    expect(html).toContain('data-order-code="Ordine #42"');
    expect(html).toContain('class="order-no"');
    expect(html).toMatch(/\.order-no \{[^}]*font-size: 26pt/);
    expect(html).toContain('>Ordine #42</div>');
    expect(html).toContain('ORA ORDINE');
    expect(html).toContain('data-time="18:30"');
    expect(html).toContain('>18:30</div>');
    expect(html).toMatch(/\.time \{[^}]*font-size: 20pt/);
    expect(html).toContain('>04/12/2026</div>');
    expect(html).toContain('ASPORTO');
    expect(html).toContain('PER LE');
    expect(html).toContain('data-fulfillment="19:15"');
    expect(html).toContain('>19:15</div>');
  });

  it('mette la quantità sulla riga del prodotto e ogni modifica sulla propria riga', () => {
    const html = sampleHtml();
    expect(html).toContain('data-qty="2"');
    expect(html).toContain('>2×</td>');
    expect(html).toContain('>MARGHERITA</td>');
    expect(html).toContain('data-qty="1"');
    expect(html).toContain('>1×</td>');
    expect(html).toContain('>DIAVOLA</td>');
    expect(html).toMatch(/\.qty \{[^}]*font-size: 22pt/);

    const mods = [
      ['No cipolla', 'SENZA cipolla', 'mod-remove'],
      ['Extra mozzarella', 'EXTRA mozzarella', 'mod-extra'],
      ['Impasto: Integrale', '» Impasto: Integrale', 'mod-choice'],
      ['No olive', 'SENZA olive', 'mod-remove'],
      ['+ Bufala', 'EXTRA Bufala', 'mod-extra'],
      ['Taglia: Mezzo metro', '» Taglia: Mezzo metro', 'mod-choice'],
    ] as const;
    for (const [raw, label, kind] of mods) {
      expect(html).toContain(`<div class="mod ${kind}" data-mod="${raw}">${label}</div>`);
    }
    expect(html).not.toContain('No cipolla ·');
    expect(html).not.toContain(' · Extra');
    expect(html).toContain('data-note="ben cotta, senza bordo"');
    expect(html).toContain('>NOTA</span> ben cotta, senza bordo</div>');
    expect(html).toContain('data-note="poco piccante"');
    expect(html).not.toContain('data-mod="ben cotta, senza bordo"');
    expect(html).not.toContain('data-mod="poco piccante"');

    const margherita = html.indexOf('>MARGHERITA</td>');
    const cipolla = html.indexOf('data-mod="No cipolla"');
    const diavola = html.indexOf('>DIAVOLA</td>');
    const olive = html.indexOf('data-mod="No olive"');
    expect(margherita).toBeGreaterThan(-1);
    expect(cipolla).toBeGreaterThan(margherita);
    expect(diavola).toBeGreaterThan(cipolla);
    expect(olive).toBeGreaterThan(diavola);

    expect(html).toContain('data-order-note="Citofono piano 2, non suonare"');
    expect(html).toContain('NOTE ORDINE');
    expect(html).toContain('Cliente: Cliente Prova');
  });

  it('una comanda vera non è marcata come prova', () => {
    const html = buildComandaHtml(COMANDA_DI_PROVA, null);
    expect(html).toContain('data-prova="false"');
    expect(html).toContain('COMANDA CUCINA');
    expect(html).toContain('NON FISCALE');
    expect(html).not.toContain('COMANDA DI PROVA');
    expect(html).not.toContain('data-prova="true"');
  });

  it('tiene il numero ordine passato alla stampa, non un soprannome calcolato a parte', () => {
    const html = buildComandaHtml(
      { ...COMANDA_DI_PROVA, id: 'o1', displayCode: 'Patate #3' },
      null,
    );
    expect(html).toContain('data-order-code="Ordine #3"');
    expect(html).not.toContain('Patate #3');
  });

  it('escapa nome, modifiche e nota', () => {
    const order: PrintOrderData = {
      ...COMANDA_DI_PROVA,
      items: [{
        name: 'A & B',
        quantity: 3,
        unitPrice: 1,
        totalPrice: 1,
        notes: 'No <aglio>\nNota: "ciao"',
      }],
    };
    const html = buildComandaHtml(order, null);
    expect(html).toContain('>A &amp; B</td>');
    expect(html).toContain('data-mod="No &lt;aglio&gt;"');
    expect(html).toContain('>SENZA &lt;aglio&gt;</div>');
    expect(html).toContain('data-note="&quot;ciao&quot;"');
    expect(html).not.toContain('No <aglio>');
  });

  it('il file di anteprima è la comanda di prova', () => {
    const html = renderComandaDiProvaHtml();
    if (process.env.UPDATE_COMANDA_FIXTURE === '1') {
      fs.mkdirSync(path.dirname(previewPath), { recursive: true });
      fs.writeFileSync(previewPath, html);
    }
    expect(fs.readFileSync(previewPath, 'utf8')).toBe(html);
  });
});

describe('pulsante Stampa comanda', () => {
  afterEach(() => {
    printAsync.mockClear();
    vi.unstubAllGlobals();
    delete (globalThis as { document?: unknown }).document;
  });

  it('senza DOM chiede a expo-print solo l’HTML, senza URL di stampante', async () => {
    await printComanda(COMANDA_DI_PROVA);
    expect(printAsync).toHaveBeenCalledTimes(1);
    const options = printAsync.mock.calls[0][0];
    expect(Object.keys(options)).toEqual(['html']);
    expect(options.html).toContain('COMANDA CUCINA');
    expect(options.html).toContain('data-order-code="Ordine #42"');
    expect(options.html).not.toContain('COMANDA DI PROVA');
    expect(options.html).not.toContain('DOCUMENTO COMMERCIALE');
  });

  it('nel browser stampa il ticket in un iframe e non la pagina aperta', async () => {
    const written: string[] = [];
    const print = vi.fn();
    const frameDocument = {
      open: vi.fn(),
      write: vi.fn((html: string) => {
        written.push(html);
      }),
      close: vi.fn(),
    };
    const frameWindow = {
      document: frameDocument,
      focus: vi.fn(),
      print,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const iframe = {
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      contentWindow: frameWindow,
      remove: vi.fn(),
    };
    const documentMock = {
      body: { appendChild: vi.fn() },
      createElement: vi.fn(() => iframe),
      querySelectorAll: vi.fn(() => []),
    };
    vi.stubGlobal('document', documentMock);

    await printComanda(COMANDA_DI_PROVA, { prova: true });

    expect(printAsync).not.toHaveBeenCalled();
    expect(documentMock.createElement).toHaveBeenCalledWith('iframe');
    expect(iframe.setAttribute).toHaveBeenCalledWith('data-skibidi-print', 'ticket');
    expect(frameDocument.write).toHaveBeenCalledTimes(1);
    expect(written[0]).toContain('COMANDA DI PROVA');
    expect(written[0]).toContain('data-qty="2"');
    expect(written[0]).toContain('SENZA cipolla');
    expect(written[0]).not.toContain('€');
    expect(print).toHaveBeenCalledTimes(1);
    expect(frameWindow.focus).toHaveBeenCalledTimes(1);
  });
});
