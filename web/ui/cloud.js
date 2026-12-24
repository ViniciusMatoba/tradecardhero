/**
 * Save na nuvem com a conta Google (Firebase). Só o save do cartucho vai para a nuvem; a ROM
 * nunca sai do aparelho. A configuração do projeto fica em web/cloud-config.js.
 */
import { fnv1a } from './rom.js';

const SDK = 'https://www.gstatic.com/firebasejs/12.13.0/';
const SRAM_SIZE = 0x8000;
const MAX_SIZE = SRAM_SIZE + 512; // SRAM mais o relógio

/** identifica o progresso: o relógio do cartucho fica fora, senão tudo pareceria diferente */
export const saveHash = (data) => String(fnv1a(data.subarray(0, SRAM_SIZE)));

export const toBase64 = (data) => {
  let s = '';
  for (let i = 0; i < data.length; i += 0x2000) s += String.fromCharCode.apply(null, data.subarray(i, i + 0x2000));
  return btoa(s);
};
export const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/**
 * O que fazer com o save do aparelho e o da nuvem, dados os hashes.
 * `last` é o hash da última vez em que os dois ficaram iguais.
 * @returns {'none'|'upload'|'download'|'same'|'conflict'}
 */
export function decide(local, cloud, last) {
  if (!local) return cloud ? 'download' : 'none';
  if (!cloud) return 'upload';
  if (local === cloud) return 'same';
  if (local === last) return 'download'; // só a nuvem mudou
  if (cloud === last) return 'upload';   // só o aparelho mudou
  return 'conflict';                     // os dois mudaram: a pessoa escolhe
}

/** Carrega o Firebase do CDN do Google (precisa de internet). */
export async function firebaseBackend(config) {
  const [app, auth, db] = await Promise.all(
    ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore-lite.js'].map((file) => import(SDK + file)));
  const instance = app.initializeApp(config);
  const session = auth.getAuth(instance);
  const firestore = db.getFirestore(instance);
  const doc = () => db.doc(firestore, 'saves', session.currentUser.uid);
  return {
    onUser: (fn) => auth.onAuthStateChanged(session, (u) => fn(u ? { uid: u.uid, email: u.email } : null)),
    signIn: () => auth.signInWithPopup(session, new auth.GoogleAuthProvider()),
    signOut: () => auth.signOut(session),
    async get() {
      const snapshot = await db.getDoc(doc());
      return snapshot.exists() ? snapshot.data() : null;
    },
    set: (value) => db.setDoc(doc(), value),
  };
}

export class CloudSave {
  /**
   * @param {{backend: Awaited<ReturnType<typeof firebaseBackend>>,
   *   readLocal: () => Promise<{data:Uint8Array, savedAt:number}|undefined>,
   *   writeLocal: (record:{data:Uint8Array, savedAt:number}) => Promise<void>,
   *   meta: {get: () => Promise<any>, set: (value:any) => Promise<void>},
   *   onUser: (user:{uid:string,email:string}|null) => void}} options
   */
  constructor(options) {
    Object.assign(this, options);
    this.user = null;
    this.syncedAt = 0;
    this.queue = Promise.resolve();
  }

  start() {
    this.backend.onUser((user) => {
      this.user = user;
      this.syncedAt = 0;
      this.onUser(user);
    });
  }

  signIn() { return this.backend.signIn(); }
  signOut() { return this.backend.signOut(); }

  /**
   * @param {'auto'|'save'|'push'|'pull'} mode `save` é o botão de salvar: envia o save do aparelho,
   *   mas devolve 'conflict' se isso apagaria um save mais novo. `push` e `pull` forçam um lado.
   * @param {{playing?:boolean}} [opts] jogando, a sincronização automática não troca o save
   * @returns {Promise<'off'|'none'|'same'|'uploaded'|'downloaded'|'conflict'|'waiting'>}
   */
  sync(mode = 'auto', opts = {}) {
    const run = () => this.#sync(mode, opts);
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  async #sync(mode, { playing = false }) {
    const user = this.user;
    if (!user) return 'off';
    const [local, remote, meta] = await Promise.all([this.readLocal(), this.backend.get(), this.meta.get()]);
    let cloud = null;
    if (remote?.sram) {
      const data = fromBase64(remote.sram);
      if (data.length < SRAM_SIZE || data.length > MAX_SIZE) throw new Error('o save da nuvem está danificado');
      cloud = { data, hash: saveHash(data) };
    }
    const localHash = local ? saveHash(local.data) : null;
    const last = meta?.uid === user.uid ? meta.hash : undefined;
    let action = decide(localHash, cloud?.hash, last);
    if (mode === 'save') {
      if (!local) return 'none';
      if (action === 'download') action = 'conflict';
    }
    if (mode === 'push') action = local ? 'upload' : 'none';
    if (mode === 'pull') action = cloud ? 'download' : 'none';

    if (action === 'download' && playing && mode === 'auto') return 'waiting';
    if (action === 'none' || action === 'conflict') return action;

    let hash = localHash;
    if (action === 'upload') {
      await this.backend.set({ sram: toBase64(local.data), savedAt: local.savedAt });
    } else if (action === 'download') {
      await this.writeLocal({ data: cloud.data, savedAt: Date.now() });
      hash = cloud.hash;
    }
    await this.meta.set({ uid: user.uid, hash });
    this.syncedAt = Date.now();
    return action === 'upload' ? 'uploaded' : action === 'download' ? 'downloaded' : 'same';
  }
}
