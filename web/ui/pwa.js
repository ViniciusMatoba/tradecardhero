/** Service worker (uso offline) e instalação como aplicativo. */

export function initPWA({ onInstalled }) {
  let prompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e;
  });
  window.addEventListener('appinstalled', () => { prompt = null; onInstalled(); });

  register();

  return {
    /** Abre o pedido de instalação do navegador; false se ele não ofereceu um. */
    async install() {
      if (!prompt) return false;
      const event = prompt;
      prompt = null; // cada evento só vale uma vez
      event.prompt();
      await event.userChoice.catch(() => {});
      return true;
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
