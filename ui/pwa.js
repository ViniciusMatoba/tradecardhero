/** Service worker (uso offline) e instalação como aplicativo. */

export function initPWA({ onInstallable }) {
  let prompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e;
    onInstallable(true);
  });
  window.addEventListener('appinstalled', () => { prompt = null; onInstallable(false); });

  register();

  return {
    async install() {
      if (!prompt) return;
      prompt.prompt();
      await prompt.userChoice.catch(() => {});
      prompt = null;
      onInstallable(false);
    },
    /** Guarda no cache tudo que a página já carregou (inclui dependências dos módulos). */
    async cacheLoaded() {
      if (!('serviceWorker' in navigator)) return;
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(resolve, 8000, null)),
      ]);
      const urls = performance.getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((name) => name.startsWith(location.origin));
      registration?.active?.postMessage({ type: 'cache', urls });
    },
  };
}

function register() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker não registrado:', err));
}

export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
