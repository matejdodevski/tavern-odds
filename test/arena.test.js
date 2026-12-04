import test from 'node:test';
import assert from 'node:assert/strict';
import { CLOSE_PICK, CURVE_CAP, classStandouts, curveBonus, curveNote, curveOf, decodeDeck, likelyCards, mulliganAdvice, rankPicks, redraftCuts, RUN_LIMITS, gamesPerRun, runShares, targetCurves } from '../src/arena.js';

const varint = n => {
  const out = [];
  do {
    let byte = n & 0x7f;
    n = Math.floor(n / 128);
    if (n) byte |= 0x80;
    out.push(byte);
  } while (n);
  return out;
};
const deckCode = ({ singles = [], doubles = [], many = [] }) =>
  Buffer.from([
    0, ...varint(1), ...varint(2), ...varint(1), ...varint(7),
    ...varint(singles.length), ...singles.flatMap(varint),
    ...varint(doubles.length), ...doubles.flatMap(varint),
    ...varint(many.length), ...many.flatMap(([dbf, n]) => [...varint(dbf), ...varint(n)]),
  ]).toString('base64');

test('reads deck codes, including cards with more than two copies', () => {
  const code = deckCode({ singles: [100, 70000], doubles: [300], many: [[400, 3]] });
  assert.deepEqual(decodeDeck(code), [100, 70000, 300, 300, 400, 400, 400]);
});

test('curves group costs the way the draft screen does, 0 to 6 and 7+', () => {
  assert.deepEqual(curveOf([0, 1, 2, 2, 7, 9, 12]), [1, 1, 2, 0, 0, 0, 0, 3]);
});

test('target curves weight each deck by its wins and lean on the shared curve for rare classes', () => {
  const cost = new Map([[1, 1], [2, 2], [3, 3]]);
  const deck = (dbf, n) => deckCode({ many: [[dbf, n]] });
  const runs = [
    { playerClass: 'mage', decklist: deck(1, 30), wins: 3 },
    { playerClass: 'mage', decklist: deck(2, 30), wins: 1 },
    { playerClass: 'mage', decklist: deck(3, 30), wins: 0 }, // a deck that won nothing says nothing
  ];
  const curves = targetCurves(runs, cost);
  assert.deepEqual(curves.all.curve.slice(0, 4), [0, 22.5, 7.5, 0]);
  // With only two decks the class curve is mostly the shared one, which here is the same thing.
  assert.deepEqual(curves.mage.curve.slice(0, 4), [0, 22.5, 7.5, 0]);
  assert.equal(curves.mage.decks, 2);
});

const target = [0, 3, 7, 6, 5, 3, 3, 3];

test('the curve rewards a cost the deck is short of, and more so late in the draft', () => {
  const empty = new Array(8).fill(0);
  assert.ok(curveBonus(2, empty, target, 2) > 0);
  assert.ok(curveBonus(2, empty, target, 25) > curveBonus(2, empty, target, 2));
  const flooded = [0, 0, 0, 0, 0, 0, 0, 9];
  assert.ok(curveBonus(8, flooded, target, 15) < 0);
  assert.equal(curveBonus(2, empty, target, 29), CURVE_CAP);
  assert.equal(curveBonus(2, empty, null, 10), 0);
  assert.equal(curveNote(2, empty, target, 20), 'Needs 2-drops');
  assert.equal(curveNote(9, flooded, target, 15), 'Plenty of 7+ drops');
});

const stat = (drawn, drawnWins, extra = {}) => ({ n: 1000, w: 500, dk: [800, 400], dr: [drawn, drawnWins], mh: [100, 50], kp: [100, 50], vs: {}, ...extra });
const cards = new Map([
  ['TWO', { name: 'Two Drop', cost: 2 }],
  ['FOUR', { name: 'Four Drop', cost: 4 }],
  ['BAD', { name: 'Weak Two', cost: 2 }],
  ['SEVEN', { name: 'Big One', cost: 7 }],
]);

test('picks follow win rate, and the curve settles close calls', () => {
  const classStats = { cards: { TWO: stat(4000, 2380), FOUR: stat(4000, 2400), BAD: stat(4000, 1800) } };
  const options = [{ id: 'TWO', slot: 0 }, { id: 'FOUR', slot: 1 }, { id: 'BAD', slot: 2 }];
  // Twelve picks in with no 2-drops at all: the 2-drop wins the close call against a slightly better 4-drop.
  const deck = Array(12).fill('FOUR');
  const ranked = rankPicks(options, { cards, classStats, globalStats: null, classWinrate: 0.5, deck, target });
  assert.equal(ranked[0].id, 'TWO');
  assert.equal(ranked[0].verdict, 'best');
  assert.equal(ranked[0].note, 'Needs 2-drops');
  // The weak 2-drop fills the same gap but is far worse, so the curve cannot carry it.
  assert.equal(ranked.at(-1).id, 'BAD');
  assert.equal(ranked.at(-1).verdict, 'weaker');
  // On an empty deck the better card simply wins.
  const fresh = rankPicks(options, { cards, classStats, globalStats: null, classWinrate: 0.5, deck: [], target });
  assert.equal(fresh[0].id, 'FOUR');
  assert.ok(fresh[1].gap < CLOSE_PICK && fresh[1].verdict === 'close');
});

test('a card few games have seen is pulled toward the class average, and missing numbers come from all classes', () => {
  const classStats = { cards: { TWO: stat(20, 20), FOUR: stat(4000, 2200) } };
  const globalStats = { cards: { TWO: stat(5000, 2600) } };
  const ranked = rankPicks([{ id: 'TWO', slot: 0 }, { id: 'FOUR', slot: 1 }], { cards, classStats, globalStats, classWinrate: 0.5, deck: [], target: null });
  const two = ranked.find(r => r.id === 'TWO');
  assert.equal(two.source, 'global'); // 20 games in this class is not enough
  assert.ok(Math.abs(two.drawnWinrate - 52) < 1e-9);
  const unknown = rankPicks([{ id: 'NOPE', slot: 0 }], { cards, classStats, globalStats, classWinrate: 0.5, deck: [], target: null });
  assert.equal(unknown[0].verdict, 'unknown');
});

test('mulligan keeps a card that wins more from the opening hand than from the deck', () => {
  const classStats = {
    cards: {
      TWO: stat(4000, 2000, { n: 4000, w: 2000, mh: [1500, 870], kp: [1000, 800] }), // 58% in hand vs 50% in deck
      SEVEN: stat(4000, 2000, { n: 4000, w: 2000, mh: [1500, 630], kp: [1000, 100] }), // 42% in hand
      FOUR: stat(4000, 2000, { n: 4000, w: 2000, mh: [1500, 752], kp: [1000, 500] }),
    },
  };
  const advice = mulliganAdvice(['TWO', 'SEVEN', 'FOUR'], { cards, classStats, globalStats: null, opponentClass: null });
  assert.deepEqual(advice.map(a => a.verdict), ['keep', 'toss', 'either']);
  assert.equal(advice[0].keptBy, 80);
  assert.deepEqual(advice.map(a => a.slot), [0, 1, 2]);
});

test('against a known class, the matchup moves the mulligan as its games add up', () => {
  const vs = { mage: { n: 3000, w: 1500, mh: [1200, 480] } }; // 40% in hand against mage
  const classStats = { cards: { TWO: stat(4000, 2000, { n: 4000, w: 2000, mh: [1500, 870], vs }) } };
  const [general] = mulliganAdvice(['TWO'], { cards, classStats, globalStats: null, opponentClass: 'rogue' });
  const [versusMage] = mulliganAdvice(['TWO'], { cards, classStats, globalStats: null, opponentClass: 'mage' });
  assert.equal(general.verdict, 'keep');
  assert.equal(versusMage.verdict, 'toss');
  assert.equal(versusMage.versus, true);
});

test('a Core-set copy of a card uses the numbers Firestone files under the original', () => {
  const named = new Map([...cards, ['CORE_TWO', { name: 'Two Drop', cost: 2 }]]);
  const classStats = { cards: { TWO: stat(4000, 2400) } };
  const [row] = rankPicks([{ id: 'CORE_TWO', slot: 0 }], { cards: named, classStats, globalStats: null, classWinrate: 0.5, deck: [], target: null });
  assert.equal(row.drawnWinrate, 60);
  const [kept] = mulliganAdvice(['CORE_TWO'], { cards: named, classStats, globalStats: null, opponentClass: null });
  assert.notEqual(kept.verdict, 'unknown');
});

const redraftCards = new Map([
  ['FILL', { name: 'Filler', cost: 3 }],
  ['WEAK', { name: 'Weak', cost: 3 }],
  ['GOOD', { name: 'Good', cost: 3 }],
  ['MEH', { name: 'Meh', cost: 3 }],
  ['WORSE', { name: 'Worse', cost: 3 }],
  ['TWO', { name: 'Two', cost: 2 }],
  ['THREE', { name: 'Three', cost: 3 }],
]);
const redraftStats = {
  cards: {
    FILL: stat(4000, 2000), WEAK: stat(4000, 1800), GOOD: stat(4000, 2200), MEH: stat(4000, 1920), WORSE: stat(4000, 1600),
    TWO: stat(4000, 1960), THREE: stat(4000, 2000),
  },
};
const copies = (id, n) => Array(n).fill(id);

test('a redraft keeps the best 30 of the 35, new cards and old alike', () => {
  const deck = [...copies('FILL', 28), ...copies('WEAK', 2)];
  const added = ['GOOD', 'GOOD', 'MEH', 'FILL', 'WORSE'];
  const { cuts, kept } = redraftCuts(deck, added, { cards: redraftCards, classStats: redraftStats, globalStats: null, classWinrate: 0.5, target: null });
  assert.equal(kept.length, 30);
  assert.deepEqual(cuts.map(c => [c.id, c.isNew]), [['WORSE', true], ['WEAK', false], ['WEAK', false], ['MEH', true], ['FILL', true]]);
  assert.equal(kept.filter(k => k.isNew).length, 2);
});

test('a redraft spares the cards of a cost the deck is short of, recounting the curve after each cut', () => {
  const target = [0, 0, 6, 24, 0, 0, 0, 0];
  const deck = [...copies('THREE', 28), ...copies('TWO', 2)];
  const added = copies('GOOD', 5);
  const { cuts } = redraftCuts(deck, added, { cards: redraftCards, classStats: redraftStats, globalStats: null, classWinrate: 0.5, target });
  // The 2-drops win a little less than the 3-drops, but there are too few of them to lose any.
  assert.deepEqual(cuts.map(c => c.id), copies('THREE', 5));
  assert.ok(cuts.every(c => /^\d+ 3-drops, winning decks run 24$/.test(c.note)), 'each cut says the deck has too many 3-drops');
});

test("a class's standout cards are its own non-legendary cards with the best win rate when drawn", () => {
  const pool = new Map([
    ['GREAT', { name: 'Great', cost: 3, cls: 'priest', rarity: 'RARE', type: 'MINION' }],
    ['GOOD', { name: 'Good', cost: 2, cls: 'priest', rarity: 'COMMON', type: 'SPELL' }],
    ['CORE_GOOD', { name: 'Good', cost: 2, cls: 'priest', rarity: 'COMMON', type: 'SPELL' }],
    ['LUCKY', { name: 'Lucky', cost: 1, cls: 'priest', rarity: 'EPIC', type: 'MINION' }],
    ['LEGEND', { name: 'Legend', cost: 5, cls: 'priest', rarity: 'LEGENDARY', type: 'MINION' }],
    ['TOKEN', { name: 'Token', cost: 10, cls: 'priest', rarity: null, type: 'LOCATION' }],
    ['NEUTRAL', { name: 'Neutral', cost: 4, cls: 'neutral', rarity: 'COMMON', type: 'MINION' }],
    ['MEH', { name: 'Meh', cost: 4, cls: 'priest', rarity: 'COMMON', type: 'MINION' }],
  ]);
  const classStats = {
    cards: {
      GREAT: stat(20000, 12000),
      GOOD: stat(3000, 1700),
      CORE_GOOD: stat(9000, 5000), // the same card under its Core id, with more games: this one counts
      LUCKY: stat(900, 700), // too few games
      LEGEND: stat(20000, 14000),
      TOKEN: stat(20000, 14000),
      NEUTRAL: stat(20000, 14000),
      MEH: stat(20000, 10000),
    },
  };
  const best = classStandouts('priest', { cards: pool, classStats, classWinrate: 0.5 });
  assert.deepEqual(best.map(c => c.id), ['GREAT', 'CORE_GOOD', 'MEH']);
  assert.ok(Math.abs(best[0].drawnWinrate - 60) < 1e-9);
  assert.ok(best[0].quality > 9.8 && best[0].quality < 10); // pulled a little toward the average
  assert.deepEqual(classStandouts('priest', { cards: pool, classStats, classWinrate: 0.5, count: 1 }).map(c => c.id), ['GREAT']);
  assert.deepEqual(classStandouts('priest', { cards: pool, classStats: null, classWinrate: 0.5 }), []);
});

test('a run lasts as many games as the race to its win or loss limit takes', () => {
  assert.equal(gamesPerRun(0.5, { wins: 1, losses: 1 }), 1);
  assert.ok(Math.abs(gamesPerRun(0.7, { wins: 2, losses: 1 }) - 1.7) < 1e-12); // a second game only after a win
  assert.ok(Math.abs(gamesPerRun(0, RUN_LIMITS.arena) - 2) < 1e-12); // two straight losses
  assert.ok(Math.abs(gamesPerRun(1, RUN_LIMITS['arena-underground']) - 12) < 1e-12);
});

test("a class's share of runs divides its games by how long its runs last", () => {
  // Mage wins three in four, so its runs last longer: twice Rogue's games can still be fewer runs.
  const limits = RUN_LIMITS.arena;
  const mageRun = gamesPerRun(0.75, limits);
  const rogueRun = gamesPerRun(0.5, limits);
  const shares = runShares({ mage: { games: 1000 * mageRun, wins: 750 * mageRun }, rogue: { games: 1000 * rogueRun, wins: 500 * rogueRun } }, limits);
  assert.ok(Math.abs(shares.mage - 50) < 1e-9 && Math.abs(shares.rogue - 50) < 1e-9);
  assert.ok(mageRun > rogueRun);
  assert.deepEqual(runShares({}), {});
});

test("an opponent's likely cards are their class's own cards in the most decks, cheapest first", () => {
  const pool = new Map([
    ['BOLT', { name: 'Bolt', cost: 1, cls: 'mage', rarity: 'COMMON', type: 'SPELL' }],
    ['STORM', { name: 'Storm', cost: 7, cls: 'mage', rarity: 'RARE', type: 'SPELL' }],
    ['CORE_STORM', { name: 'Storm', cost: 7, cls: 'mage', rarity: 'RARE', type: 'SPELL' }],
    ['RARELY', { name: 'Rarely', cost: 3, cls: 'mage', rarity: 'EPIC', type: 'MINION' }],
    ['NEUTRAL', { name: 'Neutral', cost: 2, cls: 'neutral', rarity: 'COMMON', type: 'MINION' }],
    ['TOKEN', { name: 'Token', cost: 0, cls: 'mage', rarity: null, type: 'MINION' }],
  ]);
  const inDecks = decks => ({ ...stat(1000, 500), dk: [decks, decks / 2] });
  const classStats = { cards: { BOLT: inDecks(600), STORM: inDecks(100), CORE_STORM: inDecks(400), RARELY: inDecks(50), NEUTRAL: inDecks(900), TOKEN: inDecks(900) } };
  const likely = likelyCards('mage', { cards: pool, classStats, classGames: 1000, count: 2 });
  assert.deepEqual(likely.map(c => [c.id, c.share]), [['BOLT', 60], ['CORE_STORM', 40]]);
  assert.deepEqual(likelyCards('mage', { cards: pool, classStats: null, classGames: 1000 }), []);
});
