/**
 * Carrega núcleo, renderizador e tradutor com import() dinâmico, tolerando a falta de qualquer um.
 * Parâmetros de URL para testes: ?core=mock e ?render=classic.
 */
import { ClassicRenderer } from './render-classic.js';

async function optional(path, exportName) {
  try {
    const mod = await import(path);
    if (typeof mod[exportName] !== 'function') throw new Error(`${path} não exporta ${exportName}`);
    return mod[exportName];
  } catch (err) {
    console.warn(`Módulo ${path} indisponível:`, err.message ?? err);
    return null;
  }
}

async function loadTranslations() {
  try {
    const res = await fetch(new URL('../text/pt.json', import.meta.url));
    return res.ok ? await res.json() : null;
  } catch (err) {
    console.warn('pt.json indisponível:', err);
    return null;
  }
}

/** Arte redesenhada dos ícones (tools/icones.py); o jogo funciona sem ela. */
async function loadArt() {
  try {
    const load = await optional('../render/renderer.js', 'loadAssetPack');
    return load ? await load(new URL('../pack/icones.json', import.meta.url).href) : null;
  } catch (err) {
    console.warn('pacote de ícones indisponível:', err);
    return null;
  }
}

/** @param {URLSearchParams} params */
export async function loadModules(params) {
  const [core, renderer, translator, translations, artPack] = await Promise.all([
    params.get('core') === 'mock' ? null : optional('../core/gbc.js', 'GameBoy'),
    params.get('render') === 'classic' ? null : optional('../render/renderer.js', 'Renderer'),
    optional('../text/translator.js', 'Translator'),
    loadTranslations(),
    loadArt(),
  ]);
  let GameBoy = core;
  if (!GameBoy) {
    ({ GameBoy } = await import('./mockcore.js'));
    if (params.has('dev')) await GameBoy.loadScenes();
  }
  return {
    GameBoy,
    coreKind: core ? 'real' : 'mock',
    Renderer: renderer,
    ClassicRenderer,
    Translator: translations ? translator : null,
    translations,
    artPack,
  };
}
