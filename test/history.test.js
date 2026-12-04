import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { History, parseHdtGames, ratingChange, seasonsOf } from '../src/history.js';

const XML = `<BgsLastGames><Game Player="Someone#1234" StartTime="2026-11-08T09:23:50.77+01:00" EndTime="2026-11-08T09:52:44.77+01:00" Hero="BG25_HERO_105" Rating="7853" RatingAfter="7935" Placemenent="2" FriendlyGame="false" Duos="false"><FinalBoard /></Game>
<Game Player="Someone#1234" StartTime="2026-11-08T10:40:23.44+01:00" EndTime="2026-11-08T10:43:21.38+01:00" Hero="TB_BaconShop_HERO_90_SKIN_G" Rating="7962" RatingAfter="7986" Placemenent="4" FriendlyGame="false" Duos="false"></Game></BgsLastGames>`;

const fresh = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tavern-odds-'));
  return new History({ file: path.join(dir, 'games.json'), scannedFile: path.join(dir, 'scanned.json') });
};

test('reads HDT records without keeping the player name', () => {
  const games = parseHdtGames(XML);
  assert.equal(games.length, 2);
  assert.equal(games[0].placement, 2);
  assert.equal(games[0].ratingAfter, 7935);
  assert.ok(!JSON.stringify(games).includes('Someone'));
});

test('merges a log record with the HDT record of the same game', () => {
  const h = fresh();
  parseHdtGames(XML).forEach(g => h.upsert(g));
  h.upsert({
    start: '2026-11-08T08:23:52.000Z',
    end: '2026-11-08T08:52:42.000Z',
    hero: 'BG25_HERO_105',
    placement: 2,
    duos: false,
    friendly: false,
    offered: ['BG25_HERO_105', 'BG34_HERO_002'],
    trinkets: [{ kind: 'lesser', offered: ['A'], chosen: 'A' }],
  });
  assert.equal(h.games.length, 2, 'no duplicate created');
  const merged = h.games.find(g => g.hero === 'BG25_HERO_105');
  assert.equal(merged.ratingAfter, 7935, 'rating kept from HDT');
  assert.equal(merged.offered.length, 2, 'offers added from the log');
});

test('a skinned hero still merges with its base hero', () => {
  const h = fresh();
  parseHdtGames(XML).forEach(g => h.upsert(g));
  h.upsert({ start: '2026-11-08T09:20:48.000Z', end: '2026-11-08T09:42:38.000Z', hero: 'TB_BaconShop_HERO_90', placement: 4, offered: ['X', 'Y'], trinkets: [] });
  assert.equal(h.games.length, 2);
});

test('separate games stay separate', () => {
  const h = fresh();
  h.upsert({ start: '2026-11-08T08:00:00.000Z', end: '2026-11-08T08:30:00.000Z', hero: 'A', placement: 1 });
  h.upsert({ start: '2026-11-08T09:00:00.000Z', end: '2026-11-08T09:30:00.000Z', hero: 'A', placement: 5 });
  assert.equal(h.games.length, 2);
});

test('friendly and unfinished games do not count, and the newest rating is current', () => {
  const h = fresh();
  h.upsert({ start: '2026-11-08T08:00:00.000Z', hero: 'A', placement: 1, rating: 7000, ratingAfter: 7100 });
  h.upsert({ start: '2026-11-08T09:00:00.000Z', hero: 'B', placement: 2, rating: 7100, ratingAfter: 7150 });
  h.upsert({ start: '2026-11-08T10:00:00.000Z', hero: 'C', placement: 3, friendly: true });
  h.upsert({ start: '2026-11-08T11:00:00.000Z', hero: 'D', placement: null });
  assert.equal(h.completed().length, 2);
  assert.equal(h.currentRating(), 7150);
});

test('saved history survives a restart', () => {
  const h = fresh();
  h.upsert({ start: '2026-11-08T08:00:00.000Z', hero: 'A', placement: 1 });
  h.save();
  const again = new History({ file: h.file, scannedFile: h.scannedFile });
  assert.equal(again.games.length, 1);
});

test('a season reset is a new season, not a lost game', () => {
  const games = [
    { start: '2026-11-30T18:00:00.000Z', placement: 2, rating: 7600, ratingAfter: 7680 },
    { start: '2026-11-30T19:00:00.000Z', placement: 5, rating: 7680, ratingAfter: 7623 },
    // Season 15 starts: the game reads the old rating before and the new one after.
    { start: '2026-12-01T22:21:00.000Z', placement: 6, rating: 7623, ratingAfter: 21 },
    { start: '2026-12-02T18:00:00.000Z', placement: 4, rating: 21, ratingAfter: 192 },
    // Games the app missed lie between these two.
    { start: '2026-12-03T17:00:00.000Z', placement: 4, rating: 2052, ratingAfter: 2224 },
  ];
  const seasons = seasonsOf(games);
  assert.deepEqual(seasons.map(s => [s.games.length, s.from, s.change]), [[2, 7600, 23], [3, 0, 2224]]);
  assert.equal(ratingChange(games[2]), 21, 'the first game of a season counts from 0');
  assert.equal(ratingChange(games[1]), -57);

  // A season can also start between two games, when the first game of it already reads the new rating.
  assert.deepEqual(seasonsOf([games[0], { ...games[3], rating: 0 }]).map(s => s.from), [7600, 0]);
});

test("after a season reset the bracket goes by last season's final rating until the new rating passes it", () => {
  const h = fresh();
  h.upsert({ start: '2026-11-30T18:00:00.000Z', hero: 'A', placement: 2, rating: 7600, ratingAfter: 7680 });
  h.upsert({ start: '2026-12-01T22:21:00.000Z', hero: 'B', placement: 6, rating: 7623, ratingAfter: 21 });
  h.upsert({ start: '2026-12-03T17:00:00.000Z', hero: 'C', placement: 4, rating: 2052, ratingAfter: 2224 });
  assert.equal(h.seasonStart(), '2026-12-01T22:21:00.000Z');
  assert.deepEqual(h.bracketRating(), { rating: 7623, lastSeason: true });
  const cutoffs = [{ percentile: 100, mmr: 0 }, { percentile: 50, mmr: 1371 }, { percentile: 25, mmr: 2508 }, { percentile: 10, mmr: 4100 }, { percentile: 1, mmr: 7076 }];
  assert.equal(h.bracketFor({ cutoffs: () => cutoffs }), 1);
  h.upsert({ start: '2026-12-20T17:00:00.000Z', hero: 'D', placement: 1, rating: 7600, ratingAfter: 7700 });
  assert.deepEqual(h.bracketRating(), { rating: 7700, lastSeason: false }, "this season's rating has passed last season's");
});

test('with no season reset on record there is no season start and the current rating places you', () => {
  const h = fresh();
  h.upsert({ start: '2026-11-30T18:00:00.000Z', hero: 'A', placement: 2, rating: 5000, ratingAfter: 5080 });
  assert.equal(h.seasonStart(), null);
  assert.deepEqual(h.bracketRating(), { rating: 5080, lastSeason: false });
});
