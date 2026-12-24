// Save na nuvem, com uma "nuvem" em memória: dois aparelhos, a mesma conta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CloudSave, decide, fromBase64, saveHash, toBase64 } from '../ui/cloud.js';

const save = (fill, clock = 0) => {
  const data = new Uint8Array(0x8000 + 48).fill(fill);
  data.fill(clock, 0x8000);
  return { data, savedAt: 1000 + fill };
};

function server() {
  const docs = new Map();
  return {
    docs,
    backend(uid) {
      let notify;
      return {
        onUser: (fn) => { notify = fn; },
        signIn: async () => notify({ uid, email: `${uid}@exemplo.test` }),
        signOut: async () => notify(null),
        get: async () => structuredClone(docs.get(uid) ?? null),
        set: async (value) => { docs.set(uid, structuredClone(value)); },
      };
    },
  };
}

async function device(cloudServer, uid = 'eu') {
  const state = { local: undefined, meta: undefined };
  const cloud = new CloudSave({
    backend: cloudServer.backend(uid),
    readLocal: async () => state.local,
    writeLocal: async (record) => { state.local = record; },
    meta: { get: async () => state.meta, set: async (v) => { state.meta = v; } },
    onUser: () => {},
  });
  cloud.start();
  assert.equal(await cloud.sync(), 'off', 'sem login não faz nada');
  await cloud.signIn();
  return { cloud, state, first: () => state.local?.data[0] };
}

test('decide: só troca quando um lado não mudou desde a última vez', () => {
  assert.equal(decide(null, null), 'none');
  assert.equal(decide('a', undefined), 'upload');
  assert.equal(decide(null, 'a'), 'download');
  assert.equal(decide('a', 'a', 'x'), 'same');
  assert.equal(decide('a', 'b', 'a'), 'download');
  assert.equal(decide('b', 'a', 'a'), 'upload');
  assert.equal(decide('b', 'c', 'a'), 'conflict');
  assert.equal(decide('b', 'c', undefined), 'conflict');
});

test('base64 ida e volta; o relógio do cartucho não muda o hash', () => {
  const { data } = save(7, 3);
  assert.deepEqual(fromBase64(toBase64(data)), data);
  assert.equal(saveHash(data), saveHash(save(7, 9).data));
  assert.notEqual(saveHash(data), saveHash(save(8, 3).data));
});

test('o progresso vai de um aparelho para o outro', async () => {
  const s = server();
  const pc = await device(s);
  const phone = await device(s);
  assert.equal(await pc.cloud.sync(), 'none');
  pc.state.local = save(1);
  assert.equal(await pc.cloud.sync(), 'uploaded');
  assert.equal(await phone.cloud.sync(), 'downloaded');
  assert.equal(phone.first(), 1);

  phone.state.local = save(2);
  assert.equal(await phone.cloud.sync('auto', { playing: true }), 'uploaded');
  assert.equal(await pc.cloud.sync('auto', { playing: true }), 'waiting', 'jogando, não troca o save');
  assert.equal(pc.first(), 1);
  assert.equal(await pc.cloud.sync(), 'downloaded');
  assert.equal(pc.first(), 2);
});

test('se os dois mudaram, nada é sobrescrito até a pessoa escolher', async () => {
  const s = server();
  const pc = await device(s);
  const phone = await device(s);
  pc.state.local = save(1);
  await pc.cloud.sync();
  await phone.cloud.sync();
  pc.state.local = save(3);
  phone.state.local = save(4);
  await phone.cloud.sync();
  assert.equal(await pc.cloud.sync(), 'conflict');
  assert.equal(pc.first(), 3);
  assert.equal(fromBase64(s.docs.get('eu').sram)[0], 4);
  assert.equal(await pc.cloud.sync('push'), 'uploaded');
  assert.equal(fromBase64(s.docs.get('eu').sram)[0], 3);
  assert.equal(await phone.cloud.sync('pull'), 'downloaded');
  assert.equal(phone.first(), 3);
});

test('aparelho com progresso próprio não é sobrescrito no primeiro login; contas não se misturam', async () => {
  const s = server();
  const pc = await device(s);
  pc.state.local = save(1);
  await pc.cloud.sync();
  const phone = await device(s);
  phone.state.local = save(9);
  assert.equal(await phone.cloud.sync(), 'conflict');
  const other = await device(s, 'outra');
  assert.equal(await other.cloud.sync(), 'none');
  s.docs.set('eu', { sram: toBase64(new Uint8Array(10)) });
  await assert.rejects(pc.cloud.sync(), /danificado/);
});

test('botão de salvar: envia o save, mas não apaga um mais novo sem perguntar', async () => {
  const s = server();
  const pc = await device(s);
  const phone = await device(s);
  assert.equal(await pc.cloud.sync('save'), 'none');
  pc.state.local = save(1);
  assert.equal(await pc.cloud.sync('save'), 'uploaded');
  assert.equal(await pc.cloud.sync('save'), 'same');
  await phone.cloud.sync();
  phone.state.local = save(2);
  assert.equal(await phone.cloud.sync('save'), 'uploaded');
  assert.equal(await pc.cloud.sync('save'), 'conflict', 'a nuvem é mais nova que o PC');
  assert.equal(fromBase64(s.docs.get('eu').sram)[0], 2);
  assert.equal(pc.first(), 1);
});
