import test from 'node:test';
import assert from 'node:assert/strict';
import { PRIOR_GAMES, bracketEstimates, bracketForRating, lobbySize, rankOptions, spreadRatio, tierOf, topFinishes, tribeAdjustment, tribeSignalVariance } from '../src/estimate.js';

const layer = rows => new Map(Object.entries(rows));

test('the widest bracket is taken as reported', () => {
  const out = bracketEstimates([layer({ a: { avg: 3.5, n: 1000 }, b: { avg: 4.5, n: 1000 } })]);
  assert.equal(out.get('a').est, 3.5);
});

test('a tiny sample is pulled toward what the wider bracket shows', () => {
  const wide = layer({ a: { avg: 4.0, n: 5000 }, b: { avg: 4.0, n: 5000 } });
  const narrow = layer({ a: { avg: 2.0, n: 5 }, b: { avg: 4.0, n: 5000 } });
  const out = bracketEstimates([wide, narrow]);
  assert.ok(out.get('a').est > 3.5, `5 lucky games should not move it far, got ${out.get('a').est}`);
});

test('a large sample mostly speaks for itself', () => {
  const wide = layer({ a: { avg: 4.0, n: 5000 }, b: { avg: 4.0, n: 5000 } });
  const narrow = layer({ a: { avg: 3.0, n: 4000 }, b: { avg: 4.0, n: 4000 } });
  const est = bracketEstimates([wide, narrow]).get('a').est;
  assert.ok(est < 3.1, `got ${est}`);
});

test('a hero missing from a bracket still gets an estimate from wider ones', () => {
  const wide = layer({ a: { avg: 4.3, n: 800 }, b: { avg: 4.0, n: 9000 } });
  const narrow = layer({ b: { avg: 3.8, n: 500 } });
  const a = bracketEstimates([wide, narrow]).get('a');
  assert.ok(a, 'estimate exists');
  assert.equal(a.n, 0);
  assert.ok(Math.abs(a.est - 4.1) < 0.1, `relative strength carried over, got ${a.est}`);
  assert.ok(a.se > 0.15, 'and it admits to being uncertain');
  assert.ok(PRIOR_GAMES > 0);
});

const hero = tribes => ({ tribes });
const tribe = (id, on, off) => ({ tribe: id, n: 2000, nOff: 2000, on, off, ref: (on + off) / 2 });

test('tribe adjustment counts only marked tribes until the lobby is complete', () => {
  const h = hero([tribe(20, 3.6, 4.4), tribe(14, 4.2, 3.8)]);
  const partial = tribeAdjustment(h, new Set([20]), 0.05, 5);
  assert.equal(partial.parts.length, 1);
  assert.ok(partial.shift < -0.3, 'a strong tribe in the lobby helps');

  const full = tribeAdjustment(h, new Set([20, 1, 2, 3, 4]), 0.05, 5);
  assert.equal(full.parts.length, 2, 'once complete, absent tribes count too');
  const absent = full.parts.find(p => p.tribe === 14);
  assert.equal(absent.inLobby, false);
  assert.ok(absent.effect < 0, 'a tribe that hurts this hero being absent helps');
});

test('thin tribe samples are discounted', () => {
  const big = hero([{ tribe: 20, n: 5000, nOff: 5000, on: 3.5, off: 4.5, ref: 4.0 }]);
  const small = hero([{ tribe: 20, n: 10, nOff: 10, on: 3.5, off: 4.5, ref: 4.0 }]);
  const lobby = new Set([20]);
  const signal = 0.01;
  assert.ok(Math.abs(tribeAdjustment(small, lobby, signal, 5).shift) < Math.abs(tribeAdjustment(big, lobby, signal, 5).shift) / 3);
});

test('signal variance is never zero and lobby size reads the data', () => {
  assert.ok(tribeSignalVariance([]) > 0);
  const heroes = [hero([...Array(10).keys()].map(i => ({ tribe: i, n: 100, nOff: 100, on: 4, off: 4, ref: 4 })))];
  assert.equal(lobbySize(heroes), 5);
});

test('ranking calls a tie a tie', () => {
  const ranked = rankOptions([
    { name: 'clear loser', est: 4.8, se: 0.05 },
    { name: 'best', est: 4.0, se: 0.05 },
    { name: 'noisy', est: 4.15, se: 0.3 },
    { name: 'no data', est: null, se: null },
  ]);
  assert.deepEqual(ranked.map(r => r.name), ['best', 'noisy', 'clear loser', 'no data']);
  assert.deepEqual(ranked.map(r => r.verdict), ['best', 'close', 'weaker', 'unknown']);
});

test('tiers run from good to bad as placement rises', () => {
  assert.deepEqual([-0.5, -0.2, 0, 0.2, 0.5].map(tierOf), ['S', 'A', 'B', 'C', 'D']);
});

test('a rating lands in the tightest bracket it qualifies for', () => {
  const cutoffs = [{ percentile: 100, mmr: 0 }, { percentile: 50, mmr: 6387 }, { percentile: 25, mmr: 7025 }, { percentile: 10, mmr: 7673 }, { percentile: 1, mmr: 10796 }];
  assert.equal(bracketForRating(7986, cutoffs), 10);
  assert.equal(bracketForRating(7000, cutoffs), 50);
  assert.equal(bracketForRating(100, cutoffs), 100);
  assert.equal(bracketForRating(null, cutoffs), 100);
});

test('top-4 finishes are read from a finishing distribution on any scale', () => {
  assert.deepEqual(topFinishes([20, 20, 20, 20, 10, 10, 0, 0], 1000), { n: 800, avg: 2.5 });
  assert.deepEqual(topFinishes([2, 2, 2, 2, 1, 1, 0, 0], 1000), { n: 800, avg: 2.5 });
  assert.equal(topFinishes([0, 0, 0, 0, 50, 50, 0, 0], 100), null, 'never in the top 4');
  assert.equal(topFinishes(null, 100), null);
});

test('places over the whole game spread about twice as much as places in the top 4', () => {
  const even = [1, 1, 1, 1, 1, 1, 1, 1];
  assert.ok(Math.abs(spreadRatio(even) - Math.sqrt(63 / 12) / Math.sqrt(15 / 12)) < 1e-9);
  assert.ok(spreadRatio(even) > 2 && spreadRatio(even) < 2.1);
  assert.equal(spreadRatio([1, 0, 0, 0, 0, 0, 0, 0]), null, 'no spread to compare');
});
