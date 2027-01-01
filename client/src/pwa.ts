import { useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let waitingWorker: ServiceWorker | null = null;
let installed = false;
let initialized = false;
let reloadingForUpdate = false;

export function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true
    || (window.navigator as NavigatorWithStandalone).standalone === true
  );
}

/** Pure helper so iOS Safari detection is easy to test. */
export function detectIosSafari(userAgent: string, maxTouchPoints: number, standalone: boolean): boolean {
  if (standalone) return false;
  const isIosDevice = /iP(?:hone|ad|od)/i.test(userAgent)
    || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
  if (!isIosDevice) return false;
  return !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent);
}

export function isIosInstallable(): boolean {
  if (typeof navigator === 'undefined') return false;
  return detectIosSafari(navigator.userAgent, navigator.maxTouchPoints ?? 0, isStandaloneMode() || installed);
}

function initListeners(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  installed = isStandaloneMode();

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installed = true;
    notify();
  });

  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', (event) => {
    installed = event.matches || isStandaloneMode();
    if (installed) deferredPrompt = null;
    notify();
  });
}

function watchRegistration(registration: ServiceWorkerRegistration): void {
  if (registration.waiting && navigator.serviceWorker.controller) {
    waitingWorker = registration.waiting;
    notify();
  }
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        waitingWorker = worker;
        notify();
      }
    });
  });
}

/** Registers the service worker in production builds and checks periodically for new deployments. */
export function registerServiceWorker(): void {
  initListeners();
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloadingForUpdate) return;
    reloadingForUpdate = false;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((registration) => {
        watchRegistration(registration);
        const check = () => {
          if (document.visibilityState === 'visible' && navigator.onLine) {
            void registration.update().catch(() => undefined);
          }
        };
        window.setInterval(check, 30 * 60_000);
        document.addEventListener('visibilitychange', check);
        window.addEventListener('online', check);
      })
      .catch(() => undefined);
  });
}

export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  notify();
  await promptEvent.prompt();
  const { outcome } = await promptEvent.userChoice;
  if (outcome === 'accepted') installed = true;
  notify();
  return outcome;
}

export function applyPwaUpdate(): void {
  if (!waitingWorker) return;
  reloadingForUpdate = true;
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
}

const subscribeOnline = (callback: () => void) => {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
};

export const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);

export function usePwaUpdate(): { available: boolean; apply: () => void } {
  const available = useSyncExternalStore(subscribe, () => waitingWorker !== null, () => false);
  return { available, apply: applyPwaUpdate };
}

export function useInstallPrompt(): {
  canPrompt: boolean;
  iosHint: boolean;
  installed: boolean;
  install: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
} {
  initListeners();
  const canPrompt = useSyncExternalStore(subscribe, () => deferredPrompt !== null && !installed, () => false);
  const isAppInstalled = useSyncExternalStore(subscribe, () => installed, () => false);
  return {
    canPrompt,
    iosHint: !isAppInstalled && !canPrompt && isIosInstallable(),
    installed: isAppInstalled,
    install: promptInstall,
  };
}
