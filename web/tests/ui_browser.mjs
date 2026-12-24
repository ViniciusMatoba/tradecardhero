// Teste de ponta a ponta num Chromium instalado (Edge/Chrome) sem janela, pelo protocolo DevTools.
// Cobre o que painéis embutidos não permitem: service worker, instalação e uso offline.
//   node web/tests/ui_browser.mjs [porta] [caminho-do-navegador]
// Usa um perfil temporário (apagado no fim) e precisa de rom/cardhero.gbc.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../serve.mjs';

const port = Number(process.argv[2] ?? 8103);
const browser = process.argv[3] ?? [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(existsSync);
if (!browser) throw new Error('Nenhum Edge/Chrome encontrado; passe o caminho como 2º argumento.');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = createServer({ devRom: true });
await new Promise((r) => server.listen(port, '127.0.0.1', r));
const profile = await mkdtemp(path.join(os.tmpdir(), 'cardhero-browser-'));
const child = spawn(browser, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=420,860',
  '--host-resolver-rules=MAP lan.test 127.0.0.1', 'about:blank',   // http "de rede local", sem contexto seguro
], { stdio: 'ignore' });

let failed = 0;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!ok) failed++;
};

let socket;
try {
  let debugPort = '';
  for (let i = 0; i < 100 && !debugPort; i++) {
    await sleep(100);
    debugPort = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
  }
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let nextId = 0;
  const waiting = new Map();
  const errors = [];
  socket.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description);
    const w = waiting.get(msg.id);
    if (!w) return;
    waiting.delete(msg.id);
    if (msg.error) w.reject(new Error(msg.error.message));
    else w.resolve(msg.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++nextId, { resolve, reject });
    socket.send(JSON.stringify({ id: nextId, method, params }));
  });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const until = async (expression, ms = 15000) => {
    for (let t = 0; t < ms; t += 200) {
      if (await run(expression).catch(() => false)) return true;
      await sleep(200);
    }
    return false;
  };

  await send('Runtime.enable');
  await send('Page.enable');
  const url = `http://127.0.0.1:${port}/?dev=1`;
  await send('Page.navigate', { url });
  check(await until(`!!window.cardhero && !document.getElementById('home-rom').hidden`), 'ROM de desenvolvimento carregada');
  check(await until(`navigator.serviceWorker.ready.then(() => !!navigator.serviceWorker.controller)`), 'service worker ativo');

  const manifest = await send('Page.getAppManifest');
  check(manifest.errors.length === 0 && !!manifest.url, 'manifest sem erros', manifest.errors.map((e) => e.message).join('; '));
  const install = await send('Page.getInstallabilityErrors').catch(() => null);
  if (install) check(install.installabilityErrors.every((e) => e.errorId === 'in-incognito'), 'instalável (Chromium)',
    install.installabilityErrors.map((e) => e.errorId).join(', '));

  await run(`document.getElementById('btn-boot').click()`);
  check(await until(`!!cardhero.emu && cardhero.emu.gb.frameCount > 120`), 'jogo rodando');
  const playing = await run(`({core: cardhero.modules.coreKind, video: cardhero.emu.rendererKind, audio: cardhero.audio.kind, state: cardhero.audio.state})`);
  check(playing.state === 'running', 'áudio tocando', JSON.stringify(playing));
  await sleep(1500);
  await run(`cardhero.emu.saveAll()`);

  const cached = await run(`caches.open('cardhero-v1').then(c => c.keys()).then(k => k.map(r => new URL(r.url).pathname))`);
  check(!cached.some((p) => /dev-|\.gbc$/.test(p)), 'cache sem ROM nem rotas de desenvolvimento', `${cached.length} arquivos`);

  // como um celular acessando por http na rede: sem contexto seguro, ROM escolhida no seletor de arquivo
  await send('Page.navigate', { url: `http://lan.test:${port}/` });
  check(await until(`location.hostname === 'lan.test' && !document.getElementById('home-norom').hidden`), 'http em rede: pede a ROM',
    await run(`'contexto seguro: ' + isSecureContext`));
  await send('DOM.enable');
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#rom-input' });
  await send('DOM.setFileInputFiles', { nodeId, files: [path.resolve(import.meta.dirname, '../../rom/cardhero.gbc')] });
  check(await until(`!document.getElementById('home-rom').hidden`), 'http em rede: arquivo da ROM aceito',
    await run(`document.getElementById('rom-info').textContent`));
  await run(`document.getElementById('btn-boot').click()`);
  check(await until(`!document.getElementById('play').hidden && !!document.querySelector('#screen-box canvas')`), 'http em rede: partida abre');
  await sleep(2500);
  const status = await run(`document.querySelector('[data-bind=status]').textContent`);
  check(/^[1-9]/.test(status), 'http em rede: quadros correndo', status);

  await send('Page.navigate', { url });
  check(await until(`!!window.cardhero && !document.getElementById('home-rom').hidden`), 'volta ao 127.0.0.1');

  // derruba o servidor de verdade: daqui em diante só o cache responde
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  errors.length = 0;
  await send('Page.reload');
  await sleep(500);
  check(await until(`!!window.cardhero && !document.getElementById('home-rom').hidden`), 'offline: app abre com a ROM guardada');
  check(await until(`!document.getElementById('btn-resume').hidden`), 'offline: oferece continuar de onde parou');
  await run(`document.getElementById('btn-resume').click()`);
  check(await until(`!!cardhero.emu && cardhero.emu.fps > 30`), 'offline: jogo roda', await run(`JSON.stringify({fps: cardhero.emu?.fps, core: cardhero.modules.coreKind, video: cardhero.emu?.rendererKind})`));

  // reserva de áudio usada em páginas http fora do localhost (sem AudioWorklet)
  const fallback = await run(`(async () => {
    const { AudioOutput } = await import('./ui/audio.js');
    const out = new AudioOutput();
    Object.defineProperty(window.AudioContext.prototype, 'audioWorklet', { get: () => undefined, configurable: true });
    out.unlock(); await out.ready; out.push(new Float32Array(9000)); await new Promise(r => setTimeout(r, 300));
    const r = { kind: out.kind, state: out.state };
    delete window.AudioContext.prototype.audioWorklet;
    await out.ctx.close();
    return r;
  })()`);
  check(fallback.kind === 'ScriptProcessor', 'reserva ScriptProcessor', JSON.stringify(fallback));
  check(errors.length === 0, 'sem exceções na página', errors.join(' | '));
} finally {
  socket?.close();
  child.kill();
  server.close();
  await sleep(800);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
}
process.exit(failed ? 1 : 0);
