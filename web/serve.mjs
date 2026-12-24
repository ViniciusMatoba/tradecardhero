/**
 * Servidor estático de desenvolvimento: `node web/serve.mjs [porta] [--dev-rom | --lan]`.
 * Escuta SÓ em 127.0.0.1. Com --lan escuta também na rede local (abrir no celular por Wi-Fi);
 * não combina com --dev-rom. Com --dev-rom expõe, para testes locais:
 *   /dev-rom              -> rom/cardhero.gbc
 *   /dev-scenes/...       -> dumps de out/scenes (.npz e .png) usados pelo núcleo de teste
 */
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.dirname(WEB);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Caminho dentro de `root`, ou null se a URL tentar escapar ou pedir arquivo oculto. */
export function resolveInside(root, urlPath) {
  const parts = urlPath.split('/').filter(Boolean);
  if (parts.some((p) => p.startsWith('.') || p.includes('\\') || p.includes('\0') || p.includes(':'))) return null;
  return path.join(root, ...parts);
}

async function listScenes(root) {
  const out = [];
  for (const dir of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!dir.isDirectory()) continue;
    const files = new Set(await readdir(path.join(root, dir.name)));
    for (const file of files) {
      const stem = file.replace(/\.npz$/, '');
      if (stem !== file && files.has(`${stem}_real.png`)) out.push(`${dir.name}/${stem}`);
    }
  }
  return out.sort();
}

export function createServer({
  devRom = false,
  romPath = path.join(PROJECT, 'rom', 'cardhero.gbc'),
  scenesDir = path.join(PROJECT, 'out', 'scenes'),
} = {}) {
  return http.createServer(async (req, res) => {
    const send = (status, body, type = 'text/plain; charset=utf-8') => {
      res.writeHead(status, {
        'Content-Type': type,
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Método não permitido');

      let pathname;
      try {
        pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      } catch {
        return send(400, 'URL inválida');
      }

      // rotas com dados da ROM: só com nome de host local (protege contra DNS rebinding)
      const host = (req.headers.host ?? '').replace(/:\d+$/, '');
      if (pathname.startsWith('/dev-') && !LOCAL_HOSTS.has(host)) return send(403, 'Host não permitido');

      if (pathname === '/dev-rom') {
        if (!devRom) return send(404, 'Não encontrado');
        return send(200, await readFile(romPath), 'application/octet-stream');
      }
      if (pathname.startsWith('/dev-scenes/')) {
        if (!devRom) return send(404, 'Não encontrado');
        const rest = pathname.slice('/dev-scenes/'.length);
        if (rest === 'index.json') return send(200, JSON.stringify(await listScenes(scenesDir)), MIME['.json']);
        const file = resolveInside(scenesDir, rest);
        if (!file || !/\.(npz|png)$/.test(file)) return send(404, 'Não encontrado');
        return send(200, await readFile(file), MIME[path.extname(file)] ?? 'application/octet-stream');
      }

      let file = resolveInside(WEB, pathname);
      if (!file) return send(404, 'Não encontrado');
      if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
      const ext = path.extname(file).toLowerCase();
      if (/^\.(gbc|gb|sav|ram|rtc|state)$/.test(ext)) return send(404, 'Não encontrado');
      return send(200, await readFile(file), MIME[ext] ?? 'application/octet-stream');
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR' || err.code === 'EISDIR') return send(404, 'Não encontrado');
      console.error(err);
      return send(500, 'Erro interno');
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const devRom = args.includes('--dev-rom');
  const lan = args.includes('--lan');
  if (lan && devRom) {
    console.error('--lan não combina com --dev-rom: a ROM não é servida para a rede.');
    process.exit(1);
  }
  const port = Number(args.find((a) => /^\d+$/.test(a)) ?? 8080);
  createServer({ devRom }).listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`Card Hero em http://127.0.0.1:${port}/${devRom ? '?dev=1  (rota /dev-rom ativa)' : ''}`);
    if (!lan) return;
    console.log('No celular (mesma rede Wi-Fi), abra um destes endereços:');
    for (const net of Object.values(networkInterfaces()).flat()) {
      if (net.family === 'IPv4' && !net.internal) console.log(`  http://${net.address}:${port}/`);
    }
  });
}
