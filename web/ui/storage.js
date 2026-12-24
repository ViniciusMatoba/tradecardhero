/**
 * Armazenamento chave/valor em IndexedDB (ROM, save do cartucho, estados).
 * Se o IndexedDB não estiver disponível, cai para a memória e marca `persistent = false`.
 */
const STORE = 'kv';

export class Store {
  /** @param {string} [name] */
  constructor(name = 'cardhero') {
    this.name = name;
    this.persistent = true;
    /** @type {Map<string, any>} */
    this.memory = new Map();
    /** @type {Promise<IDBDatabase|null>|null} */
    this.opening = null;
    /** @type {IDBDatabase|null} banco já aberto: permite gravar sem esperar nenhum await */
    this.db = null;
  }

  open() {
    this.opening ??= new Promise((resolve) => {
      const fail = () => { this.persistent = false; resolve(null); };
      try {
        const req = indexedDB.open(this.name, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => { db.close(); this.db = this.opening = null; };
          db.onclose = () => { this.db = this.opening = null; };
          this.db = db;
          resolve(db);
        };
        req.onerror = fail;
      } catch {
        fail();
      }
    });
    return this.opening;
  }

  /**
   * Com o banco já aberto, a transação é criada de forma síncrona: uma gravação pedida enquanto
   * a página está sendo escondida ou fechada ainda chega ao disco.
   * @returns {Promise<any>}
   */
  run(mode, op) {
    if (!this.db) {
      return this.open().then((db) => (db ? this.run(mode, op) : undefined));
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, mode);
      const req = op(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Falha no armazenamento'));
    });
  }

  async get(key) {
    await this.open();
    if (!this.persistent) return this.memory.get(key);
    return this.run('readonly', (s) => s.get(key));
  }

  set(key, value) {
    if (!this.persistent) { this.memory.set(key, value); return Promise.resolve(); }
    if (!this.db) return this.open().then(() => this.set(key, value));
    return this.run('readwrite', (s) => s.put(value, key));
  }

  del(key) {
    if (!this.persistent) { this.memory.delete(key); return Promise.resolve(); }
    if (!this.db) return this.open().then(() => this.del(key));
    return this.run('readwrite', (s) => s.delete(key));
  }
}

/** Pede ao navegador para não apagar os dados sob pressão de espaço (melhor esforço). */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch { /* opcional */ }
}
