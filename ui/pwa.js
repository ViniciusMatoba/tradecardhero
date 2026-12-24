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

const CHECK_MS = 5 * 60 * 1000;

/**
 * Procura versão nova ao voltar para o jogo e de tempos em tempos. `apply` recarrega a página;
 * se devolver false (hora ruim), é chamado de novo na próxima oportunidade.
 */
export function watchUpdates(apply) {
  const sw = navigator.serviceWorker;
  if (!sw || !window.isSecureContext) return;
  let controlled = !!sw.controller;
  let pending = false;
  let applying = false;
  const tryApply = async () => {
    if (!pending || applying) return;
    applying = true;
    if (await apply()) pending = false;
    applying = false;
  };
  const check = () => sw.getRegistration().then((r) => r?.update()).catch(() => {});
  sw.addEventListener('controllerchange', () => {
    if (controlled) pending = true; // na primeira visita não há o que atualizar
    controlled = true;
    tryApply();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check();
    tryApply();
  });
  setInterval(() => { check(); tryApply(); }, CHECK_MS);
  sw.ready.then(check).catch(() => {});
}

function register() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Service worker não registrado:', err));
}

export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
