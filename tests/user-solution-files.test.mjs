import test from 'node:test';
import assert from 'node:assert/strict';
import {importTs} from './helpers/import-ts.mjs';

const {saveUserSolution, readUserSolutionFile, readUserSolutions, clearUserSolutionFiles} = await importTs(new URL('../src/lib/userSolutionFiles.ts', import.meta.url));
const {loadSolutionBytes} = await importTs(new URL('../src/lib/player/solution.ts', import.meta.url));

// Queue requests in transaction order and publish writes only on completion.
function fakeIndexedDB(expectedName = 'om-user-solution-files') {
  const stores = new Map([['solutions', new Map()]]);
  let version = 1;
  let connection;
  let previous = Promise.resolve();
  const api = {
    failWrites: false,
    delayReads: false,
    waiting: [],
    values: stores.get('solutions'),
    close() { connection?.onversionchange(); },
    open(name, requestedVersion) {
      assert.equal(name, expectedName);
      assert.equal(requestedVersion, 2);
      const request = {};
      connection = {
        close() {},
        createObjectStore(store) {
          const values = new Map();
          stores.set(store, values);
          return {createIndex() {}, put: (value, key) => values.set(key, structuredClone(value))};
        },
        transaction(names, mode) {
          const tx = {};
          const jobs = [];
          tx.objectStore = name => {
            const add = (run, write = false) => {
              const request = {};
              jobs.push(copies => {
                if (write && name === 'solutions' && api.failWrites) throw new Error('Quota exceeded');
                request.result = run(copies.get(name));
                request.onsuccess?.();
              });
              return request;
            };
            return {
              put: (value, key) => add(values => values.set(key, structuredClone(value)), true),
              get: key => add(values => values.get(key)),
              getAll: () => add(values => [...values.values()]),
              delete: key => add(values => values.delete(key), true),
              clear: () => add(values => values.clear(), true),
              index: () => ({count: key => add(values => [...values.values()].filter(r => r.solutionKey === key).length)}),
            };
          };
          previous = previous.then(() => new Promise(resolve => {
            const complete = () => {
              const copies = new Map(names.map(name => [name, new Map(stores.get(name))]));
              try {
                for (const job of jobs) job(copies);
                if (mode === 'readwrite') {
                  for (const [name, copy] of copies) {
                    const values = stores.get(name);
                    values.clear();
                    for (const [key, value] of copy) values.set(key, value);
                  }
                }
                tx.oncomplete();
              } catch (error) {
                tx.error = error;
                tx.onabort();
              } finally {
                resolve();
              }
            };
            if (mode === 'readonly' && api.delayReads) api.waiting.push(complete);
            else complete();
          }));
          return tx;
        },
      };
      request.result = connection;
      queueMicrotask(() => {
        if (version < requestedVersion) {
          request.onupgradeneeded({oldVersion: version});
          version = requestedVersion;
        }
        request.onsuccess();
      });
      return request;
    },
  };
  return api;
}

const db = fakeIndexedDB();

const sample = () => new Blob([new Uint8Array([3, 1, 4, 1, 5])]);
const solution = (id, solutionKey = id) => ({
  id, solutionKey, puzzleId: 'P007', puzzleType: 'NORMAL', solutionName: 'save', score: {},
});
const saveFile = key => saveUserSolution(solution(key), sample());

test('OLLB never migrates or clears community uploads, even for identical file keys', async t => {
  const community = fakeIndexedDB();
  const ollb = fakeIndexedDB('ollb-user-solution-files');
  const legacy = JSON.stringify([solution('legacy')]);
  const storage = {getItem: () => legacy, removeItem: t.mock.fn()};
  for (const key of ['indexedDB', 'location', 'localStorage']) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  globalThis.localStorage = storage;
  globalThis.indexedDB = {open: (name, version) =>
    (name === 'om-user-solution-files' ? community : ollb).open(name, version)};
  const original = await importTs(new URL('../src/lib/userSolutionFiles.ts?community', import.meta.url));
  globalThis.location = {pathname: '/llm/'};
  const local = await importTs(new URL('../src/lib/userSolutionFiles.ts?ollb', import.meta.url));
  assert.deepEqual(local.loadRecords(), []);
  assert.deepEqual(await local.readUserSolutions(), []);
  assert.equal(storage.removeItem.mock.callCount(), 0);
  assert.equal(await original.saveUserSolution(solution('same'), sample()), true);
  assert.equal(await local.saveUserSolution(solution('same'), new Blob(['abc'])), true);
  ollb.failWrites = true;
  assert.equal(await local.saveUserSolution(solution('session'), sample()), false);
  ollb.failWrites = false;
  assert.equal(await original.readUserSolutionFile('session'), null);
  assert.equal(await original.clearUserSolutionFiles(), true);
  assert.equal((await local.readUserSolutionFile('session')).byteLength, 5);
  assert.equal((await local.readUserSolutionFile('same')).byteLength, 3);
  assert.equal(await original.saveUserSolution(solution('same'), sample()), true);
  assert.equal(await local.clearUserSolutionFiles(), true);
  assert.equal((await original.readUserSolutionFile('same')).byteLength, 5);
});

test('the version 1 migration retains existing links and independent writes survive a reopen', async () => {
  globalThis.indexedDB = db;
  const previous = globalThis.localStorage;
  const legacy = solution('legacy-id', 'legacy-blob');
  let legacyJson = JSON.stringify([legacy]);
  globalThis.localStorage = {getItem: () => legacyJson, removeItem: () => { legacyJson = null; }};
  try {
    db.values.set(legacy.solutionKey, sample());
    const snapshotA = await readUserSolutions();
    const snapshotB = await readUserSolutions();
    assert.equal(snapshotA[0].id, legacy.id);
    assert.equal(legacyJson, null);
    assert.deepEqual(snapshotB, snapshotA);
    assert.deepEqual(await Promise.all([saveFile('tab-a'), saveFile('tab-b')]), [true, true]);
    db.close();
    assert.deepEqual((await readUserSolutions()).map(r => r.id).sort(), [legacy.id, 'tab-a', 'tab-b']);
    assert.equal((await readUserSolutionFile(legacy.solutionKey)).byteLength, 5);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test('a replacement keeps shared bytes until the last reference changes', async () => {
  assert.equal(await saveUserSolution(solution('copy-a', 'shared'), sample()), true);
  assert.equal(await saveUserSolution(solution('copy-b', 'shared'), sample()), true);
  assert.equal(await saveUserSolution(solution('copy-a', 'replacement'), sample()), true);
  assert.ok(db.values.has('shared'));
  assert.equal(await saveUserSolution(solution('copy-b', 'replacement'), sample()), true);
  assert.equal(db.values.has('shared'), false);
});

test('each playback/download gets a fresh buffer; transferring one never detaches the stored file', async () => {
  await saveFile('test-copy');
  const first = await loadSolutionBytes(null, 'test-copy', new AbortController().signal);
  const transferred = structuredClone(first, {transfer: [first]});
  assert.equal(first.byteLength, 0);
  assert.equal(transferred.byteLength, 5);
  const second = await loadSolutionBytes(null, 'test-copy', new AbortController().signal);
  assert.deepEqual([...new Uint8Array(second)], [3, 1, 4, 1, 5]);
});

test('failed persistent writes retain a playable session copy and report non-persistence', async () => {
  db.failWrites = true;
  try {
    assert.equal(await saveFile('test-quota'), false);
    assert.equal(db.values.has('test-quota'), false);
    assert.ok(!(await readUserSolutions()).some(r => r.id === 'test-quota'));
    assert.equal((await readUserSolutionFile('test-quota')).byteLength, 5);
  } finally { db.failWrites = false; }
  assert.equal(await saveFile('test-quota'), true);
  assert.equal((await readUserSolutionFile('test-quota')).byteLength, 5);
});

test('clearing removes both persistent and session-only solution files', async () => {
  db.failWrites = true;
  await saveFile('test-session');
  db.failWrites = false;
  await saveFile('test-disk');
  assert.equal(await clearUserSolutionFiles(), true);
  assert.deepEqual(await readUserSolutions(), []);
  assert.equal(db.values.size, 0);
  assert.equal(await readUserSolutionFile('test-session'), null);
  assert.equal(await readUserSolutionFile('test-disk'), null);
});

test('missing local files prompt another import without falling through to a remote URL', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('Must not fetch'); };
  try {
    await assert.rejects(loadSolutionBytes('https://example.com/remote.solution', 'missing', new AbortController().signal), /Import the \.solution file again/);
    await assert.rejects(loadSolutionBytes(null, undefined, new AbortController().signal), /No solution file/);
  } finally { globalThis.fetch = previous; }
});

test('local playback checks cancellation before and after IndexedDB reads', async () => {
  await saveFile('test-abort');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(loadSolutionBytes(null, 'test-abort', controller.signal), {name: 'AbortError'});
  const pendingController = new AbortController();
  db.delayReads = true;
  try {
    const pending = loadSolutionBytes(null, 'test-abort', pendingController.signal);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(db.waiting.length, 1);
    pendingController.abort();
    db.waiting.shift()();
    await assert.rejects(pending, {name: 'AbortError'});
  } finally { db.delayReads = false; }
});

test('remote playback still fetches bytes with its AbortSignal and reports HTTP failures', async () => {
  const previous = globalThis.fetch;
  const controller = new AbortController();
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://example.com/remote.solution');
    assert.equal(options.signal, controller.signal);
    return new Response(new Uint8Array([2, 7, 1, 8]));
  };
  try {
    assert.deepEqual([...new Uint8Array(await loadSolutionBytes('https://example.com/remote.solution', undefined, controller.signal))], [2, 7, 1, 8]);
    globalThis.fetch = async () => new Response(null, {status: 404});
    await assert.rejects(loadSolutionBytes('https://example.com/remote.solution', undefined, controller.signal), /HTTP 404/);
  } finally { globalThis.fetch = previous; }
});
