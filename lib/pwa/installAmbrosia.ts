/**
 * Installazione web «Installa Pizzeria Ambrosia».
 * Non c’era una patch originale sui branch remoti: questo è il controllo
 * minimo (manifest, service worker, beforeinstallprompt, istruzioni iPhone).
 */

import { Platform } from 'react-native';

export const INSTALL_AMBROSIA_LABEL = 'Installa Pizzeria Ambrosia';

export const INSTALL_IOS_HINT =
  'Su iPhone: tocca Condividi, poi «Aggiungi a Home».';

export const INSTALL_MANUAL_HINT =
  'Se il browser non chiede l’installazione, apri il menu e scegli «Installa app» o «Aggiungi a schermata Home».';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

let deferred: BeforeInstallPromptEvent | null = null;
let installedFlag = false;
let booted = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function subscribeInstallPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function hasInstallPrompt(): boolean {
  return deferred != null;
}

export function isInstalledPwa(): boolean {
  if (installedFlag) return true;
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches
  );
}

export function isIosWeb(): boolean {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const appleMobile = /iPad|iPhone|iPod/.test(ua);
  const iPadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return appleMobile || iPadOs;
}

export function bootAmbrosiaInstall(): void {
  if (booted || Platform.OS !== 'web' || typeof window === 'undefined') return;
  booted = true;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    emit();
  });

  window.addEventListener('appinstalled', () => {
    deferred = null;
    installedFlag = true;
    emit();
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Senza worker il pulsante resta e spiega i passi manuali.
    });
  }
}

export async function promptAmbrosiaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferred) return 'unavailable';
  const pending = deferred;
  deferred = null;
  emit();
  await pending.prompt();
  const choice = await pending.userChoice;
  if (choice.outcome === 'accepted') installedFlag = true;
  emit();
  return choice.outcome;
}

export function installHintWhenUnavailable(): string {
  return isIosWeb() ? INSTALL_IOS_HINT : INSTALL_MANUAL_HINT;
}
