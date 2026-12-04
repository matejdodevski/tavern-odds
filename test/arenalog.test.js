import test from 'node:test';
import assert from 'node:assert/strict';
import { ArenaLogParser } from '../src/arenalog.js';

const arena = text => `D 11:27:13.1732560 ${text}`;
const feedAll = (parser, lines) => lines.forEach(line => parser.feedArena(line));

test('follows a new draft from buying it to the cards picked', () => {
  const p = new ArenaLogParser();
  feedAll(p, [
    arena('DraftManager.OnBegin - Got new draft deck with ID: 507495951'),
    arena('SetDraftMode - DRAFTING'),
    arena('DraftManager.OnChosen(): hero=HERO_08 premium=STANDARD'),
    arena('Client chooses: Nightmare Lord Xavius (EDR_856)'),
    arena('Client chooses: Fireball (CS2_029)'),
  ]);
  assert.deepEqual(p.snapshot(), { scene: null, mode: 'DRAFTING', deckId: '507495951', hero: 'HERO_08', deck: ['EDR_856', 'CS2_029'], listed: [], chooses: ['EDR_856', 'CS2_029'], heroClicks: [], redraft: null, deckCode: null, gameDeckCode: null });
});

test('reopening a draft in progress lists the deck again, replacing what was known', () => {
  const p = new ArenaLogParser();
  feedAll(p, [
    arena('DraftManager.OnChosen(): hero=HERO_08 premium=STANDARD'),
    arena('Client chooses: Fireball (CS2_029)'),
    arena('DraftManager.OnChoicesAndContents - Draft Deck ID: 472720132, Hero Card = HERO_02'),
    arena('DraftManager.OnChoicesAndContents - Draft deck contains card FP1_012'),
    arena('DraftManager.OnChoicesAndContents - Draft deck contains card CS2_029'),
    arena('SetDraftMode - DRAFTING'),
  ]);
  const s = p.snapshot();
  assert.equal(s.hero, 'HERO_02');
  assert.equal(s.deckId, '472720132');
  assert.deepEqual(s.deck, ['FP1_012', 'CS2_029']);
});

test('a draft still choosing its class has no hero yet', () => {
  const p = new ArenaLogParser();
  feedAll(p, [arena('DraftManager.OnChoicesAndContents - Draft Deck ID: 507495951, Hero Card ='), arena('SetDraftMode - DRAFTING')]);
  assert.equal(p.snapshot().hero, null);
});

test('names with brackets in them still yield the card id', () => {
  const p = new ArenaLogParser();
  p.feedArena(arena('Client chooses: Bob (the Bartender) (BG_Bob)'));
  assert.deepEqual(p.snapshot().deck, ['BG_Bob']);
});

test('the screen changes the moment Hearthstone starts leaving it', () => {
  const p = new ArenaLogParser();
  p.feedLoading('D 14:58:58.6888461 LoadingScreen.OnSceneLoaded() - prevMode=HUB currMode=DRAFT');
  assert.equal(p.snapshot().scene, 'DRAFT');
  const before = p.version;
  p.feedLoading('D 14:58:58.6888461 LoadingScreen.OnSceneLoaded() - END - INVALID != Phase.WAITING_FOR_SCENE_LOAD');
  assert.equal(p.version, before);
  p.feedLoading('D 14:55:32.4079151 LoadingScreen.OnScenePreUnload() - prevMode=DRAFT nextMode=HUB m_phase=INVALID');
  assert.equal(p.snapshot().scene, 'HUB');
});

test('clicking heroes on the hero choice adds nothing to the deck, but says which heroes are on offer', () => {
  const p = new ArenaLogParser();
  feedAll(p, [
    arena('DraftManager.OnBegin - Got new draft deck with ID: 2780651165'),
    arena('SetDraftMode - DRAFTING'),
    arena('Client chooses: Yogg-Ramen (HERO_08de)'),
    arena('Client chooses: Morgl the Oracle (HERO_02a)'),
    arena('Client chooses: Yogg-Ramen (HERO_08de)'),
  ]);
  assert.deepEqual(p.snapshot().deck, []);
  assert.deepEqual(p.snapshot().heroClicks, ['HERO_08de', 'HERO_02a']);
  p.feedArena(arena('DraftManager.OnChosen(): hero=HERO_02a premium=STANDARD'));
  assert.deepEqual(p.snapshot().heroClicks, []);
  assert.equal(p.snapshot().hero, 'HERO_02a');
});

test('the hero is settled by the confirm line with or without a premium part', () => {
  const p = new ArenaLogParser();
  feedAll(p, [
    arena('DraftManager.OnBegin - Got new draft deck with ID: 2780651165'),
    arena('Client chooses: Morgl the Oracle (HERO_02a)'),
    arena('DraftManager.OnChosen(): hero=HERO_02a'),
    arena('Client chooses: Neptulon, Lord of Tides (BE_209)'),
  ]);
  assert.equal(p.snapshot().hero, 'HERO_02a');
  assert.deepEqual(p.snapshot().deck, ['BE_209']);
});

const listing = (id, hero, cards) => [
  arena(`DraftManager.OnChoicesAndContents - Draft Deck ID: ${id}, Hero Card = ${hero}`),
  ...cards.map(card => arena(`DraftManager.OnChoicesAndContents - Draft deck contains card ${card}`)),
];

test('an Underground redraft: the deck listed again, the new cards, then the edit, which the log leaves out', () => {
  // The order of 14 November 2026, after a loss with deck 2780671304.
  const p = new ArenaLogParser();
  const deck = ['VAC_426', 'BE_204', 'CORE_SW_066'];
  feedAll(p, [
    ...listing('2780671304', 'HERO_11', deck),
    arena('SetDraftMode - REDRAFTING'),
    arena('DraftManager.OnRedraftBegin - Got new redraft deck with ID: 2780671305'),
    ...listing('2780671304', 'HERO_11', deck),
    arena('Client chooses: Sunspot Dragon (WW_434)'),
    arena('Client chooses: Runes of Darkness (YOG_511)'),
  ]);
  let s = p.snapshot();
  assert.deepEqual(s.redraft, { id: '2780671305', added: ['WW_434', 'YOG_511'], done: false });
  assert.deepEqual(s.listed, deck);
  assert.deepEqual(s.chooses, [], 'redraft picks are not draft picks');
  feedAll(p, [arena('Client chooses: Sunspot Dragon (WW_434)'), arena('SetDraftMode - ACTIVE_DRAFT_DECK')]);
  s = p.snapshot();
  assert.deepEqual(s.redraft, { id: '2780671305', added: ['WW_434', 'YOG_511', 'WW_434'], done: true });
  // Coming back to the Arena screen lists the edited deck: the redraft is over.
  feedAll(p, listing('2780671304', 'HERO_11', [...deck, 'WW_434']));
  assert.equal(p.snapshot().redraft, null);
});

test('Decks.log gives the full deck of each Arena game, which Arena.log lists one card per name', () => {
  const p = new ArenaLogParser();
  const decks = [
    'I 16:49:54.3987902 ### Brawl Deck',
    'I 16:49:54.3987902 # Deck ID: 2780038216',
    'I 16:49:54.3987902 AAEBAZWrBASKqgeSqgeTqgfziQgN4fgF054G3v8GtpcHm7AH4rEHkr8Hlb8H2tcH+PwHqf0HvoEI+4kIAAA=',
    'I 17:59:49.3428226 Starting Arena Game With Deck:',
    'I 17:59:49.3428226 ### ',
    'I 17:59:49.3428226 # Deck ID: 2780671304',
    'I 17:59:49.3428226 AAEBAfHhBBaUpAXzyAWv+QW5/gWugwb1jAbxnAaHngbOngaSoAb/ugbIyQaQywbY5QbhsQfF8AfI8QeK+gf7+weF/AekgQicgggElM8G1+kHzuoH1YAIAAA=',
  ];
  for (const line of decks) p.feedDecks(line);
  feedAll(p, listing('2780671304', 'HERO_11', ['VAC_426']));
  assert.equal(p.snapshot().deckCode, 'AAEBAfHhBBaUpAXzyAWv+QW5/gWugwb1jAbxnAaHngbOngaSoAb/ugbIyQaQywbY5QbhsQfF8AfI8QeK+gf7+weF/AekgQicgggElM8G1+kHzuoH1YAIAAA=');
  feedAll(p, listing('2780038216', 'HERO_01', ['CS2_029']));
  assert.equal(p.snapshot().deckCode, null, 'a deck listed outside an Arena game start is not taken');
});
