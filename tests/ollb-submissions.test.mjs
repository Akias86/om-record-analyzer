import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {importTs} from './helpers/import-ts.mjs';

const {submitFrontier} = await importTs(new URL('../src/ollb/submissions.ts', import.meta.url));
const {saveUserSolution} = await importTs(new URL('../src/lib/userSolutionFiles.ts', import.meta.url));
const bytes = await readFile(new URL('fixtures/verify/looping.solution', import.meta.url));
const water = {
  id: 'local', puzzleId: 'P007', fileName: 'private-name.solution', solutionKey: 'water',
  hash: createHash('sha256').update(bytes).digest('hex'),
};
// With no IndexedDB, the app keeps the original in this session.
await saveUserSolution(water, new File([bytes], water.fileName));

async function send(records, author = ' Alice ', comments = new Map(), batches = []) {
  const results = [];
  await submitFrontier(records, author, comments, batch => {
    batches.push(batch.length);
    for (const [record, receipt] of batch) {
      assert.equal(record, records[results.length]);
      results.push(receipt);
    }
  });
  assert.equal(results.length, records.length);
  return results;
}

test('comments follow selected originals of the same puzzle across skipped items', async t => {
  const receipts = [{status: 'SUCCESS', id: 6}, {status: 'ALREADY_PRESENT', id: 2},
    {status: 'NOTHING_BEATEN'}, {status: 'FAILURE', error: 'overlap'}];
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({results: receipts}));
  const large = {...water, solutionKey: 'oversize'};
  await saveUserSolution(large, new Blob([new Uint8Array(128 * 1024 + 1)]));
  const other = await readFile(new URL('fixtures/verify/non-looping.solution', import.meta.url));
  const second = {...water, id: 'second', solutionKey: 'second', hash: createHash('sha256').update(other).digest('hex')};
  await saveUserSolution(second, new Blob([other]));
  const comments = new Map([['unselected', 'private'], ['second', '另一份'], ['missing', 'skipped'],
    ['invalid', 'x'.repeat(2049)], [water.id, '批量\n验证'], ['empty', '']]);
  const results = await send([water, {...water, id: 'missing', solutionKey: 'missing'}, {...water, puzzleId: 'P008'},
    {...water, id: 'empty'}, large, {...water, hash: 'stale'}, {...water, id: 'invalid'}, second,
    {...water, id: 'absent'}], ' Alice ', comments);
  assert.deepEqual(results.filter(r => r.status !== 'NOT_SENT'), receipts);
  assert.deepEqual(results.flatMap((r, i) => r.status === 'NOT_SENT' ? [i] : []), [1, 2, 4, 5, 6]);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, '/api/ollb/submissions');
  assert.equal(init.method, 'POST');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.redirect, 'error');
  assert.deepEqual(init.headers, {'X-OLLB-Submit': '1'});
  assert.equal([...init.body.keys()].length, 10);
  assert.deepEqual([...init.body].filter(([key]) => key.startsWith('comment[')),
    [['comment[0]', '批量\r\n验证'], ['comment[2]', '另一份']]);
  for (let i = 0; i < 4; i++) {
    const file = init.body.get(`solution[${i}]`);
    assert.equal(file.name, 'upload.solution');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), i === 2 ? other : bytes);
    assert.equal(init.body.get(`author[${i}]`), 'Alice');
  }
});

test('empty selections, unavailable originals and invalid metadata never send requests', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  assert.deepEqual(await send([]), []);
  for (const args of [[[water], ' '], [[water], 'x'.repeat(129)], [[{...water, solutionKey: undefined}]]]) {
    assert.equal((await send(...args))[0].status, 'NOT_SENT');
  }
  for (const value of ['x' + '\n'.repeat(1024) + 'x', '\ud800', 'a\0b']) {
    assert.equal((await send([water], 'Alice', new Map([[water.id, value]])))[0].status, 'NOT_SENT');
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('sequential requests fit both 200 solutions and 4 MiB including multipart overhead', async t => {
  const padded = {...water, solutionKey: 'padded', hash: undefined};
  await saveUserSolution(padded, new Blob([bytes, new Uint8Array(128 * 1024 - bytes.length)]));
  const records = [...Array(200).fill(water), ...Array(32).fill(padded)].map((record, i) => ({...record, id: String(i)}));
  const comments = new Map(records.map(r => [r.id, r.id.padEnd(2048, '水')]));
  const sizes = [], sent = [];
  let pending = false;
  t.mock.method(globalThis, 'fetch', async (_, {body}) => {
    assert.equal(pending, false);
    pending = true;
    const count = [...body.keys()].filter(key => key.startsWith('solution[')).length;
    assert.ok(body.has('solution[0]'));
    for (let i = 0; i < count; i++) sent.push(body.get(`comment[${i}]`));
    assert.ok((await new Response(body).arrayBuffer()).byteLength <= 4 * 1024 * 1024);
    sizes.push(count);
    pending = false;
    return Response.json({results: Array.from({length: count}, () => ({status: 'NOTHING_BEATEN'}))});
  });
  const batches = [];
  const results = await send(records, '名'.repeat(128), comments, batches);
  assert.deepEqual(batches, sizes);
  assert.ok(results.every(r => r.status === 'NOTHING_BEATEN'));
  assert.deepEqual(sent, [...comments.values()]);
  assert.equal(sizes[0], 200);
  assert.equal(sizes.length, 3);
});

test('a failed or uncertain batch stops later submissions and never retries', async t => {
  let reply;
  const fetch = t.mock.method(globalThis, 'fetch', async () => reply());
  for (const [status, respond] of [
    ['NOT_SENT', () => new Response(null, {status: 429})],
    ['UNKNOWN', () => new Response(null, {status: 503})],
    ['UNKNOWN', () => { throw new Error('offline'); }],
    ['UNKNOWN', () => Response.json({results: []})],
    ['UNKNOWN', () => Response.json({results: Array(200).fill({status: 'SUCCESS', id: 0})})],
  ]) {
    reply = respond;
    const calls = fetch.mock.callCount();
    const results = await send(Array(201).fill(water));
    assert.equal(fetch.mock.callCount(), calls + 1);
    assert.ok(results.slice(0, 200).every(r => r.status === status));
    assert.equal(results.at(-1).status, 'NOT_SENT');
    assert.match(results.at(-1).error, /Stopped/);
  }
});

test('a later timeout keeps earlier receipts and reports all remaining rows in one update', async t => {
  const confirmed = Array.from({length: 200}, (_, i) => ({status: 'SUCCESS', id: i + 1}));
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, {status: 504}));
  fetch.mock.mockImplementationOnce(async () => Response.json({results: confirmed}));
  const batches = [];
  const results = await send(Array(401).fill(water), 'Alice', new Map(), batches);
  assert.equal(fetch.mock.callCount(), 2);
  assert.deepEqual(batches, [200, 201]);
  assert.deepEqual(results.slice(0, 200), confirmed);
  assert.ok(results.slice(200, 400).every(r => r.status === 'UNKNOWN'));
  assert.equal(results[400].status, 'NOT_SENT');
});
