/*
 * Service worker do Card Hero: rede primeiro (para receber atualizações), cache como reserva offline.
 * A ROM NUNCA entra aqui: ela fica só no IndexedDB. Arquivos de ROM/save e rotas de desenvolvimento
 * são ignorados.
 */
// tools/publicar.py troca estas duas linhas; como o arquivo muda a cada publicação, o navegador
// instala o worker novo e a página se atualiza sozinha
const VERSION = 'c170192db2';
const ARQUIVOS = ["./cloud-config.js", "./core/apu.js", "./core/bus.js", "./core/cart.js", "./core/cpu.js", "./core/gbc.js", "./core/ppu.js", "./index.html", "./manifest.webmanifest", "./pack/icones.json", "./pack/icones.png", "./package.json", "./render/canvas2d.js", "./render/compose.js", "./render/dialog.js", "./render/gl.js", "./render/pack.js", "./render/renderer.js", "./text/figuras.js", "./text/pt.json", "./text/translator.js", "./ui/app.js", "./ui/audio-worklet.js", "./ui/audio.js", "./ui/cloud.js", "./ui/emulator.js", "./ui/icons/apple-touch-icon.png", "./ui/icons/icon-192.png", "./ui/icons/icon-512.png", "./ui/icons/icon.svg", "./ui/icons/logo.svg", "./ui/icons/maskable-512.png", "./ui/input.js", "./ui/layout.js", "./ui/make-icons.mjs", "./ui/menu.js", "./ui/mockcore.js", "./ui/modules.js", "./ui/pwa.js", "./ui/render-classic.js", "./ui/rom.js", "./ui/settings.js", "./ui/sidebar.js", "./ui/storage.js", "./ui/style.css", "./ui/touch-math.js", "./ui/touch.js"];
const CACHE = `cardhero-${VERSION}`;
const SHELL = [
  './', './index.html', './manifest.webmanifest',
  './ui/style.css', './ui/app.js', './ui/audio.js', './ui/audio-worklet.js', './ui/emulator.js',
  './ui/input.js', './ui/layout.js', './ui/menu.js', './ui/mockcore.js', './ui/modules.js', './ui/pwa.js',
  './ui/render-classic.js', './ui/rom.js', './ui/settings.js', './ui/storage.js', './ui/touch.js',
  './ui/touch-math.js', './ui/sidebar.js', './ui/cloud.js',
  './ui/icons/icon.svg', './ui/icons/logo.svg', './ui/icons/icon-192.png', './ui/icons/icon-512.png',
  './ui/icons/maskable-512.png', './ui/icons/apple-touch-icon.png',
];
// podem não existir ainda
const OPTIONAL = ['./core/gbc.js', './render/renderer.js', './text/translator.js', './text/figuras.js', './text/pt.json',
  './pack/icones.json', './pack/icones.png', './cloud-config.js'];
const TIMEOUT_MS = 4000;

function cacheable(url) {
  return url.origin === self.location.origin
    && !/\/dev-(rom|scenes)(\/|$)/.test(url.pathname)
    && !/\.(gbc|gb|cgb|sgb|sav|srm|ram|rtc|state|zip)$/i.test(url.pathname);
}

async function store(cache, url) {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (res.ok) await cache.put(url, res);
  } catch { /* offline ou inexistente */ }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all([...new Set([...SHELL, ...OPTIONAL, ...ARQUIVOS])].map((path) => store(cache, new URL(path, self.location).href)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('cardhero-') && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'cache') return;
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    for (const href of event.data.urls) {
      const url = new URL(href);
      if (cacheable(url) && !(await cache.match(href))) await store(cache, href);
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || !cacheable(url) || request.headers.has('range')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const navigation = request.mode === 'navigate';
    const fallback = async () =>
      (await cache.match(request, { ignoreSearch: navigation }))
      ?? (navigation ? await cache.match(new URL('./index.html', self.location).href) : undefined);

    // sempre confere com o servidor: o cache HTTP do GitHub Pages seguraria a versão velha por 10 min
    const network = fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(async (res) => {
      if (res.ok && res.type === 'basic') {
        const key = navigation ? url.origin + url.pathname : request;
        await cache.put(key, res.clone());
      }
      return res;
    });
    const slow = new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS));
    try {
      const first = await Promise.race([network, slow]);
      if (first) return first;
      return (await fallback()) ?? await network;
    } catch (err) {
      const cached = await fallback();
      if (cached) return cached;
      throw err;
    }
  })());
});
