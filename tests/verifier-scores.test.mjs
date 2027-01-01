import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import {importTs} from './helpers/import-ts.mjs';

const {loadVerifier} = await importTs(new URL('../src/lib/verify/verifier.ts', import.meta.url));
const {computeScore} = await importTs(new URL('../src/lib/verify/metrics.ts', import.meta.url));
const wasm = await WebAssembly.compile(await readFile(new URL('../src/lib/verify/libverify.wasm', import.meta.url)));
const verifier = await loadVerifier(wasm);
const {runVerification} = await importTs(new URL('../src/lib/verify/run.ts', import.meta.url));
const fixture = (name) => readFile(new URL(`./fixtures/verify/${name}`, import.meta.url));

test('bundled fork verifier matches the TypeScript WASM export contract', async () => {
  const source = ts.createSourceFile('verifier.ts', await readFile(new URL('../src/lib/verify/verifier.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
  const contract = source.statements.find(s => ts.isInterfaceDeclaration(s) && s.name.text === 'VerifierExports');
  assert.ok(contract, 'VerifierExports interface must exist');
  const exports = new Map(WebAssembly.Module.exports(wasm).map(e => [e.name, e.kind]));
  for (const member of contract.members) {
    if (member.questionToken) continue;
    const name = member.name.getText(source);
    assert.equal(exports.get(name), ts.isFunctionTypeNode(member.type) ? 'function' : 'memory', `required WASM export: ${name}`);
  }
});

for (const name of ['looping', 'non-looping']) {
  test(`WASM ${name} score matches the upstream leaderboard, including independent L`, async () => {
    const expected = JSON.parse((await fixture(`${name}.json`)).toString().replace(/^\uFEFF/, '')).score;
    const puzzle = await readFile(new URL('../public/puzzles/P007.puzzle', import.meta.url));
    const ptr = verifier.create(puzzle, await fixture(`${name}.solution`));
    try {
      verifier.setCycleLimit(ptr, 150000);
      verifier.setCollisionCheckLimit(ptr, 0n);
      for (let i = 0; i < 150 && !verifier.converged(ptr) && !verifier.error(ptr); i++) verifier.advance(ptr, 1000);
      assert.equal(verifier.error(ptr), null);
      // Steady-state detection may precede the sixth product. The separate
      // completion measurement still has to match the leaderboard's cycles.
      assert.equal(verifier.converged(ptr), true);
      assert.deepEqual(computeScore(verifier, ptr, 'NORMAL'), expected);
    } finally { verifier.destroy(ptr); }
  });
}

test('victory-only verification stops at @V without advancing the steady-state simulation', async t => {
  const advance = t.mock.method(verifier, 'advance');
  const evaluate = t.mock.method(verifier, 'evaluate');
  const looping = t.mock.method(verifier, 'looping');
  const expected = JSON.parse((await fixture('post-win-collision.json')).toString());
  const puzzle = await readFile(new URL('../public/puzzles/P296.puzzle', import.meta.url));
  const result = await runVerification(await fixture('post-win-collision.solution'), puzzle,
    expected.puzzleType, expected.puzzleId, assert.fail, true);
  assert.equal(result.passed, true, result.error);
  assert.deepEqual(result.score, {...expected.score, looping: null});
  assert.equal(result.analysis, null);
  assert.equal(advance.mock.callCount(), 0);
  assert.equal(looping.mock.callCount(), 0);
  for (const call of evaluate.mock.calls) assert.doesNotMatch(call.arguments[1], /per repetition|steady state/);
});

test('victory-only verification rejects a collision before the winning delivery', async () => {
  const puzzle = await readFile(new URL('../public/puzzles/P007.puzzle', import.meta.url));
  const solution = await fixture('looping.solution');
  solution[91] = 'p'.charCodeAt(0); // Reverse the first pivot.
  const result = await runVerification(solution, puzzle, 'NORMAL', 'P007', undefined, true);
  assert.equal(result.passed, false);
  assert.equal(result.score, null);
  assert.match(result.error, /collision during motion.*cycle 20/);
});

test('unscored saves can win, but a repeating machine with no products skips the long completion run', async t => {
  const puzzle = await readFile(new URL('../public/puzzles/P007.puzzle', import.meta.url));
  const saved = await fixture('looping.solution');
  // Remove the four saved metric pairs from the v7 file.
  const start = 10 + saved[9];
  const draft = Buffer.concat([saved.subarray(0, start), Buffer.alloc(4), saved.subarray(start + 36)]);
  const verify = () => runVerification(draft, puzzle, 'NORMAL', 'P007', undefined, true);
  const working = await verify();
  assert.equal(working.score.cycles, 143);
  assert.equal(working.score.rate, null);

  draft[86 - 32] = 'g'.charCodeAt(0); // Replace the first grab with a release.
  const measurements = t.mock.method(verifier, 'evaluateInt');
  const stalled = await verify();
  assert.equal(stalled.passed, false);
  assert.match(stalled.error, /without delivering any products/);
  assert.ok(!measurements.mock.calls.some(call => call.arguments[1] === 'cycles'));
});

for (const stream of [false, true]) {
  test(`post-win collision preserves victory metrics and L=false with partials=${stream}`, async () => {
    const expected = JSON.parse((await fixture('post-win-collision.json')).toString());
    const puzzle = await readFile(new URL('../public/puzzles/P296.puzzle', import.meta.url));
    const partials = [];
    const result = await runVerification(await fixture('post-win-collision.solution'), puzzle, expected.puzzleType, expected.puzzleId,
      stream ? partial => partials.push(partial) : undefined);
    assert.equal(result.passed, true);
    assert.equal(result.error, null);
    assert.equal(result.score.looping, false, 'A captured post-win collision proves non-looping, not unknown');
    assert.deepEqual(result.score, expected.score, 'A stale collision error must not erase the first metric (cost)');
    assert.equal(result.analysis.collisionCycle, expected.collisionCycle);
    assert.equal(result.analysis.lastProductCycle, 29);
    if (stream) {
      assert.equal(partials.at(-1).limitReached, false);
      assert.equal(partials.at(-1).collisionIgnorable, true);
    }
  });
}

for (const name of ['looping', 'non-looping']) {
  test(`full verification retains the converged ${name} score with progress callbacks`, async () => {
    const expected = JSON.parse((await fixture(`${name}.json`)).toString().replace(/^\uFEFF/, '')).score;
    const puzzle = await readFile(new URL('../public/puzzles/P007.puzzle', import.meta.url));
    const result = await runVerification(await fixture(`${name}.solution`), puzzle, 'NORMAL', 'P007', () => {});
    assert.equal(result.passed, true);
    assert.deepEqual(result.score, expected);
  });
}

test('WASM retains incremental progress and measures growing width/bounding hex as per-output rates', async () => {
  const ptr = verifier.create(await fixture('growing.puzzle'), await fixture('growing.solution'));
  try {
    verifier.setCollisionCheckLimit(ptr, 0n);
    verifier.advance(ptr, 1);
    assert.equal(verifier.currentCycle(ptr), 1);
    assert.equal(verifier.converged(ptr), false);
    assert.deepEqual(verifier.outputIntervals(ptr), {count: 0, intervals: [], repeatAfter: -1});
    assert.equal(verifier.currentCycle(ptr), 1, 'interval getters must not run a full throughput simulation');
    let sawFiniteOutputs = false;
    for (let i = 0; i < 100 && !verifier.converged(ptr); i++) {
      verifier.advance(ptr, 1);
      const observed = verifier.outputIntervals(ptr);
      if (!verifier.converged(ptr) && observed.count > 0) {
        sawFiniteOutputs = true;
        assert.equal(observed.repeatAfter, -1, 'finite observed output must not be reported as infinite');
      }
    }
    assert.equal(sawFiniteOutputs, true);
    assert.equal(verifier.completed(ptr), true);
    assert.equal(verifier.converged(ptr), true);
    assert.equal(verifier.error(ptr), null);
    const result = computeScore(verifier, ptr, 'NORMAL');
    assert.equal(result.looping, true);
    assert.equal(result.rate, 3);
    assert.deepEqual(result.areaINF, {level: 1, value: 0.5});
    assert.deepEqual(result.heightINF, {level: 0, value: 4});
    assert.deepEqual(result.widthINF, {level: 1, value: 0.25});
    assert.deepEqual(result.boundingHexINF, {level: 1, value: 0.25});
  } finally { verifier.destroy(ptr); }
});
