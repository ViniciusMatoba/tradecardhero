// Servidor estático e service worker (este com cache/fetch falsos).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import vm from 'node:vm';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../serve.mjs';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const get = (port, url, headers = {}) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: url, headers }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; });
    res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
  }).on('error', reject);
});

test('serve.mjs: estáticos, sem escapar da pasta, ROM só com --dev-rom', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'cardhero-ui-'));
  const romPath = path.join(tmp, 'x.gbc');
  await writeFile(romPath, 'ROMFALSA');
  const plain = createServer({ romPath, scenesDir: tmp });
  const dev = createServer({ devRom: true, romPath, scenesDir: tmp });
  const [a, b] = await Promise.all([listen(plain), listen(dev)]);
  try {
    assert.match((await get(a, '/')).type, /text\/html/);
    assert.match((await get(a, '/ui/app.js')).type, /javascript/);
    assert.match((await get(a, '/manifest.webmanifest')).type, /manifest\+json/);
    for (const url of ['/dev-rom', '/dev-scenes/index.json', '/../rom/cardhero.gbc', '/%2e%2e/rom/cardhero.gbc',
      '/..%5Crom%5Ccardhero.gbc', '/ui/..%2f..%2from%2fcardhero.gbc', '/.git/config', '/nada']) {
      assert.equal((await get(a, url)).status, 404, url);
    }
    assert.equal((await get(b, '/dev-rom')).body, 'ROMFALSA');
    assert.equal((await get(b, '/dev-scenes/..%2F..%2Fx.png')).status, 404);
    assert.equal((await get(b, '/dev-rom', { host: 'atacante.example' })).status, 403);
    assert.equal((await get(b, '/dev-scenes/index.json', { host: '192.168.0.10:8080' })).status, 403);
    assert.equal((await get(a, '/', { host: '192.168.0.10:8080' })).status, 200, 'o app em si não depende do nome');
    assert.equal((await get(b, '/dev-rom', { host: `localhost:${b}` })).status, 200);
  } finally {
    plain.close();
    dev.close();
    await rm(tmp, { recursive: true, force: true });
  }
});

/** Carrega sw.js num contexto isolado com Cache Storage e rede de mentira. */
async function loadWorker() {
  const origin = 'https://exemplo.test';
  const handlers = {};
  const cache = new Map();
  const net = { online: true, requests: [] };
  const keyOf = (r) => (typeof r === 'string' ? r : r.url ?? r.href);
  const response = (url) => ({ ok: true, type: 'basic', url, clone() { return response(url); } });
  const cacheApi = {
    put: async (k, v) => { cache.set(keyOf(k), v); },
    match: async (k, o) => {
      const url = keyOf(k);
      return cache.get(url) ?? (o?.ignoreSearch ? cache.get(url.split('?')[0]) : undefined);
    },
  };
  const context = {
    URL, Promise, setTimeout: (fn) => setTimeout(fn, 20),
    fetch: async (r) => {
      const url = keyOf(r);
      net.requests.push(url);
      if (!net.online) throw new TypeError('offline');
      return response(url);
    },
    caches: { open: async () => cacheApi, keys: async () => ['cardhero-v0', 'outro'], delete: async () => true },
    self: {
      location: new URL(`${origin}/jogo/sw.js`),
      addEventListener: (type, fn) => { handlers[type] = fn; },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
  };
  vm.createContext(context);
  vm.runInContext(await readFile(new URL('../sw.js', import.meta.url), 'utf8'), context);
  const lifecycle = async (type, extra = {}) => {
    let done;
    handlers[type]({ ...extra, waitUntil: (p) => { done = p; } });
    await done;
  };
  const request = async (url, init = {}) => {
    let answer;
    handlers.fetch({
      request: { url, method: 'GET', mode: 'cors', headers: new Map(), ...init },
      respondWith: (p) => { answer = p; },
    });
    return answer;
  };
  return { origin, cache, net, lifecycle, request };
}

test('sw.js: precache do app, funciona offline e nunca guarda a ROM', async () => {
  const sw = await loadWorker();
  await sw.lifecycle('install');
  await sw.lifecycle('activate');
  const base = `${sw.origin}/jogo/`;
  assert.ok(sw.cache.has(`${base}ui/app.js`));
  assert.ok(sw.cache.has(`${base}core/gbc.js`));

  await sw.lifecycle('message', { data: { type: 'cache', urls: [`${base}core/cpu.js`, `${base}dev-rom`, `${base}x.gbc`, `${base}dev-scenes/index.json`] } });
  assert.ok(sw.cache.has(`${base}core/cpu.js`), 'dependências dos módulos entram no cache');
  for (const url of [`${base}dev-rom`, `${base}x.gbc`, `${base}meu.sav`, `${base}dev-scenes/a.npz`]) {
    assert.equal(await sw.request(url), undefined, `ignorado pelo worker: ${url}`);
  }
  assert.equal(await sw.request('https://outro.example/x.js'), undefined);
  assert.ok(![...sw.cache.keys()].some((k) => /dev-|\.gbc|\.sav/.test(k)));

  sw.net.online = false;
  assert.ok(await sw.request(`${base}ui/app.js`), 'arquivo do app offline');
  assert.ok(await sw.request(`${base}?dev=1`, { mode: 'navigate' }), 'navegação offline ignora a consulta');
  await assert.rejects(sw.request(`${base}inexistente.png`));
});

test('sw.js lista todos os módulos da interface', async () => {
  const { readdir } = await import('node:fs/promises');
  const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  for (const file of await readdir(new URL('../ui/', import.meta.url))) {
    if (file.endsWith('.js') || file.endsWith('.css')) assert.ok(source.includes(`./ui/${file}`), file);
  }
});
