import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, boardStats, paceOf, playRating, ratingOf } from '../src/store.js';

const MURLOC = 14;
const MECH = 17;
const BEAST = 20;

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tavern-odds-store-'));
  const write = (name, value) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(value));
  const minion = (id, name, races) => ({ id, name, text: '', type: 'MINION', tier: 1, races, pool: true });
  write('cards', {
    cards: {
      M1: minion('M1', 'Murloc One', ['MURLOC']),
      M2: minion('M2', 'Murloc Two', ['MURLOC']),
      M3: minion('M3', 'Murloc Three', ['MURLOC']),
      R1: minion('R1', 'Robot One', ['MECHANICAL']),
      R2: minion('R2', 'Robot Two', ['MECHANICAL']),
      B1: minion('B1', 'Beast One', ['BEAST']),
      DUAL: minion('DUAL', 'Mech Beast', ['MECHANICAL', 'BEAST']),
      ANY: minion('ANY', 'Amalgam', ['ALL']),
      TOKEN: { id: 'TOKEN', name: 'Token', text: '', type: 'MINION', races: ['DEMON'], pool: false },
      RETIRED: { id: 'RETIRED', name: 'Retired Murloc', text: '', type: 'MINION', tier: 2, races: ['MURLOC'], pool: false },
      GEMS: { id: 'GEMS', name: 'Gem Delivery', text: '', type: 'BATTLEGROUND_SPELL', pool: false },
      T1: { id: 'T1', name: 'Fishing Rod', text: '', type: 'BATTLEGROUND_TRINKET', school: 'LESSER_TRINKET', assoc: ['MURLOC', 'MECHANICAL'] },
      T2: { id: 'T2', name: 'Coin Purse', text: '', type: 'BATTLEGROUND_TRINKET', school: 'LESSER_TRINKET', assoc: null },
    },
    skinToBase: {},
    goldToBase: { M1_GOLD: 'M1' },
  });
  const byMmr = avg => ({ 100: { n: 500, avg } });
  write('comps-last-patch', {
    comps: [
      { id: 'murloc_fish', byMmr: byMmr(3.2), places: { 100: [30, 20, 15, 10, 10, 7, 5, 3] }, core: [], heroes: [{ id: 'H1', n: 100, avg: 2.9 }], examples: [{ hero: 'H1', mmr: 9000, turn: 14, board: [{ id: 'M1', atk: 5, health: 6, golden: true }] }] },
      { id: 'mech_robots', byMmr: byMmr(4.6), places: { 100: [5, 10, 15, 20, 15, 15, 10, 10] }, core: [], heroes: [{ id: 'H1', n: 100, avg: 2.5 }] },
    ],
  });
  write('guides-comps', {
    murloc_fish: { name: 'Fish Tank', cards: [{ id: 'RETIRED', name: 'Retired Murloc', status: 'CORE' }, { id: 'M1', name: 'Murloc One', status: 'CORE' }, { id: 'M2', name: 'Murloc Two', status: 'CORE' }, { id: 'M3', name: 'Murloc Three', status: 'ADDON' }, { id: '#N/A', name: '', status: 'ADDON' }], tips: [] },
    mech_robots: { name: 'Robots', cards: [{ id: 'R1', name: 'Robot One', status: 'CORE' }, { id: 'R2', name: 'Robot Two', status: 'CORE' }, { id: 'GEMS', name: 'Gem Delivery', status: 'ADDON' }], tips: [] },
  });
  return new Store(dir);
}

const board = (...ids) => ids.map(cardId => ({ cardId, atk: 1, health: 1 }));

test('the shop proves a tribe only through minions with exactly one tribe from the pool', () => {
  const store = fixture();
  assert.deepEqual([...store.lobbyFromShop(['M1', 'R1'])].sort(), [MURLOC, MECH].sort());
  assert.equal(store.lobbyFromShop(['DUAL']).size, 0, 'a two-tribe minion can appear with only one of its tribes in the lobby');
  assert.equal(store.lobbyFromShop(['ANY']).size, 0);
  assert.equal(store.lobbyFromShop(['TOKEN']).size, 0, 'non-pool cards prove nothing');
  assert.deepEqual([...store.lobbyFromShop(['M1_GOLD'])], [MURLOC], 'golden copies count as their normal minion');
});

test('a board is matched to its comp, rated, and told what is missing', () => {
  const store = fixture();
  const found = store.identifyComp(board('M1', 'M3', 'B1'), 100);
  assert.equal(found.name, 'Fish Tank');
  assert.equal(found.clear, false, 'one key card is only a likely match');
  assert.deepEqual(found.need, ['Murloc Two']);
  assert.deepEqual(found.needCards, [{ id: 'M2', name: 'Murloc Two' }], 'missing cards carry their id, for the portrait');
  assert.equal(found.have, 1);
  assert.equal(found.total, 2);
  assert.equal(store.identifyComp(board('M1', 'M2'), 100).clear, true);
  assert.equal(store.identifyComp(board('M1_GOLD', 'M2'), 100).name, 'Fish Tank');
  assert.equal(store.identifyComp(board('B1', 'DUAL'), 100), null, 'no key cards means no named comp');
});

test('a guide that still names a minion no longer in the game does not count it', () => {
  const store = fixture();
  const guides = store.compGuides(100);
  const fish = guides.find(g => g.name === 'Fish Tank');
  assert.deepEqual(fish.core.map(c => c.id), ['M1', 'M2'], 'retired minions leave the guide');
  assert.deepEqual(fish.addon.map(c => c.id), ['M3'], 'and so does a broken entry');
  assert.deepEqual(guides.find(g => g.name === 'Robots').addon.map(c => c.id), ['GEMS'], 'a tavern spell is never in the minion pool, and stays');

  const current = store.identifyComp(board('M1', 'M3'), 100);
  assert.equal(current.total, 2, 'it is not a key card you could still collect');
  assert.deepEqual(current.need, ['Murloc Two']);
  assert.deepEqual(store.shopPicks(['RETIRED'], board('M1', 'M3'), current, [], 100), []);
  assert.ok(!store.compsForHero('H1', 100).flatMap(c => c.core).includes('Retired Murloc'), 'nor is it suggested beside a comp');
});

test('the shop alert names what your comp is missing, and key cards first', () => {
  const store = fixture();
  const current = store.identifyComp(board('M1', 'M3'), 100);
  const picks = store.shopPicks(['M3', 'M2', 'B1'], board('M1'), current, [], 100);
  assert.deepEqual(picks.map(p => p.id), ['M2', 'M3'], 'addon cards count too, but after key cards');
  assert.equal(picks[0].forCurrent, true);
  assert.equal(picks[0].comp, 'Fish Tank');
  assert.deepEqual(store.shopPicks(['M1'], board('M1'), current, [], 100), [], 'a card you already have is not news');
  assert.deepEqual(store.shopPicks(['M1_GOLD'], board('M3'), current, [], 100).map(p => p.id), ['M1'], 'a golden copy counts as its normal minion');
  assert.deepEqual(store.shopPicks([], board('M1'), current, [], 100), [], 'an empty shop has nothing to say');
});

test('before you have a comp, the shop alert looks for key cards of your strongest comps only', () => {
  const store = fixture();
  const comps = [{ id: 'mech_robots', rating: 'Strong' }, { id: 'murloc_fish', rating: 'Weak' }];
  const picks = store.shopPicks(['R1', 'M1'], [], null, comps, 100);
  assert.deepEqual(picks.map(p => p.id), ['R1'], 'a weak comp does not earn an alert');
  assert.equal(picks[0].forCurrent, false);
  assert.equal(picks[0].comp, 'Robots');
  const addon = store.shopPicks(['M3'], [], null, [{ id: 'murloc_fish', rating: 'Strong' }], 100);
  assert.deepEqual(addon, [], 'with no comp yet, only key cards are worth interrupting for');
});

test('a comp whose tribe is not in the lobby is never named or recommended', () => {
  const store = fixture();
  const lobby = new Set([BEAST, MECH]);
  assert.equal(store.identifyComp(board('M1', 'M2'), 100, lobby), null);
  assert.deepEqual(store.compsForHero('H1', 100, lobby).map(c => c.name), ['Robots']);
  assert.deepEqual(store.compsForHero('H1', 100, null).map(c => c.name).sort(), ['Fish Tank', 'Robots']);
});

test('trinket comps follow the trinket tribes and the lobby', () => {
  const store = fixture();
  assert.deepEqual(store.compsForTrinket('T1', 100).map(c => c.name), ['Fish Tank', 'Robots']);
  assert.deepEqual(store.compsForTrinket('T1', 100, new Set([MECH])).map(c => c.name), ['Robots']);
  assert.deepEqual(store.compsForTrinket('T2', 100), [], 'a tribeless trinket has nothing to suggest until the lobby is known');
  assert.deepEqual(store.compsForTrinket('T2', 100, new Set([MECH])).map(c => c.name), ['Robots'], 'then it gets the best comps in the lobby');
});

test('a comp is rated on how this hero does with it, not only on the comp', () => {
  const store = fixture();
  assert.equal(store.comps({ mmr: 100 }).rows.find(r => r.name === 'Robots').tier, 'D', 'weak overall');
  const robots = store.compsForHero('H1', 100).find(c => c.name === 'Robots');
  assert.ok(robots.est < 3.9, 'this hero does well on it');
  assert.equal(robots.rating, 'Strong');
});

test('a comp that only comes together late is not rated up for missing the early exits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tavern-odds-late-'));
  const write = (name, value) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(value));
  const comp = (id, places) => {
    const avg = places.reduce((sum, share, i) => sum + share * (i + 1), 0) / 100;
    return { id, byMmr: { 100: { n: 1000, avg } }, places: { 100: places }, core: [], heroes: [] };
  };
  write('cards', { cards: {}, skinToBase: {}, goldToBase: {} });
  write('guides-comps', {});
  write('comps-last-patch', {
    comps: [
      // Named only on boards that outlived the first two exits, and no better than the rest once in the top 4.
      comp('dragon_late', [20, 20, 20, 20, 12, 8, 0, 0]),
      // The same top 4, but also named on the boards of early exits.
      comp('beast_early', [12, 12, 12, 12, 13, 13, 13, 13]),
      // Goes out early as often, but wins far more once in the top 4.
      comp('pirate_highroll', [25, 10, 8, 7, 10, 12, 13, 15]),
    ],
  });
  const rows = new Store(dir).comps({ mmr: 100 }).rows;
  const row = id => rows.find(r => r.id === id);
  assert.ok(row('dragon_late').avg < row('pirate_highroll').avg - 1, 'the plain average flatters the late comp');
  assert.equal(row('dragon_late').tier, row('beast_early').tier, 'judged on the top 4, the late comp is no better than the early one');
  assert.equal(row('dragon_late').topAvg, 2.5);
  assert.deepEqual(rows.map(r => r.id).slice(0, 1), ['pirate_highroll'], 'the comp that wins more in the top 4 rates best');
  assert.equal(row('pirate_highroll').tier, 'S');
});

test('comp guides list the lobby only, best tier first, with core and addon cards apart', () => {
  const store = fixture();
  const all = store.compGuides(100);
  assert.deepEqual(all.map(g => g.name), ['Fish Tank', 'Robots']);
  assert.ok(all[0].tier < all[1].tier || all[0].tier === 'S', 'the better comp comes first');
  assert.deepEqual(all[0].core.map(c => c.name), ['Murloc One', 'Murloc Two']);
  assert.deepEqual(all[0].addon.map(c => c.name), ['Murloc Three']);
  assert.deepEqual(store.compGuides(100, new Set([MECH])).map(g => g.name), ['Robots']);
  assert.deepEqual(all[0].examples[0].board, [{ id: 'M1', atk: 5, health: 6, golden: true, name: 'Murloc One' }], 'example boards carry minion names');
  assert.deepEqual(all[1].examples, [], 'a comp with no saved boards simply has none');
  assert.equal(all[0].top4, 75, 'top 4 is the share of games finished 1st to 4th');
  assert.equal(all[0].first, 30, '1st is the share of games won outright');
});

test('a comp with few games in your bracket leans on the wider brackets for its top 4 and 1st place rates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tavern-odds-rates-'));
  const write = (name, value) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(value));
  const even = [12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5, 12.5];
  write('cards', { cards: {}, skinToBase: {}, goldToBase: {} });
  write('guides-comps', {});
  write('comps-last-patch', {
    comps: [
      // Ten lucky games at the top: all in the top 4, half of them won.
      { id: 'beast_lucky', byMmr: { 100: { n: 1000, avg: 4.2 }, 10: { n: 10, avg: 1.5 } }, places: { 100: [15, 15, 15, 15, 10, 10, 10, 10], 10: [50, 50, 0, 0, 0, 0, 0, 0] }, core: [], heroes: [] },
      { id: 'mech_plain', byMmr: { 100: { n: 1000, avg: 4.5 }, 10: { n: 1000, avg: 4.5 } }, places: { 100: even, 10: even }, core: [], heroes: [] },
    ],
  });
  const store = new Store(dir);
  const lucky = store.comps({ mmr: 10 }).rows.find(r => r.id === 'beast_lucky');
  assert.equal(lucky.top4, 100, 'the raw rate is kept as it was');
  assert.ok(lucky.top4Est > 55 && lucky.top4Est < 65, `steadied top 4 sits near the wider brackets' 60%, got ${lucky.top4Est}`);
  assert.ok(lucky.winEst > 15 && lucky.winEst < 25, `steadied 1st place sits near the wider brackets' 15%, got ${lucky.winEst}`);
  const plain = store.compGuides(10).find(g => g.id === 'mech_plain');
  assert.ok(Math.abs(plain.top4 - 50) < 1 && Math.abs(plain.first - 12.5) < 1, 'plenty of games barely moves a rate');
});

test('ratings and pace read in plain words', () => {
  assert.deepEqual(['S', 'A', 'B', 'C', 'D', null].map(ratingOf), ['Strong', 'Strong', 'Okay', 'Weak', 'Weak', 'Few games']);
  assert.equal(boardStats([{ atk: 3, health: 4 }, { atk: 1, health: 1 }]), 9);
  assert.equal(paceOf(120, 100), 'Ahead');
  assert.equal(paceOf(100, 100), 'On pace');
  assert.equal(paceOf(50, 100), 'Behind');
  assert.equal(paceOf(null, 100), null);
});

test('Bob\'s row names the builds each minion fits, and marks key cards of your comp in gold', () => {
  const store = fixture();
  const current = store.identifyComp(board('M1', 'M3'), 100);
  const row = [{ cardId: 'M2', slot: 0 }, { cardId: 'M3', slot: 1 }, { cardId: 'B1', slot: 2 }, { cardId: 'M1_GOLD', slot: 3 }, { cardId: 'GEMS', slot: 4, spell: true }];
  const tavern = store.tavernRow(row, board('M1', 'M3'), current, [], 100);
  assert.equal(tavern.size, 5, 'the spell keeps its place in the row');
  assert.deepEqual(tavern.minions.map(m => [m.id, m.slot, m.key, m.core, m.fits]), [
    ['M2', 0, 'Fish Tank', 1, 1],
    ['M3', 1, null, 0, 1],
    ['B1', 2, null, 0, 0],
    ['M1', 3, 'Fish Tank', 1, 1],
  ]);
  assert.deepEqual(tavern.minions[0].builds, [{ name: 'Fish Tank', tier: 'S', core: true, yours: true }]);
  assert.equal(tavern.minions[3].owned, true, 'a second copy is still a key card, and says you have one');
  assert.equal(store.tavernRow([], [], null, [], 100), null);
});

test('before you have a comp, Bob\'s row keys on your hero\'s strong comps, and leaves out other tribes', () => {
  const store = fixture();
  const row = [{ cardId: 'R1', slot: 0 }, { cardId: 'M1', slot: 1 }];
  const tavern = store.tavernRow(row, [], null, [{ id: 'mech_robots', rating: 'Strong' }], 100);
  assert.deepEqual(tavern.minions.map(m => m.key), ['Robots', null]);
  const mechless = store.tavernRow(row, [], null, [{ id: 'mech_robots', rating: 'Strong' }], 100, new Set([MURLOC]));
  assert.deepEqual(mechless.minions.map(m => m.fits), [0, 1], 'a comp from a tribe not in the lobby is not a build');
});

// Timewarped cards: rated from the card stats against the other Timewarped cards of their own tavern tier.
function timewarpFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tavern-odds-timewarp-'));
  const write = (name, value) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(value));
  const warped = (id, name, tier, type = 'MINION', races = null) => ({ id, name, text: '', type, tier, races, pool: false });
  write('cards', {
    cards: {
      TW1: warped('TW1', 'Timewarped Elise', 3),
      TW2: warped('TW2', 'Timewarped Embalmer', 3, 'MINION', ['UNDEAD']),
      TW3: warped('TW3', 'Timewarped Trainee', 3, 'BATTLEGROUND_SPELL'),
      TW1_G: warped('TW1_G', 'Timewarped Elise', 3),
      POW: warped('POW', 'Power of Teron', 3, 'BATTLEGROUND_SPELL'),
      BIG: warped('BIG', 'Timewarped Murozond', 5),
      POOL: { id: 'POOL', name: 'Timewarped Lookalike', text: '', type: 'MINION', tier: 3, pool: true },
    },
    skinToBase: {},
    goldToBase: { TW1_G: 'TW1' },
  });
  const minions = rows => ({ updated: '2026-12-02', games: 1000, minions: rows.map(([id, played, avg]) => ({ id, played, avg, impact: null })) });
  write('minions-100-last-patch', minions([['TW1', 2000, 3.6], ['TW2', 2000, 4.4], ['TW3', 2000, 4.0], ['TW1_G', 500, 2.0], ['BIG', 400, 3.0], ['POOL', 9000, 1.0]]));
  write('minions-10-last-patch', minions([['TW1', 300, 3.5], ['TW2', 20, 4.6], ['BIG', 60, 3.1]]));
  return new Store(dir);
}

test('Timewarped cards are tiered against their own tavern tier, without golden copies or pool minions', () => {
  const table = timewarpFixture().timewarped({ mmr: 100 });
  assert.deepEqual(table.rows.map(r => r.id), ['TW1', 'TW3', 'TW2', 'BIG']);
  const row = id => table.rows.find(r => r.id === id);
  assert.equal(row('TW1').tier, 'S', '0.4 places better than the tier 3 average');
  assert.equal(row('TW2').tier, 'D');
  assert.equal(row('BIG').delta, 0, 'the only tier 5 card is its own average');
  assert.deepEqual(row('TW2').races, ['UNDEAD'], 'tribes for the tribe buttons');
  assert.deepEqual(row('TW3').races, [], 'a spell has none');
});

test('a thin bracket leans on the wider one, and its own small sample is not tiered', () => {
  const table = timewarpFixture().timewarped({ mmr: 10 });
  const row = id => table.rows.find(r => r.id === id);
  assert.equal(row('TW2').tier, null, '20 plays is too few to rank');
  assert.ok(row('TW2').est < 4.6 && row('TW2').est > row('TW1').est, 'its estimate leans on the wider bracket, which still rates it below Elise');
  assert.equal(row('TW3').games, 0, 'not played at this bracket at all');
  assert.ok(row('TW3').est != null, 'and still estimated from the wider one');
});

test('the Timewarped stock is ranked best first, with unplayed cards such as Hero Powers last', () => {
  const ranked = timewarpFixture().rankTimewarped([{ cardId: 'POW', name: 'Power of Teron' }, { cardId: 'TW2' }, { cardId: 'TW1' }], { mmr: 100 });
  assert.deepEqual(ranked.map(r => [r.id, r.verdict]), [['TW1', 'best'], ['TW2', 'weaker'], ['POW', 'unknown']]);
  assert.equal(ranked[2].tier, null);
  assert.equal(ranked[2].name, 'Power of Teron');
});

test('a retired comp, or one whose key minions have mostly left the pool, is never offered', () => {
  const store = fixture();
  const guides = JSON.parse(fs.readFileSync(path.join(store.dir, 'guides-comps.json'), 'utf8'));
  fs.writeFileSync(path.join(store.dir, 'guides-comps.json'), JSON.stringify({ ...guides, mech_robots: { ...guides.mech_robots, retired: true } }));
  store.reset();
  assert.deepEqual(store.comps({ mmr: 100 }).rows.map(r => r.id), ['murloc_fish']);
  assert.deepEqual(store.compsForHero('H1', 100, null).map(c => c.name), ['Fish Tank']);
  assert.equal(store.identifyComp(board('R1', 'R2'), 100), null, 'a board of its old key cards is no longer named after it');

  // Fish Tank's guide calls RETIRED, M1 and M2 key cards; with M2 gone too, two of three have left the pool.
  const cards = JSON.parse(fs.readFileSync(path.join(store.dir, 'cards.json'), 'utf8'));
  cards.cards.M2.pool = false;
  fs.writeFileSync(path.join(store.dir, 'cards.json'), JSON.stringify(cards));
  store.reset();
  assert.deepEqual(store.comps({ mmr: 100 }).rows, []);
});

test('a minion that has left the game drops out of comp cards, example boards and guide tips', () => {
  const store = fixture();
  // RETIRED was in the pool last season; TOKEN never was.
  fs.writeFileSync(path.join(store.dir, 'pool-history.json'), JSON.stringify({ ids: ['M1', 'M2', 'M3', 'RETIRED'] }));
  const comps = JSON.parse(fs.readFileSync(path.join(store.dir, 'comps-last-patch.json'), 'utf8'));
  comps.comps[0].core = [{ id: 'M1', share: 0.9 }, { id: 'RETIRED', share: 0.6 }, { id: 'TOKEN', share: 0.5 }];
  comps.comps[0].examples.push({ hero: 'H1', mmr: 9500, turn: 13, board: [{ id: 'RETIRED', atk: 9, health: 9 }] });
  fs.writeFileSync(path.join(store.dir, 'comps-last-patch.json'), JSON.stringify(comps));
  const guides = JSON.parse(fs.readFileSync(path.join(store.dir, 'guides-comps.json'), 'utf8'));
  guides.murloc_fish.tips = [
    { text: 'Play Retired Murloc early.', when: null, date: '2026-10-01' },
    { text: 'Hold Murloc One for the triple.', when: 'Murloc One + Murloc Two', date: '2026-12-02' },
  ];
  fs.writeFileSync(path.join(store.dir, 'guides-comps.json'), JSON.stringify(guides));
  store.reset();

  assert.equal(store.leftGame('RETIRED'), true);
  assert.equal(store.leftGame('TOKEN'), false, 'a token was never in the pool');
  assert.equal(store.leftGame('M1'), false);
  const fish = store.comps({ mmr: 100 }).rows.find(r => r.id === 'murloc_fish');
  assert.deepEqual(fish.core.map(m => m.id), ['M1', 'TOKEN']);
  assert.deepEqual(fish.tips.map(t => t.date), ['2026-12-02'], 'the tip naming a retired minion is gone');
  const guide = store.compGuides(100).find(g => g.id === 'murloc_fish');
  assert.equal(guide.examples.length, 1, 'the board holding a retired minion is no longer an example');
  assert.equal(guide.howTo, 'Hold Murloc One for the triple.');
});

test('the Timewarp ranking keeps to the season pool when it is known', () => {
  const store = fixture();
  const cards = JSON.parse(fs.readFileSync(path.join(store.dir, 'cards.json'), 'utf8'));
  Object.assign(cards.cards, {
    W1: { id: 'W1', name: 'Timewarped One', text: '', type: 'MINION', tier: 3, pool: false },
    W2: { id: 'W2', name: 'Timewarped Two', text: '', type: 'MINION', tier: 3, pool: false },
  });
  fs.writeFileSync(path.join(store.dir, 'cards.json'), JSON.stringify(cards));
  fs.writeFileSync(path.join(store.dir, 'minions-100-last-patch.json'), JSON.stringify({ updated: null, games: 1, minions: [
    { id: 'W1', played: 300, avg: 3.5, impact: -0.2 },
    { id: 'W2', played: 300, avg: 4.2, impact: 0.1 },
  ] }));
  store.reset();
  assert.deepEqual(store.timewarped({ mmr: 100 }).rows.map(r => r.id).sort(), ['W1', 'W2'], 'by name while the pool is unknown');
  fs.writeFileSync(path.join(store.dir, 'timewarp-pool.json'), JSON.stringify({ ids: ['W2'] }));
  store.reset();
  assert.deepEqual(store.timewarped({ mmr: 100 }).rows.map(r => r.id), ['W2']);
});

test('minions get a word for how their players finished, held back to Average when the difference could be noise', () => {
  // impact is a place difference: below zero means players who played the card finished higher.
  assert.equal(playRating(-0.29, 2430), 'strong');
  assert.equal(playRating(-0.1, 3000), 'good');
  assert.equal(playRating(-0.02, 2921), 'average');
  assert.equal(playRating(0.17, 1035), 'below');
  assert.equal(playRating(0.59, 477), 'weak');
  // A big difference over few plays is not yet clear: 2 × 2.3 / √150 is about 0.38 places.
  assert.equal(playRating(-0.3, 150), 'average');
  assert.equal(playRating(0.5, 99), 'few');
  assert.equal(playRating(null, 5000), 'few');
});

test('tables read the longest Firestone period holding only this season, or the last three days until one does', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tavern-odds-season-'));
  const write = (name, value) => fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(value));
  const built = (period, heroes, cards) => {
    write(`heroes-solo-100-${period}`, { updated: heroes, heroes: [] });
    write(`minions-100-${period}`, { updated: cards, minions: [] });
    write(`comps-${period}`, { updated: cards, comps: [] });
  };
  write('patches', { statsSince: '2026-11-17T19:00:00+00:00' });
  built('past-seven', '2026-12-03T15:10:00Z', '2026-12-03T12:10:00Z');
  built('past-three', '2026-12-03T15:10:00Z', '2026-12-03T12:10:00Z');
  const store = new Store(dir);
  assert.deepEqual(store.seasonPeriod(), { period: 'last-patch', pure: true, since: '2026-11-17T19:00:00+00:00', seasonStart: null }, 'no season start known');

  store.seasonStartOf = () => '2026-12-01T22:21:00Z';
  const early = store.seasonPeriod();
  assert.equal(early.period, 'past-three');
  assert.equal(early.pure, false, 'the card stats built on 3 Dec still start on 30 Nov');
  assert.equal(early.since, '2026-11-30T12:10:00.000Z');
  assert.equal(early.pureFrom, '2026-12-04T22:21:00.000Z');
  assert.equal(early.boardsPureFrom, '2026-12-08T22:21:00.000Z', 'board stats by turn are always the last seven days');

  store.reset();
  built('past-three', '2026-12-05T15:10:00Z', '2026-12-05T12:10:00Z');
  assert.deepEqual(store.seasonPeriod(), { period: 'past-three', pure: true, since: '2026-12-02T12:10:00.000Z', seasonStart: '2026-12-01T22:21:00Z', boardsPureFrom: '2026-12-08T22:21:00.000Z' });

  store.reset();
  write('patches', { statsSince: '2026-12-01T18:00:00+00:00' });
  assert.equal(store.seasonPeriod().period, 'last-patch', 'once Firestone counts from the season\'s own patch');
  assert.equal(store.period, 'last-patch');
});
