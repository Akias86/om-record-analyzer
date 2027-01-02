import test from 'node:test';
import assert from 'node:assert/strict';
import {importTs} from './helpers/import-ts.mjs';

const {default: worker} = await importTs(new URL('../worker/index.ts', import.meta.url));
const env = {OLLB_API: 'https://ollb.example', LEADERBOARD_API: 'https://community.example'};
const read = (path, init) => worker.fetch(new Request('https://analyzer.example/api/ollb/' + path, init), env);

test('OLLB reads forward only public GETs to the bound service without sharing caches or cookies', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ok: true}, {headers: {'Set-Cookie': 'private=1', 'Cache-Control': 'public'}}));
  const paths = ['champions', 'champions', 'records/history', 'records/history?before=123', 'records/history?limit=100', 'puzzles', 'puzzles/P030b/frontier',
    'challenges/weekly', 'challenges/weekly?week=previous', 'challenges/weekly?showAuthor=true',
    'challenges/weekly?week=current&showAuthor=false', 'challenges/weekly?week=previous&showAuthor=true',
    'records/history?puzzle_id=P007', 'records/history?puzzle_id=P030b&before=124&limit=1', 'records/history?puzzle_id=P007&limit=1',
    'puzzles/P007/history?before=124&limit=1', 'puzzles/P007/history?limit=1'];
  for (const path of paths) {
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
  assert.equal(upstream.mock.callCount(), paths.length);
});

test('weekly challenge preserves missing weeks and the retry delay for a pending draw', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({error: 'no previous challenge'}, {status: 404}));
  assert.equal((await read('challenges/weekly?week=previous')).status, 404);
  upstream.mock.mockImplementation(async () =>
    Response.json({error: 'weekly challenge unavailable'}, {status: 503, headers: {'Retry-After': '5'}}));
  const res = await read('challenges/weekly');
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '5');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(upstream.mock.callCount(), 2);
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
  for (const path of ['submissions', 'history', 'records/recent', 'records/changes/1970-01-01T00:00:00Z', 'records/0/file', 'puzzles/P007/file', 'puzzles/P007%2Fother/frontier',
    'puzzles/P007/other', 'challenges', 'challenges/daily', 'challenges/weekly/extra', '/other.example/champions']) {
    assert.equal((await read(path)).status, 404);
  }
  for (const path of ['records/history?limit=101', 'records/history?before=1&before=2', 'records/history?limit=0', 'records/history?limit=1&limit=1',
    'records/history?before=0', 'records/history?before=9007199254740992', 'records/history?before=1e2', 'records/history?other=1',
    'records/history?id=P007', 'records/history?puzzle_id=', 'records/history?puzzle_id=7',
    'records/history?puzzle_id=P007&puzzle_id=P204', 'puzzles/P007/history?puzzle_id=P204&limit=1',
    'challenges/weekly?week=next', 'challenges/weekly?week=', 'challenges/weekly?week=current&week=previous',
    'challenges/weekly?showAuthor=1', 'challenges/weekly?showAuthor=true&showAuthor=true', 'challenges/weekly?limit=1',
    'champions?other=2', 'records/9007199254740992/file', 'puzzles/P007/history',
    'puzzles/P007/history?limit=2', 'puzzles/P007/history?limit=1&before=0',
    'puzzles/P007/history?limit=1&before=9007199254740992', 'puzzles/P007/history?limit=1&limit=1']) {
    assert.equal((await read(path)).status, 400);
  }
  for (const path of ['champions', 'challenges/weekly']) {
    const res = await read(path, {method: 'POST'});
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('allow'), 'GET');
  }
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

const submitHeaders = {Origin: 'https://analyzer.example', 'X-OLLB-Submit': '1'};

test('only an explicit same-origin POST can submit the original multipart bytes to OLLB', async t => {
  const result = {results: [{status: 'FAILURE', error: 'overlap'}]};
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.json(result, {headers: {'Set-Cookie': 'private=1', 'Cache-Control': 'public'}}));
  const timeout = t.mock.method(AbortSignal, 'timeout');
  const form = new FormData();
  form.set('solution[0]', new Blob([Uint8Array.of(0, 255, 127)]), 'P007.solution');
  form.set('author[0]', 'test');
  const res = await read('submissions', {method: 'POST', body: form,
    headers: {...submitHeaders, 'Sec-Fetch-Site': 'same-origin', Cookie: 'private=1', Authorization: 'Bearer user'}});
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), result);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(upstream.mock.callCount(), 1);
  const [url, init] = upstream.mock.calls[0].arguments;
  assert.equal(String(url), env.OLLB_API + '/submissions');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'manual');
  assert.ok(timeout.mock.calls[0].arguments[0] > 30_000);
  const request = new Request(url, init);
  assert.deepEqual([...request.headers.keys()], ['accept', 'content-type']);
  const fields = await request.formData();
  assert.equal(fields.get('author[0]'), 'test');
  assert.deepEqual(new Uint8Array(await fields.get('solution[0]').arrayBuffer()), Uint8Array.of(0, 255, 127));
});

test('invalid and oversized submissions are rejected locally, including chunked bodies', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const headers = {...submitHeaders, 'Content-Type': 'multipart/form-data; boundary=test'};
  for (const [path, changes, status] of [
    ['submissions?foo=1', {}, 400], ['submissions/other', {}, 404], ['champions', {}, 405],
    ['submissions', {'X-OLLB-Submit': '0'}, 403], ['submissions', {Origin: 'https://other.example'}, 403],
    ['submissions', {'Sec-Fetch-Site': 'cross-site'}, 403], ['submissions', {'Content-Type': 'text/plain'}, 415],
    ['submissions', {'Content-Type': 'multipart/form-data'}, 415], ['submissions', {'Content-Length': '4194305'}, 413],
  ]) {
    const res = await read(path, {method: 'POST', headers: {...headers, ...changes}, body: 'x'});
    assert.equal(res.status, status);
  }
  const body = new ReadableStream({start(controller) {
    controller.enqueue(new Uint8Array(4 * 1024 * 1024));
    controller.enqueue(Uint8Array.of(1));
    controller.close();
  }});
  assert.equal((await read('submissions', {method: 'POST', headers, body, duplex: 'half'})).status, 413);
  assert.equal(upstream.mock.callCount(), 0);
});

test('submissions preserve only JSON error messages and do not follow redirects or retry', async t => {
  const submit = () => read('submissions', {method: 'POST', headers: submitHeaders, body: new FormData()});
  const upstream = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({error: 'slow down', detail: 'private'}, {status: 429}));
  let res = await submit();
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), {error: 'slow down'});
  upstream.mock.mockImplementation(async () => new Response('<html>', {status: 503}));
  res = await submit();
  assert.equal(res.status, 503);
  assert.equal(await res.text(), '');
  upstream.mock.mockImplementation(async () => Response.redirect('https://other.example/', 307));
  assert.equal((await submit()).status, 502);
  upstream.mock.mockImplementation(async () => { throw new TypeError('offline'); });
  assert.equal((await submit()).status, 502);
  assert.equal(upstream.mock.callCount(), 4);
});
