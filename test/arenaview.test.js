import test from 'node:test';
import assert from 'node:assert/strict';
import { ArenaAdvisor, confirmedDeck } from '../src/arenaview.js';
import { RUN_LIMITS, gamesPerRun } from '../src/arena.js';

const rarity = id => (id.startsWith('L') ? 'LEGENDARY' : 'COMMON');

test('Legendary groups looked at count once: the last one, when the first ordinary card is taken', () => {
  // As on 14 November 2026: Neptulon and Y'Shaarj opened twice each, then Y'Shaarj taken, then ordinary picks.
  const chooses = ['L_NEPTULON', 'L_YSHAARJ', 'L_NEPTULON', 'L_YSHAARJ', 'GUIDE', 'VENDOR'];
  assert.deepEqual(confirmedDeck([], chooses, rarity), { deck: ['L_YSHAARJ', 'GUIDE', 'VENDOR'], grouping: false, tentative: 'L_YSHAARJ' });
});

test('while the groups are still being looked at, nothing is taken yet', () => {
  assert.deepEqual(confirmedDeck([], ['L_A', 'L_B'], rarity), { deck: [], grouping: true, tentative: 'L_B' });
});

test('a draft reopened mid-way starts from the deck Hearthstone lists, and later Legendaries are ordinary picks', () => {
  const { deck, grouping } = confirmedDeck(['L_YSHAARJ', 'GUIDE'], ['L_LATER', 'VENDOR'], rarity);
  assert.deepEqual(deck, ['L_YSHAARJ', 'GUIDE', 'L_LATER', 'VENDOR']);
  assert.equal(grouping, false);
});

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
const deckCode = many => Buffer.from([0, 1, 2, 1, ...varint(7), 0, 0, ...varint(many.length), ...many.flatMap(([dbf, n]) => [...varint(dbf), ...varint(n)])]).toString('base64');

function redraftAdvisor() {
  const card = (dbf, name, cost) => [dbf, name, cost, 'deathknight', 'COMMON', 'MINION'];
  const files = {
    'arena-cards': { cards: { FILL: card(1, 'Filler', 3), WEAK: card(2, 'Weak', 3), GOOD: card(3, 'Good', 3), WORSE: card(4, 'Worse', 3), HERO_11: [5, 'The Lich King', 0, 'deathknight', 'FREE', 'HERO'] } },
    'arena-classes-arena-underground': { classes: { deathknight: { games: 1000, wins: 500 } } },
    'arena-curves': { curves: {} },
  };
  const memo = new Map();
  const store = { read: key => files[key] ?? null, _memo: (key, build) => (memo.has(key) ? memo.get(key) : memo.set(key, build()).get(key)) };
  const stat = (drawn, wins) => ({ n: 1000, w: 500, dk: [800, 400], dr: [drawn, wins] });
  const stats = { cards: { FILL: stat(4000, 2000), WEAK: stat(4000, 1800), GOOD: stat(4000, 2200), WORSE: stat(4000, 1600) } };
  const data = { cardStats: (mode, context) => (mode === 'arena-underground' && context === 'deathknight' ? stats : null), portraits: () => new Map(), pendingPortraits: () => 0 };
  return new ArenaAdvisor({ store, data });
}

const afterRedraft = extra => ({
  scene: 'DRAFT', mode: 'ACTIVE_DRAFT_DECK', deckId: '7', hero: 'HERO_11', deck: ['FILL', 'WEAK'], listed: ['FILL', 'WEAK'], chooses: [], heroClicks: [],
  redraft: { id: '8', added: ['GOOD', 'GOOD', 'WORSE'], done: true }, deckCode: deckCode([[1, 28], [2, 2]]), ...extra,
});

test('after the redraft picks, the advice says what to take out and which new cards to put in', () => {
  // Normal Arena was the last mode played; the redraft is the Underground's, so its numbers are used.
  const view = redraftAdvisor().view(afterRedraft(), null, 'arena');
  assert.equal(view.arena.phase, 'cuts');
  assert.equal(view.arena.mode, 'arena-underground');
  assert.equal(view.arena.exact, true);
  assert.deepEqual(view.arena.takeOut.map(c => [c.id, c.count]), [['WEAK', 2]]);
  assert.deepEqual(view.arena.putIn.map(c => [c.id, c.count]), [['GOOD', 2]]);
  assert.deepEqual(view.arena.leaveOut.map(c => [c.id, c.count]), [['WORSE', 1]]);
});

test('without a game to give the full deck, each listed card counts once and as many cards are cut as were added', () => {
  const view = redraftAdvisor().view(afterRedraft({ deckCode: null }), null, 'arena');
  assert.equal(view.arena.exact, false);
  const cut = [...view.arena.takeOut, ...view.arena.leaveOut].reduce((n, c) => n + c.count, 0);
  assert.equal(cut, 3);
});

test('a deck code that no longer matches the listed deck is not trusted', () => {
  const view = redraftAdvisor().view(afterRedraft({ listed: ['FILL', 'GOOD'] }), null, 'arena');
  assert.equal(view.arena.exact, false);
});

test('during the redraft picks, the draft badges count the deck in full and say which Arena', () => {
  const view = redraftAdvisor().view(afterRedraft({ mode: 'REDRAFTING', redraft: { id: '8', added: ['GOOD'], done: false } }), null, 'arena');
  assert.equal(view.arena.phase, 'draft');
  assert.equal(view.arena.mode, 'arena-underground');
  assert.equal(view.arena.redraft, true);
  assert.equal(view.arena.pick, 2);
  assert.equal(view.arena.picks, 5);
  assert.equal(view.arena.curve.have.reduce((a, b) => a + b, 0), 31);
});

const inGame = deck => ({ arena: true, status: 'arena-game', hero: 'HERO_11', opponentHero: null, arenaMode: 'arena-underground', mulligan: null, deck });

test('during an Arena game, the deck list shows every card brought and how many are still in the deck', () => {
  const draft = { scene: 'GAMEPLAY', gameDeckCode: deckCode([[1, 28], [2, 2]]) };
  const view = redraftAdvisor().view(draft, inGame({ gone: { FILL: 3, WEAK: 2 }, inDeck: 25, size: 30 }), 'arena');
  assert.equal(view.status, 'arena-game');
  assert.equal(view.arena.phase, 'game');
  assert.deepEqual(view.arena.deck.cards.map(c => [c.id, c.count, c.left]), [['FILL', 28, 25], ['WEAK', 2, 0]]);
  assert.equal(view.arena.deck.inDeck, 25);
});

test('a deck list that does not hold the cards leaving the deck belongs to another deck, and is not shown', () => {
  const draft = { scene: 'GAMEPLAY', gameDeckCode: deckCode([[1, 30]]) };
  const view = redraftAdvisor().view(draft, inGame({ gone: { X1: 1, X2: 1, X3: 1 }, inDeck: 27, size: 30 }), 'arena');
  assert.equal(view, null);
});

test("the hero choice gives each class its share of runs and its best cards, once that class's stats are in", () => {
  const card = (dbf, name, cls, rarity = 'COMMON') => [dbf, name, 3, cls, rarity, 'MINION'];
  const files = {
    'arena-cards': {
      cards: {
        HERO_11: [5, 'The Lich King', 0, 'deathknight', 'FREE', 'HERO'],
        HERO_09: [6, 'Anduin Wrynn', 0, 'priest', 'FREE', 'HERO'],
        DK_GOOD: card(1, 'Ghoul', 'deathknight'),
        DK_BEST: card(2, 'Bloodfiend', 'deathknight', 'EPIC'),
      },
    },
    'arena-classes-arena': { classes: { deathknight: { games: 3000, wins: 2000 }, priest: { games: 1500, wins: 500 } } },
  };
  const memo = new Map();
  const store = { read: key => files[key] ?? null, _memo: (key, build) => (memo.has(key) ? memo.get(key) : memo.set(key, build()).get(key)) };
  const stat = (drawn, wins) => ({ n: 1000, w: 500, dk: [800, 400], dr: [drawn, wins] });
  const asked = [];
  const data = {
    cardStats: (mode, cls) => {
      asked.push(`${mode}/${cls}`);
      return cls === 'deathknight' ? { updated: 'today', cards: { DK_GOOD: stat(5000, 3500), DK_BEST: stat(5000, 4000) } } : null;
    },
    portraits: () => new Map(),
    pendingPortraits: () => 0,
  };
  const advisor = new ArenaAdvisor({ store, data });
  const draft = { scene: 'DRAFT', mode: 'DRAFTING', deckId: '9', hero: null, deck: [], chooses: [], heroClicks: [] };
  advisor.view(draft, null, 'arena');
  advisor.offer.slots[0].id = 'HERO_09';
  advisor.offer.slots[1].id = 'HERO_11';
  const { arena } = advisor.view(draft, null, 'arena');
  assert.equal(arena.phase, 'heroes');
  const dk = arena.options.find(o => o.className === 'deathknight');
  const priest = arena.options.find(o => o.className === 'priest');
  // Normal Arena's runs: Death Knight's last longer at its win rate, so twice the games is less than twice the runs.
  const dkRuns = 3000 / gamesPerRun(2 / 3, RUN_LIMITS.arena);
  const priestRuns = 1500 / gamesPerRun(1 / 3, RUN_LIMITS.arena);
  assert.ok(Math.abs(dk.runShare - (100 * dkRuns) / (dkRuns + priestRuns)) < 1e-9);
  assert.ok(Math.abs(dk.runShare + priest.runShare - 100) < 1e-9);
  assert.ok(dk.runShare < 200 / 3);
  assert.deepEqual(dk.standouts.map(c => c.id), ['DK_BEST', 'DK_GOOD']);
  assert.equal(priest.standouts, null); // still on its way
  assert.ok(asked.includes('arena/priest') && asked.includes('arena/deathknight'));
});

test("in an Arena game, the opponent's likely cards come with their mana next turn and what they have played", () => {
  const card = (dbf, name, cost, cls = 'paladin') => [dbf, name, cost, cls, 'COMMON', 'SPELL'];
  const files = {
    'arena-cards': {
      cards: {
        HERO_04: [5, 'Uther Lightbringer', 0, 'paladin', 'FREE', 'HERO'],
        HERO_11: [6, 'The Lich King', 0, 'deathknight', 'FREE', 'HERO'],
        SEAL: card(1, 'Seal', 1),
        CORE_SEAL: card(2, 'Seal', 1),
        HAMMER: card(3, 'Hammer', 4),
      },
    },
    'arena-classes-arena-underground': { classes: { paladin: { games: 1000, wins: 550 } } },
  };
  const memo = new Map();
  const store = { read: key => files[key] ?? null, _memo: (key, build) => (memo.has(key) ? memo.get(key) : memo.set(key, build()).get(key)) };
  const inDecks = decks => ({ n: decks, w: 0, dk: [decks, 0], dr: [0, 0] });
  const data = {
    cardStats: (mode, cls) => (mode === 'arena-underground' && cls === 'paladin' ? { updated: 'today', cards: { SEAL: inDecks(700), HAMMER: inDecks(300) } } : null),
    portraits: () => new Map(),
    pendingPortraits: () => 0,
  };
  const game = { arena: true, status: 'arena-game', hero: 'HERO_11', opponentHero: 'HERO_04', arenaMode: 'arena-underground', mulligan: null, deck: null, opponentMana: 3, opponentTurn: false, opponentSeen: { CORE_SEAL: 1 } };
  const view = new ArenaAdvisor({ store, data }).view(null, game, 'arena');
  assert.equal(view.status, 'arena-game');
  const { opponent } = view.arena;
  assert.equal(opponent.className, 'paladin');
  assert.equal(opponent.mana, 4); // your turn: one crystal more on theirs
  assert.deepEqual(opponent.cards.map(c => [c.id, c.share, c.seen]), [['SEAL', 70, 1], ['HAMMER', 30, 0]]); // the Core copy counts as the same card
  assert.equal(new ArenaAdvisor({ store, data }).view(null, { ...game, opponentTurn: true }, 'arena').arena.opponent.mana, 3);
});
