import test from 'node:test';
import assert from 'node:assert/strict';
import {importTs} from './helpers/import-ts.mjs';

const {default: worker} = await importTs(new URL('../worker/index.ts', import.meta.url));
const env = {OLLB_API: 'https://ollb.example', LEADERBOARD_API: 'https://community.example'};
const read = (path, init) => worker.fetch(new Request('https://analyzer.example/api/ollb/' + path, init), env);

test('OLLB reads forward only public GETs to the bound service without sharing caches or cookies', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ok: true}, {headers: {'Set-Cookie': 'private=1', 'Cache-Control': 'public'}}));
  for (const path of ['champions', 'champions', 'records/recent', 'records/recent?before=123', 'puzzles', 'puzzles/P030b/frontier',
    'puzzles/P007/history?before=124&limit=1', 'puzzles/P007/history?limit=1']) {
    const res = await read(path, {headers: {Cookie: 'secret=1', Authorization: 'Bearer hidden'}});
    const [target, {signal, ...init}] = upstream.mock.calls.at(-1).arguments;
    assert.equal(String(target), env.OLLB_API + '/' + path);
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(init, {headers: {Accept: 'application/json'}, redirect: 'manual'});
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('set-cookie'), null);
    assert.deepEqual(await res.json(), {ok: true});
  }
  assert.equal(upstream.mock.callCount(), 8);
});

test('OLLB distinguishes an upstream timeout from a connection failure', async t => {
  const controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', ms => {
    assert.equal(ms, 15_000);
    return controller.signal;
  });
  t.mock.method(globalThis, 'fetch', async (_, {signal}) => {
    signal.throwIfAborted();
    throw new TypeError('offline');
  });
  assert.equal((await read('champions')).status, 502);
  controller.abort();
  assert.equal((await read('puzzles/P007/frontier')).status, 504);
});

test('solution downloads retain the original bytes and use the matched record ID', async t => {
  const bytes = Uint8Array.of(0, 255, 12);
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    new Response(bytes, {headers: {'Content-Type': 'application/octet-stream'}}));
  const res = await read('records/123/file');
  const [target, init] = upstream.mock.calls[0].arguments;
  assert.equal(String(target), env.OLLB_API + '/records/123/file');
  assert.equal(init.headers.Accept, 'application/octet-stream');
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('content-disposition'), 'attachment; filename="123.solution"');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes);
});

test('unapproved paths, writes and invalid lookup parameters never reach OLLB', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  for (const path of ['submissions', 'records/changes/1970-01-01T00:00:00Z', 'records/0/file', 'puzzles/P007/file', 'puzzles/P007%2Fother/frontier',
    'puzzles/P007/other', '/other.example/champions']) {
    assert.equal((await read(path)).status, 404);
  }
  for (const path of ['records/recent?limit=200', 'records/recent?before=1&before=2', 'records/recent?before=1&limit=1',
    'records/recent?before=0', 'records/recent?before=9007199254740992', 'records/recent?before=1e2',
    'champions?other=2', 'records/9007199254740992/file', 'puzzles/P007/history',
    'puzzles/P007/history?limit=2', 'puzzles/P007/history?limit=1&before=0',
    'puzzles/P007/history?limit=1&before=9007199254740992', 'puzzles/P007/history?limit=1&limit=1']) {
    assert.equal((await read(path)).status, 400);
  }
  const res = await read('champions', {method: 'POST'});
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET');
  assert.equal(upstream.mock.callCount(), 0);
});

test('wrong response types, redirects and partial downloads cannot masquerade as OLLB data', async t => {
  let reply;
  t.mock.method(globalThis, 'fetch', async () => reply);
  for (reply of [new Response('<html>'), Response.redirect('https://other.example/'), Response.json({}, {status: 206})]) {
    assert.equal((await read('champions')).status, 502);
  }
  reply = Response.json({});
  assert.equal((await read('records/1/file')).status, 502);
  reply = Response.json({error: 'missing'}, {status: 404});
  assert.equal((await read('records/1/file')).status, 404);
});
