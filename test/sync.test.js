import test from 'node:test';
import assert from 'node:assert/strict';
import { exampleBoards, slimMinions } from '../src/sync.js';
import { slimArenaClasses, slimCompGuides } from '../src/sync.js';

const base = id => id.replace(/_G$/, '');
const minion = (cardID, atk = 2, health = 3) => ({ cardID, tags: { ATK: atk, HEALTH: health, PREMIUM: cardID.endsWith('_G') ? 1 : 0 } });
const board = (mmr, ids, turn = 12) => ({ mmr, finalComp: { turn, board: ids.map(id => minion(id)) } });
const SIX = ['A', 'B', 'C', 'D', 'E', 'F'];

const comp = finalBoards => ({ heroStats: [{ heroCardId: 'H1', finalBoards }] });
const counts = entries => new Map(entries);

test('prefers boards from high-rated players that are typical of the comp', () => {
  const lowRated = Array.from({ length: 200 }, () => board(4000, SIX));
  const oddball = board(12000, ['X', 'Y', 'Z', 'Q', 'R', 'S']);
  const typical = board(11000, SIX);
  const seen = counts(SIX.map(id => [id, 100]));
  const picked = exampleBoards(comp([...lowRated, oddball, typical]), seen, 100, base);
  assert.equal(picked[0].mmr, 11000, 'the typical strong board beats the highest-rated oddity');
});

test('never shows the same lineup twice', () => {
  const seen = counts(SIX.map(id => [id, 50]));
  const picked = exampleBoards(comp([board(9000, SIX), board(8999, [...SIX].reverse()), board(8000, ['A', 'B', 'C', 'D', 'E', 'G'])]), seen, 50, base);
  assert.equal(picked.length, 2);
});

test('skips boards too small to be an example and marks golden minions', () => {
  const seen = counts([['A', 10]]);
  assert.deepEqual(exampleBoards(comp([board(9000, ['A', 'B'])]), seen, 10, base), []);
  const [example] = exampleBoards(comp([board(9000, ['A_G', 'B', 'C', 'D', 'E', 'F'])]), seen, 10, base);
  assert.deepEqual(example.board[0], { id: 'A', atk: 2, health: 3, golden: true });
  assert.equal(example.board[1].golden, false);
  assert.equal(example.hero, 'H1');
  assert.equal(example.turn, 12);
});

test('a minion is measured against the other cards played on its turn, so a late card gets no credit for surviving', () => {
  const played = (cardId, turn, n, avg, other = {}) => ({ cardId, totalPlayed: n, averagePlacement: avg, turnStats: [{ turn, totalPlayed: n, averagePlacement: avg, ...other }] });
  const { minions } = slimMinions({
    lastUpdateDate: '2026-11-13',
    dataPoints: 100,
    cardStats: [
      // Turn 3: everyone is still in, and plays average 4.5. Turn 12: only the top half is left, averaging 2.5.
      played('EARLY', 3, 100, 4.5, { totalOther: 2, averagePlacementOther: 8 }),
      played('FILLER_3', 3, 300, 4.5),
      played('LATE', 12, 100, 2.5, { totalOther: 2, averagePlacementOther: 1 }),
      played('FILLER_12', 12, 300, 2.5),
      played('GOOD', 12, 100, 2.0),
      played('BAD', 12, 100, 3.0),
      { cardId: 'UNPLAYED', totalPlayed: 0, averagePlacement: null, turnStats: [] },
    ],
  });
  const impact = id => minions.find(m => m.id === id).impact;
  assert.equal(impact('EARLY'), 0, 'the source\'s own per-turn "other" figure, from 2 plays, is not used');
  assert.equal(impact('LATE'), 0, 'a late card is not credited for the players who were already out');
  assert.ok(Math.abs(impact('GOOD') + 0.6) < 1e-9, `beating the rest of its turn counts, got ${impact('GOOD')}`);
  assert.equal(minions.find(m => m.id === 'LATE').avg, 2.5, 'the plain average is kept as reported');
  assert.equal(minions.some(m => m.id === 'UNPLAYED'), false);
});

test('an Arena class keeps its own row, not the few games it played with another class\'s hero power', () => {
  const raw = {
    lastUpdated: 'x',
    stats: [
      { playerClass: 'mage', playerHeroPower: 'HERO_08bp', totalGames: 1000, totalsWins: 550, matchups: [{ opponentClass: 'rogue', totalGames: 100, totalsWins: 60 }] },
      { playerClass: 'mage', playerHeroPower: 'HERO_07bp', totalGames: 1, totalsWins: 1, matchups: [] },
    ],
  };
  const { classes } = slimArenaClasses(raw);
  assert.deepEqual(classes.mage, { games: 1000, wins: 550, vs: { rogue: [100, 60] } });
});

test('a comp whose guide row lost its name to "#N/A" is marked retired', () => {
  const tip = { language: 'enUS', summary: 'Trigger the Lobster often', whenToCommit: 'Lobster + Gryphon', date: '2026-12-02T10:00:00Z', author: 'writer' };
  const out = slimCompGuides([
    { compId: 'beast_lobster', name: '#N/A', difficulty: '#N/A', powerLevel: '#N/A', cards: [], tips: [tip] },
    { compId: 'murloc_spell', name: 'Murloc_Spell', difficulty: 'Easy', powerLevel: 'B', cards: [{ cardId: '#N/A', name: '', status: 'ADDON' }, { cardId: 'M1', name: 'One', status: 'CORE' }], tips: [] },
  ]);
  assert.equal(out.beast_lobster.retired, true);
  assert.deepEqual([out.beast_lobster.name, out.beast_lobster.difficulty, out.beast_lobster.power], [null, null, null], 'the error text is never shown');
  assert.equal(out.murloc_spell.retired, false);
  assert.equal(out.murloc_spell.name, 'Murloc Spell');
  assert.deepEqual(out.murloc_spell.cards, [{ id: 'M1', name: 'One', status: 'CORE' }]);
});

test('the Timewarp pool is read from the card tags, without golden copies', async () => {
  const { timewarpPoolFrom } = await import('../src/timewarppool.js');
  const entity = (id, tagged) => `<Entity CardID="${id}" ID="1" version="2"><Tag enumID="185" name="CARDNAME" type="LocString"><enUS>X</enUS></Tag>${tagged ? '<Tag enumID="4408" name="1" type="Int" value="1"/>' : ''}<Tag enumID="44080" name="Z" type="Int" value="1"/></Entity>`;
  const xml = `<CardDefs>${entity('BG37_Giant_520', true)}${entity('BG37_Giant_520_G', true)}${entity('BG34_Giant_001', false)}${entity('BG34_Treasure_610', true)}</CardDefs>`;
  assert.deepEqual(timewarpPoolFrom(xml), ['BG37_Giant_520', 'BG34_Treasure_610']);
});

test('a countdown card keeps only the text printed on it', async () => {
  const { cleanText } = await import('../src/sync.js');
  assert.equal(cleanText('After you cast a spell on this, get a Growing Ooze. <i>(2 times per turn.)</i>2After you cast a spell on this, get a Growing Ooze. <i>(2 left!)</i>'),
    'After you cast a spell on this, get a Growing Ooze. (2 times per turn.)');
  assert.equal(cleanText('<b>Battlecry:</b> Gain 2 Gold. Then gain 3 more.'), 'Battlecry: Gain 2 Gold. Then gain 3 more.', 'ordinary text is untouched');
});
