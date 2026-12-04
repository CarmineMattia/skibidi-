import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { INSTALL_AMBROSIA_LABEL, INSTALL_IOS_HINT, INSTALL_MANUAL_HINT } from '../../lib/pwa/installAmbrosia';

const root = path.resolve(__dirname, '../..');

describe('Installa Pizzeria Ambrosia', () => {
  it('uses the pizzeria name and no second product name', () => {
    expect(INSTALL_AMBROSIA_LABEL).toBe('Installa Pizzeria Ambrosia');
    expect(INSTALL_IOS_HINT).toContain('Aggiungi a Home');
    expect(INSTALL_MANUAL_HINT).toContain('Installa app');
  });

  it('is mounted on the menu and on the pizzeria landing', () => {
    const menu = fs.readFileSync(path.join(root, 'app/(tabs)/menu.tsx'), 'utf8');
    const landing = fs.readFileSync(path.join(root, 'app/(tabs)/index.tsx'), 'utf8');
    const pizzeria = fs.readFileSync(path.join(root, 'app/(tabs)/pizzeria.tsx'), 'utf8');
    expect(menu).toContain('InstallAmbrosiaButton');
    expect(landing).toContain('InstallAmbrosiaButton');
    expect(pizzeria).toContain("from './index'");
  });

  it('publishes a manifest that opens the menu and a fetch-only worker', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/manifest.json'), 'utf8'));
    expect(manifest.name).toBe('Pizzeria Ambrosia');
    expect(manifest.start_url).toBe('/menu');
    expect(manifest.display).toBe('standalone');
    const worker = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
    expect(worker).toContain("addEventListener('fetch'");
    expect(worker).not.toContain('caches.');
  });
});
