import test from 'node:test';
import assert from 'node:assert/strict';
import { PowerLogParser, liveState } from '../src/powerlog.js';

const ME = 'Tester#1234';
let clock = 0;
const stamp = () => {
  clock += 1;
  const h = String(10 + Math.floor(clock / 3600)).padStart(2, '0');
  const m = String(Math.floor(clock / 60) % 60).padStart(2, '0');
  const s = String(clock % 60).padStart(2, '0');
  return `${h}:${m}:${s}.1234567`;
};
const power = text => `D ${stamp()} GameState.DebugPrintPower() - ${text}`;
const info = text => `D ${stamp()} GameState.DebugPrintGame() - ${text}`;
const choiceLine = text => `D ${stamp()} GameState.DebugPrintEntityChoices() - ${text}`;
const chosenLine = text => `D ${stamp()} GameState.DebugPrintEntitiesChosen() - ${text}`;

const start = (type = 'GT_BATTLEGROUNDS') => [
  power('CREATE_GAME'),
  info(`GameType=${type}`),
  info(`PlayerID=7, PlayerName=${ME}`),
  info('PlayerID=15, PlayerName=Innkeeper'),
];
const heroOffer = (id, heroes, player = ME) => [
  choiceLine(`id=${id} Player=${player} TaskList=7 ChoiceType=MULLIGAN CountMin=1 CountMax=1`),
  choiceLine('  Source=GameEntity'),
  ...heroes.map(([name, entity, card], i) => choiceLine(`  Entities[${i}]=[entityName=${name} id=${entity} zone=HAND zonePos=${i + 1} cardId=${card} player=7]`)),
];
const chosen = (id, name, entity, card, player = ME) => [
  chosenLine(`id=${id} Player=${player} EntitiesCount=1`),
  chosenLine(`  Entities[0]=[entityName=${name} id=${entity} zone=HAND zonePos=1 cardId=${card} player=7]`),
];
const trinketOffer = (id, source, options) => [
  choiceLine(`id=${id} Player=${ME} TaskList=1326 ChoiceType=GENERAL CountMin=1 CountMax=1`),
  choiceLine(`  Source=[entityName=Trinket id=392 zone=PLAY zonePos=0 cardId=${source} player=7]`),
  ...options.map(([name, entity, card], i) => choiceLine(`  Entities[${i}]=[entityName=${name} id=${entity} zone=SETASIDE zonePos=0 cardId=${card} player=7]`)),
];
const place = (entity, card, player, value) => power(`TAG_CHANGE Entity=[entityName=Hero id=${entity} zone=PLAY zonePos=0 cardId=${card} player=${player}] tag=PLAYER_LEADERBOARD_PLACE value=${value} `);
const complete = () => power('TAG_CHANGE Entity=GameEntity tag=STATE value=COMPLETE ');
const turn = n => power(`    TAG_CHANGE Entity=GameEntity tag=TURN value=${n} `);
const screenTurn = n => `D ${stamp()} PowerTaskList.DebugPrintPower() -     TAG_CHANGE Entity=GameEntity tag=TURN value=${n} `;
const sendChoice = (id, name, entity, card) => [
  `D ${stamp()} GameState.SendChoices() - id=${id} ChoiceType=GENERAL`,
  `D ${stamp()} GameState.SendChoices() -   m_chosenEntities[0]=[entityName=${name} id=${entity} zone=SETASIDE zonePos=0 cardId=${card} player=7]`,
];

const run = lines => {
  const parser = new PowerLogParser({ sessionDate: new Date(2026, 10, 8) });
  const ended = [];
  parser.on('gameEnd', record => ended.push(record));
  lines.flat(Infinity).forEach(line => parser.feed(line));
  parser.flush();
  return { parser, ended, state: liveState(parser.game) };
};

const HEROES = [['Aranna', 121, 'TB_BaconShop_HERO_59'], ['E.T.C., Band Manager', 120, 'BG25_HERO_105']];

test('reads the hero offer, including names containing commas', () => {
  const { state } = run([start(), heroOffer(1, HEROES), power('TAG_CHANGE Entity=5 tag=ZONE value=PLAY ')]);
  assert.equal(state.status, 'hero-select');
  assert.deepEqual(state.heroOffer.map(o => o.cardId), ['TB_BaconShop_HERO_59', 'BG25_HERO_105']);
  assert.equal(state.heroOffer[1].name, 'E.T.C., Band Manager');
});

test('heroes are numbered by where they sit on screen, not by log order', () => {
  const shuffled = [
    choiceLine(`id=1 Player=${ME} TaskList=7 ChoiceType=MULLIGAN CountMin=1 CountMax=1`),
    choiceLine('  Source=GameEntity'),
    choiceLine('  Entities[0]=[entityName=Third id=114 zone=HAND zonePos=3 cardId=TB_BaconShop_HERO_03 player=7]'),
    choiceLine('  Entities[1]=[entityName=First id=115 zone=HAND zonePos=1 cardId=TB_BaconShop_HERO_01 player=7]'),
    choiceLine('  Entities[2]=[entityName=Second id=116 zone=HAND zonePos=2 cardId=TB_BaconShop_HERO_02 player=7]'),
  ];
  const { state } = run([start(), shuffled, power('TAG_CHANGE Entity=5 tag=ZONE value=PLAY ')]);
  assert.deepEqual(state.heroOffer.map(o => [o.name, o.slot]), [['First', 0], ['Second', 1], ['Third', 2]]);
});

test('hero order comes from the latest position update, because the offer line is stale, and locks are read', () => {
  const offer = [
    choiceLine(`id=1 Player=${ME} TaskList=7 ChoiceType=MULLIGAN CountMin=1 CountMax=1`),
    choiceLine('  Source=GameEntity'),
    choiceLine('  Entities[0]=[entityName=Voone id=110 zone=HAND zonePos=2 cardId=BG26_HERO_104 player=5]'),
    choiceLine('  Entities[1]=[entityName=Elise id=109 zone=HAND zonePos=1 cardId=TB_BaconShop_HERO_42 player=5]'),
    choiceLine('  Entities[2]=[entityName=Thorim id=112 zone=HAND zonePos=4 cardId=BG27_HERO_801 player=5]'),
    choiceLine('  Entities[3]=[entityName=Malygos id=111 zone=HAND zonePos=3 cardId=TB_BaconShop_HERO_58 player=5]'),
  ];
  const tag = (name, id, card, zone, position, key, value) => power(`TAG_CHANGE Entity=[entityName=${name} id=${id} zone=HAND zonePos=${position} cardId=${card} player=5] tag=${key} value=${value} `);
  const { state, ended } = run([
    start(),
    tag('Voone', 110, 'BG26_HERO_104', 'HAND', 2, 'BACON_LOCKED_MULLIGAN_HERO', 1),
    tag('Malygos', 111, 'TB_BaconShop_HERO_58', 'HAND', 3, 'BACON_LOCKED_MULLIGAN_HERO', 1),
    tag('Voone', 110, 'BG26_HERO_104', 'HAND', 2, 'ZONE_POSITION', 1),
    tag('Elise', 109, 'TB_BaconShop_HERO_42', 'HAND', 1, 'ZONE_POSITION', 2),
    power('TAG_CHANGE Entity=112 tag=ZONE_POSITION value=3 '),
    power('TAG_CHANGE Entity=111 tag=ZONE_POSITION value=4 '),
    offer,
    power('TAG_CHANGE Entity=5 tag=ZONE value=PLAY '),
  ]);
  assert.deepEqual(state.heroOffer.map(o => [o.name, o.slot, o.locked]), [
    ['Voone', 0, true],
    ['Elise', 1, false],
    ['Thorim', 2, false],
    ['Malygos', 3, true],
  ]);
  assert.equal(ended.length, 0);
});

test('locked heroes do not count as options you were offered', () => {
  const { ended } = run([
    start(),
    power('TAG_CHANGE Entity=121 tag=BACON_LOCKED_MULLIGAN_HERO value=1 '),
    heroOffer(1, HEROES),
    chosen(1, 'E.T.C., Band Manager', 120, 'BG25_HERO_105'),
    place(120, 'BG25_HERO_105', 7, 3),
    complete(),
  ]);
  assert.deepEqual(ended[0].offered, ['BG25_HERO_105']);
});

test('trinkets keep their listed order, because the log gives them no position', () => {
  const { state } = run([
    start(),
    heroOffer(1, HEROES),
    chosen(1, 'Aranna', 121, 'TB_BaconShop_HERO_59'),
    trinketOffer(7, 'BG30_Trinket_1st', [['B', 3432, 'BG36_MagicItem_812'], ['A', 3431, 'BG35_MagicItem_818']]),
    power('TAG_CHANGE Entity=5 tag=ZONE value=PLAY '),
  ]);
  assert.deepEqual(state.openTrinket.options.map(o => [o.name, o.slot]), [['B', 0], ['A', 1]]);
});

test('other players revealing their heroes does not change your options', () => {
  const { state } = run([
    start(),
    heroOffer(1, HEROES),
    power('FULL_ENTITY - Creating ID=136 CardID=BG21_HERO_020'),
    power('    tag=BACON_HERO_CAN_BE_DRAFTED value=1'),
  ]);
  assert.equal(state.heroOffer.length, 2);
  assert.ok(!state.heroOffer.some(o => o.cardId === 'BG21_HERO_020'));
});

test('a rerolled option replaces the old card', () => {
  const { state } = run([
    start(),
    heroOffer(1, HEROES),
    power('CHANGE_ENTITY - Updating Entity=[entityName=Aranna id=121 zone=HAND zonePos=1 cardId=TB_BaconShop_HERO_59 player=7] CardID=BG34_HERO_002'),
  ]);
  assert.deepEqual(state.heroOffer.map(o => o.cardId), ['BG34_HERO_002', 'BG25_HERO_105']);
});

test('follows a whole game through to the placement', () => {
  const { ended, state } = run([
    start(),
    heroOffer(1, HEROES),
    chosen(1, 'E.T.C., Band Manager', 120, 'BG25_HERO_105'),
    turn(1), turn(2), turn(11),
    trinketOffer(7, 'BG30_Trinket_1st', [['Gearblade', 3432, 'BG36_MagicItem_812'], ['Orb', 3431, 'BG35_MagicItem_818']]),
    power('TAG_CHANGE Entity=5 tag=ZONE value=PLAY '),
  ]);
  assert.equal(state.status, 'trinket-offer');
  assert.equal(state.openTrinket.kind, 'lesser');
  assert.equal(state.turn, 6, 'shop and combat phases count as one turn');
  assert.equal(ended.length, 0);

  const done = run([
    start(),
    heroOffer(1, HEROES),
    chosen(1, 'E.T.C., Band Manager', 120, 'BG25_HERO_105'),
    trinketOffer(7, 'BG30_Trinket_2nd', [['Gearblade', 3432, 'BG36_MagicItem_812']]),
    chosen(7, 'Gearblade', 3432, 'BG36_MagicItem_812'),
    place(120, 'BG25_HERO_105', 7, 6),
    place(555, 'BG33_HERO_001', 15, 1), // another player's leaderboard change must not count
    place(120, 'BG25_HERO_105', 7, 3),
    complete(),
  ]);
  assert.equal(done.ended.length, 1);
  const record = done.ended[0];
  assert.equal(record.hero, 'BG25_HERO_105');
  assert.equal(record.placement, 3);
  assert.deepEqual(record.trinkets, [{ kind: 'greater', offered: ['BG36_MagicItem_812'], chosen: 'BG36_MagicItem_812' }]);
  assert.ok(!JSON.stringify(record).includes('Tester'), 'records hold no player names');
});

test('offers that are not heroes or trinkets are ignored', () => {
  const { state } = run([
    start(),
    heroOffer(1, HEROES),
    chosen(1, 'Aranna', 121, 'TB_BaconShop_HERO_59'),
    trinketOffer(9, 'BG28_GIL_836', [['Murloc', 900, 'BG20_100'], ['Pirate', 901, 'BG20_101']]),
    power('TAG_CHANGE Entity=5 tag=ZONE value=PLAY '),
  ]);
  assert.equal(state.status, 'playing');
  assert.equal(state.openTrinket, null);
});

test('a Duos partner choosing does not overwrite your offer', () => {
  const { state } = run([
    start('GT_BATTLEGROUNDS_DUO'),
    heroOffer(1, HEROES),
    heroOffer(2, [['Partner Hero', 300, 'BG20_HERO_301']], 'Partner#9999'),
    power('TAG_CHANGE Entity=5 tag=ZONE value=PLAY '),
  ]);
  assert.equal(state.duos, true);
  assert.equal(state.heroOffer.length, 2);
});

test('a reconnect keeps what the first connection saw', () => {
  const { ended } = run([
    start(),
    heroOffer(1, HEROES),
    chosen(1, 'Aranna', 121, 'TB_BaconShop_HERO_59'),
    trinketOffer(7, 'BG30_Trinket_1st', [['Gearblade', 3432, 'BG36_MagicItem_812']]),
    chosen(7, 'Gearblade', 3432, 'BG36_MagicItem_812'),
    start(), // client reconnects: CREATE_GAME again, no hero offer this time
    power('FULL_ENTITY - Creating ID=121 CardID=TB_BaconShop_HERO_59'),
    power(`    TAG_CHANGE Entity=${ME} tag=HERO_ENTITY value=121 `),
    place(121, 'TB_BaconShop_HERO_59', 7, 4),
    complete(),
  ]);
  assert.equal(ended.length, 1);
  assert.equal(ended[0].placement, 4);
  assert.equal(ended[0].offered.length, 2);
  assert.equal(ended[0].trinkets[0].chosen, 'BG36_MagicItem_812');
});

test('reconnecting in a new session still finds your hero, even though the log names it before naming you', () => {
  const { state } = run([
    power('CREATE_GAME'),
    power('    Player EntityID=2 PlayerID=7 GameAccountId=[hi=1 lo=2]'),
    power('        tag=HERO_ENTITY value=121'),
    power('    Player EntityID=3 PlayerID=15 GameAccountId=[hi=0 lo=0]'),
    power('        tag=HERO_ENTITY value=68'),
    info('GameType=GT_BATTLEGROUNDS'),
    info(`PlayerID=7, PlayerName=${ME}`),
    info('PlayerID=15, PlayerName=Innkeeper'),
    power('FULL_ENTITY - Creating ID=68 CardID=TB_BaconShopBob'),
    power('FULL_ENTITY - Creating ID=121 CardID=BG34_HERO_002'),
    turn(25),
  ]);
  assert.equal(state.status, 'playing');
  assert.equal(state.hero, 'BG34_HERO_002');
  assert.equal(state.turn, 13);
});

test('after a reconnect the placement comes from the game, not from before the disconnect', () => {
  const { ended } = run([
    start(),
    heroOffer(1, HEROES),
    chosen(1, 'Aranna', 121, 'TB_BaconShop_HERO_59'),
    place(121, 'TB_BaconShop_HERO_59', 7, 1),
    power('CREATE_GAME'),
    power('    Player EntityID=2 PlayerID=7 GameAccountId=[hi=1 lo=2]'),
    power('        tag=HERO_ENTITY value=121'),
    power('FULL_ENTITY - Creating ID=121 CardID=TB_BaconShop_HERO_59'),
    power('    tag=PLAYER_LEADERBOARD_PLACE value=4'),
    power('FULL_ENTITY - Creating ID=122 CardID=BG34_HERO_002'),
    power('    tag=PLAYER_LEADERBOARD_PLACE value=2'),
    info('GameType=GT_BATTLEGROUNDS'),
    info(`PlayerID=7, PlayerName=${ME}`),
    complete(),
  ]);
  assert.equal(ended[0].placement, 4);
  assert.equal(ended[0].offered.length, 2, 'offers from the first connection are kept');
});

test('reads your board and what Bob offers, and ignores the copies used in combat', () => {
  const minion = (id, card, controller, atk = 2, health = 3) => [
    power(`FULL_ENTITY - Creating ID=${id} CardID=${card}`),
    power(`    tag=CONTROLLER value=${controller}`),
    power('    tag=CARDTYPE value=MINION'),
    power(`    tag=ATK value=${atk}`),
    power(`    tag=HEALTH value=${health}`),
    power('    tag=ZONE value=PLAY'),
  ];
  const lines = [
    start(),
    heroOffer(1, HEROES),
    chosen(1, 'Aranna', 121, 'TB_BaconShop_HERO_59'),
    turn(1),
    minion(500, 'SHOP_A', 15), // Bob's shop
    minion(501, 'MINE_A', 7),
    power('TAG_CHANGE Entity=501 tag=ATK value=10 '),
  ];
  const shop = run(lines).state;
  assert.deepEqual(shop.shopSeen, ['SHOP_A']);
  assert.deepEqual(shop.board, [{ cardId: 'MINE_A', atk: 10, health: 3 }]);
  assert.equal(shop.inCombat, false);
  assert.deepEqual(shop.shop, ['SHOP_A'], 'what Bob is selling right now');

  const sold = run([...lines, power('TAG_CHANGE Entity=500 tag=ZONE value=SETASIDE ')]).state;
  assert.deepEqual(sold.shop, [], 'a minion that left the shop is no longer for sale');
  assert.deepEqual(sold.shopSeen, ['SHOP_A'], 'but it still proves its tribe is in the lobby');

  const combat = run([
    ...lines,
    turn(2),
    minion(600, 'OPPONENT', 15), // your opponent's board sits on the same side as Bob's during combat
    minion(601, 'MY_COMBAT_COPY', 7),
  ]).state;
  assert.equal(combat.inCombat, true);
  assert.deepEqual(combat.shop, [], 'nothing is for sale during combat');
  assert.deepEqual(combat.shopSeen, ['SHOP_A'], 'an opponent says nothing about what Bob sells');
  assert.deepEqual(combat.board, [{ cardId: 'MINE_A', atk: 10, health: 3 }], 'the board you built, not the combat copies');
});

const TRINKET = ['Gearblade', 3432, 'BG36_MagicItem_812'];
const offerTrinket = () => trinketOffer(7, 'BG30_Trinket_1st', [TRINKET]);
const inGame = () => [start(), heroOffer(1, HEROES), chosen(1, 'Aranna', 121, 'TB_BaconShop_HERO_59')];

test('a trinket offer waits until the fight before it has finished on screen', () => {
  const lines = [inGame(), turn(10), screenTurn(10), turn(11), offerTrinket()];
  assert.equal(run(lines).state.status, 'playing', 'the log has moved on, but you are still watching the fight');
  assert.equal(run([...lines, screenTurn(11)]).state.status, 'trinket-offer');
});

test('a trinket offer still shows if the log has no on-screen lines at all', () => {
  assert.equal(run([inGame(), turn(11), offerTrinket()]).state.status, 'trinket-offer');
});

test('an offer closes the moment you click, before the server confirms it', () => {
  const lines = [inGame(), turn(11), offerTrinket()];
  assert.equal(run(lines).state.status, 'trinket-offer');
  assert.equal(run([...lines, sendChoice(7, ...TRINKET)]).state.status, 'playing');
  const heroes = [start(), heroOffer(1, HEROES)];
  assert.equal(run(heroes).state.status, 'hero-select');
  assert.notEqual(run([...heroes, sendChoice(1, 'Aranna', 121, 'TB_BaconShop_HERO_59')]).state.status, 'hero-select');
});

test('an offer never outlives the shop phase it belongs to', () => {
  assert.equal(run([inGame(), turn(11), offerTrinket(), turn(12)]).state.status, 'playing');
});

test('being reconnected in the middle of an offer does not leave it stuck open', () => {
  const beforeDrop = [inGame(), turn(11), offerTrinket(), sendChoice(7, ...TRINKET)];
  const reconnect = [
    start(),
    power('FULL_ENTITY - Creating ID=121 CardID=TB_BaconShop_HERO_59'),
    power(`    TAG_CHANGE Entity=${ME} tag=HERO_ENTITY value=121 `),
  ];
  assert.equal(run([...beforeDrop, ...reconnect]).state.status, 'playing', 'the offer from before the disconnect is not shown again');
  const asked = [...beforeDrop, ...reconnect, offerTrinket()];
  assert.equal(run(asked).state.status, 'trinket-offer', 'the game asks again, so it shows again');
  const { state, ended } = run([...asked, sendChoice(7, ...TRINKET), chosen(7, ...TRINKET), turn(12), complete()]);
  assert.equal(state.status, 'finished');
  assert.equal(ended[0].trinkets.length, 1, 'one offer, not one per connection');
  assert.equal(ended[0].trinkets[0].chosen, 'BG36_MagicItem_812');
});

test('nothing is for sale while the fight before the shop is still playing on screen', () => {
  const stock = [
    power('FULL_ENTITY - Creating ID=500 CardID=SHOP_A'),
    power('    tag=CONTROLLER value=15'),
    power('    tag=CARDTYPE value=MINION'),
    power('    tag=ZONE value=PLAY'),
  ];
  const lines = [inGame(), turn(10), screenTurn(10), turn(11), stock];
  assert.deepEqual(run(lines).state.shop, []);
  assert.deepEqual(run([...lines, screenTurn(11)]).state.shop, ['SHOP_A']);
});

const OPPONENT = 'BG36_HERO_105';
const heroPiece = (id, card, playerId, controller) => [
  power(`FULL_ENTITY - Creating ID=${id} CardID=${card}`),
  power(`    tag=CONTROLLER value=${controller}`),
  power('    tag=CARDTYPE value=HERO'),
  power('    tag=HEALTH value=30'),
  power(`    tag=PLAYER_ID value=${playerId}`),
  power('    tag=ZONE value=PLAY'),
];
const heroTag = (id, card, player, tag, value) => power(`TAG_CHANGE Entity=[entityName=Hero id=${id} zone=PLAY zonePos=0 cardId=${card} player=${player}] tag=${tag} value=${value} `);
const copy = (id, card, controller, atk, health) => [
  power(`FULL_ENTITY - Creating ID=${id} CardID=${card}`),
  power(`    tag=CONTROLLER value=${controller}`),
  power('    tag=CARDTYPE value=MINION'),
  power(`    tag=ATK value=${atk}`),
  power(`    tag=HEALTH value=${health}`),
  power('    tag=ZONE value=PLAY'),
];
const firstSwing = () => power('BLOCK_START BlockType=ATTACK Entity=[entityName=A id=700 zone=PLAY zonePos=1 cardId=X player=15] EffectCardId=System.Collections.Generic.List`1[System.String] EffectIndex=0 Target=0 SubOption=-1');
const goldTag = (tag, value) => power(`TAG_CHANGE Entity=${ME} tag=${tag} value=${value} `);
const nextIs = player => heroTag(121, 'TB_BaconShop_HERO_59', 7, 'NEXT_OPPONENT_PLAYER_ID', player);
const lobbyOfTwo = () => [
  inGame(),
  heroPiece(121, 'TB_BaconShop_HERO_59', 7, 7),
  heroPiece(200, OPPONENT, 3, 15),
  turn(1),
];

test('reads the coming fight: who it is, what you can spend and what a loss can cost', () => {
  const { state } = run([
    lobbyOfTwo(),
    nextIs(3),
    heroTag(200, OPPONENT, 15, 'DAMAGE', 9),
    heroTag(200, OPPONENT, 15, 'ARMOR', 10),
    heroTag(200, OPPONENT, 15, 'PLAYER_TECH_LEVEL', 3),
    place(200, OPPONENT, 15, 8),
    heroTag(121, 'TB_BaconShop_HERO_59', 7, 'DAMAGE', 4),
    goldTag('RESOURCES', 7),
    goldTag('RESOURCES_USED', 3),
    power('FULL_ENTITY - Creating ID=395 CardID=TB_BaconShopTechUp02_Button'),
    power('    tag=CONTROLLER value=7'),
    power('    tag=CARDTYPE value=BATTLEGROUND_HERO_BUDDY'),
    power('    tag=ZONE value=PLAY'),
    power('TAG_CHANGE Entity=[entityName=Tavern Tier 2 id=395 zone=PLAY zonePos=0 cardId=TB_BaconShopTechUp02_Button player=7] tag=COST value=5 '),
    power('TAG_CHANGE Entity=GameEntity tag=BACON_COMBAT_DAMAGE_CAP value=10 '),
  ]);
  assert.deepEqual(state.nextFight, {
    opponent: OPPONENT,
    opponentHealth: 31,
    opponentTier: 3,
    opponentPlace: 8,
    health: 26,
    gold: 4,
    levelCost: 5,
    damageCap: 10,
    lastMet: null,
  });
});

test('another player\'s gold is not yours', () => {
  const { state } = run([lobbyOfTwo(), nextIs(3), goldTag('RESOURCES', 7), power('TAG_CHANGE Entity=Stranger#99 tag=RESOURCES_USED value=7 ')]);
  assert.equal(state.nextFight.gold, 7);
});

test('nothing is said about the next fight until one has been named', () => {
  assert.equal(run([lobbyOfTwo()]).state.nextFight, null);
});

test('the next fight waits until the one before it has finished on screen', () => {
  const lines = [lobbyOfTwo(), turn(2), nextIs(3)];
  assert.equal(run(lines).state.nextFight, null, 'in combat');
  const shopInLog = [...lines, screenTurn(2), turn(3)];
  assert.equal(run(shopInLog).state.nextFight, null, 'the log has moved on, but you are still watching the fight');
  assert.equal(run([...shopInLog, screenTurn(3)]).state.nextFight.opponent, OPPONENT);
});

test('a hero\'s copy made for a fight does not stand in for the one on the leaderboard', () => {
  const { state } = run([
    lobbyOfTwo(),
    nextIs(3),
    heroTag(200, OPPONENT, 15, 'DAMAGE', 5),
    heroPiece(900, OPPONENT, 3, 15),
  ]);
  assert.equal(state.nextFight.opponentHealth, 25);
});

test('remembers an opponent\'s board as it stood at the first swing', () => {
  const { state } = run([
    lobbyOfTwo(),
    nextIs(3),
    turn(2),
    nextIs(1), // the following pairing is announced during this fight
    heroPiece(201, 'BG22_HERO_201', 1, 15),
    copy(700, 'THEIRS_A', 15, 4, 5),
    copy(701, 'THEIRS_B', 15, 2, 2),
    copy(702, 'MINE_COPY', 7, 9, 9),
    firstSwing(),
    power('TAG_CHANGE Entity=701 tag=ZONE value=GRAVEYARD '),
    copy(703, 'SUMMONED_LATER', 15, 1, 1),
    firstSwing(),
    turn(3),
    nextIs(3),
  ]);
  assert.deepEqual(state.nextFight.lastMet, {
    turn: 1,
    board: [{ cardId: 'THEIRS_A', atk: 4, health: 5 }, { cardId: 'THEIRS_B', atk: 2, health: 2 }],
  });
});

test('the damage cap is gone once the game turns it off', () => {
  const { state } = run([
    lobbyOfTwo(),
    nextIs(3),
    power('TAG_CHANGE Entity=GameEntity tag=BACON_COMBAT_DAMAGE_CAP value=15 '),
    power('TAG_CHANGE Entity=GameEntity tag=BACON_COMBAT_DAMAGE_CAP_ENABLED value=0 '),
  ]);
  assert.equal(state.nextFight.damageCap, null);
});

test('a reconnect recovers gold, the cap and the pairing from the blocks at the start of the log', () => {
  const { state } = run([
    power('CREATE_GAME'),
    power('    GameEntity EntityID=1'),
    power('        tag=BACON_COMBAT_DAMAGE_CAP value=15'),
    power('    Player EntityID=2 PlayerID=7 GameAccountId=[hi=1 lo=2]'),
    power('        tag=HERO_ENTITY value=121'),
    power('        tag=RESOURCES value=10'),
    power('        tag=RESOURCES_USED value=4'),
    info('GameType=GT_BATTLEGROUNDS'),
    info(`PlayerID=7, PlayerName=${ME}`),
    info('PlayerID=15, PlayerName=Innkeeper'),
    heroPiece(121, 'TB_BaconShop_HERO_59', 7, 7),
    power('        tag=NEXT_OPPONENT_PLAYER_ID value=3'),
    heroPiece(200, OPPONENT, 3, 15),
    turn(25),
  ]);
  assert.equal(state.nextFight.opponent, OPPONENT);
  assert.equal(state.nextFight.gold, 6);
  assert.equal(state.nextFight.damageCap, 15);
});

test('boards you have fought survive a reconnect', () => {
  const firstConnection = [lobbyOfTwo(), nextIs(3), turn(2), copy(700, 'THEIRS_A', 15, 4, 5), firstSwing(), turn(3)];
  const { state } = run([
    firstConnection,
    start(),
    power('FULL_ENTITY - Creating ID=121 CardID=TB_BaconShop_HERO_59'),
    power(`    TAG_CHANGE Entity=${ME} tag=HERO_ENTITY value=121 `),
    heroPiece(122, 'TB_BaconShop_HERO_59', 7, 7),
    heroPiece(200, OPPONENT, 3, 15),
    heroTag(122, 'TB_BaconShop_HERO_59', 7, 'NEXT_OPPONENT_PLAYER_ID', 3),
    turn(5),
  ]);
  assert.equal(state.nextFight.lastMet.board[0].cardId, 'THEIRS_A');
});

test('Duos are left alone, because health and pairings work differently there', () => {
  const { state } = run([start('GT_BATTLEGROUNDS_DUO'), heroOffer(1, HEROES), chosen(1, 'Aranna', 121, 'TB_BaconShop_HERO_59'), heroPiece(121, 'TB_BaconShop_HERO_59', 7, 7), heroPiece(200, OPPONENT, 3, 15), turn(1), nextIs(3)]);
  assert.equal(state.nextFight, null);
});

test('other game modes are reported, not tracked', () => {
  const { state } = run([start('GT_RANKED')]);
  assert.equal(state.status, 'other-mode');
});

test('PowerTaskList lines are not treated as game state', () => {
  const parser = new PowerLogParser();
  parser.feed('D 10:00:00.1234567 PowerTaskList.DebugPrintPower() - CREATE_GAME');
  assert.equal(parser.game, null);
});

test('F9 has something to skip while a fight plays on screen and the server has already opened the shop', () => {
  const fight = [inGame(), turn(9), screenTurn(9), turn(10), screenTurn(10)];
  assert.equal(run(fight).state.shopOpenSince, null, 'the server is still in the fight too');
  const shopOnServer = [...fight, turn(11)];
  const { state } = run(shopOnServer);
  assert.ok(state.shopOpenSince, 'the shop clock is running while you watch');
  assert.ok(!Number.isNaN(Date.parse(state.shopOpenSince)));
  assert.equal(run([...shopOnServer, screenTurn(11)]).state.shopOpenSince, null, 'the shop is on screen, so nothing is left to skip');
});

test('F9 has nothing to skip without on-screen lines, or once the game is over', () => {
  assert.equal(run([inGame(), turn(10), turn(11)]).state.shopOpenSince, null);
  assert.equal(run([inGame(), turn(10), screenTurn(10), turn(11), complete()]).state.shopOpenSince, null);
});

test('a reconnect, which F9 causes, keeps the turn, the board you last fought with and the tribes seen', () => {
  const firstConnection = [inGame(), turn(1), copy(500, 'SHOP_A', 15, 2, 3), copy(501, 'MINE_A', 7, 10, 3), turn(20), turn(21)];
  // On a reconnect the turn is only stated in the game's opening block, never changed.
  const reconnect = [
    power('CREATE_GAME'),
    power('    GameEntity EntityID=4'),
    power('        tag=STEP value=MAIN_ACTION'),
    power('        tag=TURN value=21'),
    info('GameType=GT_BATTLEGROUNDS'),
    info(`PlayerID=7, PlayerName=${ME}`),
    info('PlayerID=15, PlayerName=Innkeeper'),
    power('FULL_ENTITY - Creating ID=121 CardID=TB_BaconShop_HERO_59'),
    power(`    TAG_CHANGE Entity=${ME} tag=HERO_ENTITY value=121 `),
  ];
  const before = run(firstConnection).state;
  const { state } = run([firstConnection, reconnect]);
  assert.equal(state.status, 'playing');
  assert.equal(state.turn, 11, 'not turn 1');
  assert.equal(state.inCombat, false);
  assert.deepEqual(before.lastFightBoard, [{ cardId: 'MINE_A', atk: 10, health: 3 }]);
  assert.deepEqual(state.lastFightBoard, before.lastFightBoard, 'so the comp and your pace are still known');
  assert.deepEqual(state.shopSeen, ['SHOP_A'], 'so the lobby\'s tribes are still known');
});

const timeoutTag = seconds => power(`TAG_CHANGE Entity=${ME} tag=TIMEOUT value=${seconds} `);
const secondsBetween = (later, earlier) => (Date.parse(later) - Date.parse(earlier)) / 1000;

test('the shop deadline is your shop time plus what the server allows for the fight before it', () => {
  const lines = [inGame(), timeoutTag(45), turn(1)];
  const first = run(lines).parser.game;
  assert.equal(secondsBetween(first.shopEndsAt, first.phaseAt), 46, 'no fight comes before the first shop');

  const second = [...lines, timeoutTag(25), turn(2), firstSwing(), firstSwing(), firstSwing(), turn(3)];
  const { parser, state } = run(second);
  assert.equal(secondsBetween(parser.game.shopEndsAt, parser.game.phaseAt), 25 + 14 + 1.2 * 3);
  assert.equal(state.shopEndsAt, parser.game.shopEndsAt);
  assert.equal(run([...second, turn(4)]).state.shopEndsAt, null, 'gone once the next fight starts');
});

test('the first shop time is read even though the log names the player by entity before saying it is Battlegrounds', () => {
  const { parser } = run([
    power('CREATE_GAME'),
    power('    Player EntityID=23 PlayerID=7 GameAccountId=[hi=1 lo=2]'),
    power('TAG_CHANGE Entity=23 tag=TIMEOUT value=45 '),
    info('GameType=GT_BATTLEGROUNDS'),
    info(`PlayerID=7, PlayerName=${ME}`),
    info('PlayerID=15, PlayerName=Innkeeper'),
    heroOffer(1, HEROES),
    chosen(1, 'Aranna', 121, 'TB_BaconShop_HERO_59'),
    turn(1),
  ]);
  assert.equal(secondsBetween(parser.game.shopEndsAt, parser.game.phaseAt), 46);
});

test('another player\'s shop time is not yours', () => {
  const { parser } = run([inGame(), power('TAG_CHANGE Entity=Someone#999 tag=TIMEOUT value=99 '), turn(1)]);
  assert.equal(parser.game.shopEndsAt, null);
});

test('a reconnect keeps the deadline of the shop it reconnected into', () => {
  const firstConnection = [inGame(), timeoutTag(90), turn(20), firstSwing(), turn(21)];
  const before = run(firstConnection).parser.game.shopEndsAt;
  const reconnect = [
    power('CREATE_GAME'),
    power('    GameEntity EntityID=4'),
    power('        tag=TURN value=21'),
    info('GameType=GT_BATTLEGROUNDS'),
    info(`PlayerID=7, PlayerName=${ME}`),
    info('PlayerID=15, PlayerName=Innkeeper'),
    power('FULL_ENTITY - Creating ID=121 CardID=TB_BaconShop_HERO_59'),
    power(`    TAG_CHANGE Entity=${ME} tag=HERO_ENTITY value=121 `),
  ];
  assert.ok(before);
  assert.equal(run([firstConnection, reconnect]).parser.game.shopEndsAt, before, 'not counted again from the reconnect');
});

test('Bob\'s row is read left to right, with his spell taking the last place', () => {
  const spell = (id, card) => [
    power(`FULL_ENTITY - Creating ID=${id} CardID=${card}`),
    power('    tag=CONTROLLER value=15'),
    power('    tag=CARDTYPE value=BATTLEGROUND_SPELL'),
    power('    tag=ZONE value=PLAY'),
    power('    tag=ZONE_POSITION value=3'),
  ];
  const at = (id, card, position) => [copy(id, card, 15, 1, 1), power(`TAG_CHANGE Entity=[entityName=X id=${id} zone=PLAY zonePos=0 cardId=${card} player=15] tag=ZONE_POSITION value=${position} `)];
  const lines = [inGame(), turn(1), at(500, 'SECOND', 2), at(501, 'FIRST', 1), spell(502, 'SPELL')];
  assert.deepEqual(run(lines).state.shopRow, [
    { cardId: 'FIRST', slot: 0, spell: false },
    { cardId: 'SECOND', slot: 1, spell: false },
    { cardId: 'SPELL', slot: 2, spell: true },
  ]);
  const bought = run([...lines, power('TAG_CHANGE Entity=501 tag=ZONE value=HAND ')]).state.shopRow;
  assert.deepEqual(bought.map(m => m.cardId), ['SECOND', 'SPELL'], 'a bought minion leaves the row');
});

const arenaStart = (type = 'GT_ARENA') => [
  power('CREATE_GAME'),
  power('Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=2]'),
  power('    tag=HERO_ENTITY value=64'),
  power('Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=3]'),
  power('    tag=HERO_ENTITY value=66'),
  power('FULL_ENTITY - Creating ID=64 CardID=HERO_08'),
  power('FULL_ENTITY - Creating ID=66 CardID=HERO_01n'),
  ...[17, 33, 29, 27, 72].map(id => power(`FULL_ENTITY - Creating ID=${id} CardID=`)),
  power('    SHOW_ENTITY - Updating Entity=17 CardID=CS2_029'),
  power('    SHOW_ENTITY - Updating Entity=33 CardID=EX1_001'),
  power('    SHOW_ENTITY - Updating Entity=29 CardID=CS2_022'),
  power('    SHOW_ENTITY - Updating Entity=27 CardID=CS2_023'),
  power('    SHOW_ENTITY - Updating Entity=72 CardID=CATA_COIN6'),
  info(`GameType=${type}`),
  info(`PlayerID=1, PlayerName=${ME}`),
  info('PlayerID=2, PlayerName=UNKNOWN HUMAN PLAYER'),
];
const arenaMulligan = [
  choiceLine('id=2 Player=UNKNOWN HUMAN PLAYER TaskList=6 ChoiceType=MULLIGAN CountMin=0 CountMax=3'),
  choiceLine('  Source=GameEntity'),
  choiceLine('  Entities[0]=[entityName=UNKNOWN ENTITY [cardType=INVALID] id=51 zone=DECK zonePos=0 cardId= player=2]'),
  choiceLine(`id=1 Player=${ME} TaskList= ChoiceType=MULLIGAN CountMin=0 CountMax=5`),
  choiceLine('  Source=GameEntity'),
  ...[17, 33, 29, 27].map((id, i) => choiceLine(`  Entities[${i}]=[entityName=UNKNOWN ENTITY [cardType=INVALID] id=${id} zone=DECK zonePos=0 cardId= player=1]`)),
  choiceLine('  Entities[4]=[entityName=The Coin id=72 zone=HAND zonePos=5 cardId=CATA_COIN6 player=1]'),
];

test('an Arena mulligan lists your starting hand left to right, without the Coin', () => {
  const { state } = run([arenaStart(), arenaMulligan]);
  assert.equal(state.status, 'arena-game');
  assert.equal(state.arenaMode, 'arena');
  assert.equal(state.hero, 'HERO_08');
  assert.equal(state.opponentHero, 'HERO_01n');
  assert.deepEqual(state.mulligan.map(c => c.cardId), ['CS2_029', 'EX1_001', 'CS2_022', 'CS2_023']);
});

test('the mulligan closes when you confirm it, even keeping everything, and the game is never saved to history', () => {
  const confirm = [`D ${stamp()} GameState.SendChoices() - id=1 ChoiceType=MULLIGAN`];
  const { state, ended } = run([arenaStart('GT_UNDERGROUND_ARENA'), arenaMulligan, confirm]);
  assert.equal(state.mulligan, null);
  assert.equal(state.arenaMode, 'arena-underground');
  const done = run([arenaStart(), arenaMulligan, confirm, complete()]);
  assert.equal(done.state.status, 'finished');
  assert.equal(ended.length + done.ended.length, 0);
});

test('an Arena game follows which of your own cards have left your deck', () => {
  const deckCard = (id, player) => [power(`FULL_ENTITY - Creating ID=${id} CardID=`), power('    tag=ZONE value=DECK'), power(`    tag=CONTROLLER value=${player}`)];
  const unknown = (id, zone, player) => `[entityName=UNKNOWN ENTITY [cardType=INVALID] id=${id} zone=${zone} zonePos=0 cardId= player=${player}]`;
  const lines = [
    power('CREATE_GAME'),
    power('Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=2]'),
    power('    tag=HERO_ENTITY value=64'),
    power('Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=3]'),
    power('    tag=HERO_ENTITY value=66'),
    ...[10, 11, 12, 13].flatMap(id => deckCard(id, 1)),
    ...[40, 41].flatMap(id => deckCard(id, 2)),
    info('GameType=GT_UNDERGROUND_ARENA'),
    info(`PlayerID=1, PlayerName=${ME}`),
    info('PlayerID=2, PlayerName=UNKNOWN HUMAN PLAYER'),
    // The starting hand, as on 14 November 2026: the short form first, then the bracketed one.
    power('    SHOW_ENTITY - Updating Entity=10 CardID=CS2_029'),
    power('        tag=ZONE value=HAND'),
    power(`    SHOW_ENTITY - Updating Entity=${unknown(11, 'DECK', 1)} CardID=CS2_029`),
    power('        tag=ZONE value=HAND'),
    // The opponent drawing is not your deck.
    power(`    TAG_CHANGE Entity=${unknown(40, 'DECK', 2)} tag=ZONE value=HAND `),
    // Put back in the mulligan: in the deck again.
    power('    HIDE_ENTITY - Entity=[entityName=Fireball id=11 zone=HAND zonePos=2 cardId=CS2_029 player=1] tag=ZONE value=DECK'),
    power('    TAG_CHANGE Entity=[entityName=Fireball id=11 zone=HAND zonePos=2 cardId=CS2_029 player=1] tag=ZONE value=DECK '),
    // Shuffled in by another card: in the deck, but not one of the cards you brought.
    power('    FULL_ENTITY - Creating ID=90 CardID='),
    power('        tag=ZONE value=DECK'),
    power('        tag=CONTROLLER value=1'),
    power('        tag=CREATOR value=10'),
    // Played straight from the deck.
    power(`    SHOW_ENTITY - Updating Entity=${unknown(12, 'DECK', 1)} CardID=EX1_001`),
    power('        tag=ZONE value=PLAY'),
  ];
  const { state } = run([lines]);
  assert.deepEqual(state.deck, { gone: { CS2_029: 1, EX1_001: 1 }, inDeck: 3, size: 4 });
});

test("an Arena game follows the opponent's mana, whose turn it is, and the cards they have played", () => {
  const RIVAL = 'Rival#4321';
  const start = [
    power('CREATE_GAME'),
    power('Player EntityID=2 PlayerID=1 GameAccountId=[hi=1 lo=2]'),
    power('    tag=HERO_ENTITY value=64'),
    power('Player EntityID=3 PlayerID=2 GameAccountId=[hi=1 lo=3]'),
    power('    tag=HERO_ENTITY value=66'),
    power('FULL_ENTITY - Creating ID=64 CardID=HERO_08'),
    power('FULL_ENTITY - Creating ID=66 CardID=HERO_04'),
    power('FULL_ENTITY - Creating ID=41 CardID='),
    power('    tag=ZONE value=DECK'),
    power('    tag=CONTROLLER value=2'),
    // As on 16 November 2026: the first turn is given by player entity, before the log says what game this is.
    power('    TAG_CHANGE Entity=3 tag=CURRENT_PLAYER value=1 '),
    info('GameType=GT_UNDERGROUND_ARENA'),
    info(`PlayerID=1, PlayerName=${ME}`),
    info('PlayerID=2, PlayerName=UNKNOWN HUMAN PLAYER'),
  ];
  const first = run([start]).state;
  assert.equal(first.opponentTurn, true);
  assert.equal(first.opponentMana, 0);
  assert.deepEqual(first.opponentSeen, {});

  const theirTurn = [
    // Later on, players go by name, the opponent by their own.
    power(`    TAG_CHANGE Entity=${RIVAL} tag=RESOURCES value=1 `),
    power('    SHOW_ENTITY - Updating Entity=41 CardID=CS2_087'),
    power('        tag=ZONE value=PLAY'),
    // A card made during the game says nothing about their deck.
    power('    FULL_ENTITY - Creating ID=91 CardID=CS2_101t'),
    power('        tag=ZONE value=PLAY'),
    power('        tag=CONTROLLER value=2'),
    power('        tag=CREATOR value=41'),
  ];
  const playing = run([start, theirTurn]).state;
  assert.equal(playing.opponentMana, 1);
  assert.deepEqual(playing.opponentSeen, { CS2_087: 1 });

  const mine = [power(`    TAG_CHANGE Entity=${RIVAL} tag=CURRENT_PLAYER value=0 `), power(`    TAG_CHANGE Entity=${ME} tag=CURRENT_PLAYER value=1 `), power(`    TAG_CHANGE Entity=${ME} tag=RESOURCES value=1 `)];
  const after = run([start, theirTurn, mine]).state;
  assert.equal(after.opponentTurn, false);
  assert.equal(after.opponentMana, 1, 'your own mana is not theirs');
});

const FINLEY = ['Sir Finley Mrrgglton', 121, 'TB_BaconShop_HERO_40'];
const POWERS = [['Reliquary Research', 338, 'BG28_HERO_800p'], ['Tinker', 339, 'TB_BaconShop_HP_015'], ['Everbloom', 340, 'TB_BaconShop_HP_082']];
const powerOffer = id => [
  choiceLine(`id=${id} Player=${ME} TaskList=88 ChoiceType=GENERAL CountMin=1 CountMax=1`),
  choiceLine('  Source=[entityName=Adventure! id=121 zone=PLAY zonePos=0 cardId=TB_BaconShop_HP_057 player=7]'),
  ...POWERS.map(([name, entity, card], i) => choiceLine(`  Entities[${i}]=[entityName=${name} id=${entity} zone=SETASIDE zonePos=0 cardId=${card} player=7]`)),
];
const asFinley = () => [start(), heroOffer(1, [FINLEY]), chosen(1, ...FINLEY), turn(1)];

test("Sir Finley's hero power offer shows its options in screen order, and is not a trinket", () => {
  const { state, parser } = run([asFinley(), powerOffer(2)]);
  assert.equal(state.status, 'power-offer');
  assert.deepEqual(state.powerOffer.map(o => [o.cardId, o.slot]), [['BG28_HERO_800p', 0], ['TB_BaconShop_HP_015', 1], ['TB_BaconShop_HP_082', 2]]);
  assert.equal(state.openTrinket, null);
  assert.equal(parser.game.trinkets.length, 0);
});

test("Sir Finley's offer closes once a power is sent or chosen, and leaves no trinket behind", () => {
  assert.equal(run([asFinley(), powerOffer(2), sendChoice(2, 'Everbloom', 340, 'TB_BaconShop_HP_082')]).state.status, 'playing');
  const { state } = run([asFinley(), powerOffer(2), chosen(2, 'Everbloom', 340, 'TB_BaconShop_HP_082')]);
  assert.equal(state.status, 'playing');
  assert.equal(state.powerOffer, null);
  assert.deepEqual(state.trinketsPicked, []);
});

// The Timewarped Tavern, as a Season 12 log shows it: at the start of the turn-6 shop (phase 11) the game flags it open,
// then its own card offers five cards set aside for you. Ids and names are from that log.
const TIMEWARP_STOCK = [
  ['Timewarped Elise', 3451, 'BG34_Giant_038'],
  ['Timewarped Embalmer', 3452, 'BG34_Giant_332'],
  ['Timewarped Trainee', 3453, 'BG34_Treasure_607'],
  ['Power of Teron', 3454, 'BG34_HeroPowerSpell_009'],
  ['Timewarped Dragonling', 3455, 'BG34_Giant_029'],
];
const altTavern = value => power(`    TAG_CHANGE Entity=GameEntity tag=BACON_ALT_TAVERN_IN_PROGRESS value=${value} `);
const timewarpOffer = (id, stock = TIMEWARP_STOCK) => [
  choiceLine(`id=${id} Player=${ME} TaskList=1403 ChoiceType=GENERAL CountMin=1 CountMax=1`),
  choiceLine('  Source=[entityName=Timewarped Tavern System id=349 zone=PLAY zonePos=0 cardId=BG34_BlackMarket player=7]'),
  ...stock.map(([name, entity, card], i) => choiceLine(`  Entities[${i}]=[entityName=${name} id=${entity} zone=SETASIDE zonePos=0 cardId=${card} player=7]`)),
];
const bobsMinion = () => [
  power('FULL_ENTITY - Creating ID=500 CardID=SHOP_A'),
  power('    tag=CONTROLLER value=15'),
  power('    tag=CARDTYPE value=MINION'),
  power('    tag=ZONE value=PLAY'),
];
const atTimewarp = () => [inGame(), turn(11), bobsMinion(), altTavern(1), timewarpOffer(3)];

test('the Timewarped Tavern offers its cards in listed order, and they are not trinkets', () => {
  const { state, parser } = run(atTimewarp());
  assert.equal(state.status, 'timewarp-offer');
  assert.equal(state.timewarpOffer.turn, 6);
  assert.deepEqual(state.timewarpOffer.options.map(o => [o.cardId, o.slot]), TIMEWARP_STOCK.map(([, , card], slot) => [card, slot]));
  assert.equal(state.openTrinket, null);
  assert.equal(parser.game.trinkets.length, 0);
});

test('Bob\'s shop is hidden while the Timewarped Tavern is open, and back once you leave it', () => {
  assert.equal(run(atTimewarp()).state.inTimewarp, true);
  assert.deepEqual(run(atTimewarp()).state.shop, []);
  const left = run([...atTimewarp(), sendChoice(3, ...TIMEWARP_STOCK[0]), chosen(3, ...TIMEWARP_STOCK[0]), altTavern(0)]).state;
  assert.equal(left.status, 'playing');
  assert.equal(left.inTimewarp, false);
  assert.deepEqual(left.shop, ['SHOP_A']);
  assert.equal(run([...atTimewarp(), turn(12)]).state.inTimewarp, false, 'a new phase closes it even if the log never says so');
});

test('a Timewarped offer closes once you buy, and a second offer in the same visit opens again', () => {
  const bought = [...atTimewarp(), sendChoice(3, ...TIMEWARP_STOCK[2])];
  assert.equal(run(bought).state.status, 'playing', 'closed the moment you click');
  const rest = TIMEWARP_STOCK.filter((_, i) => i !== 2);
  const again = run([...bought, chosen(3, ...TIMEWARP_STOCK[2]), timewarpOffer(4, rest)]).state;
  assert.equal(again.status, 'timewarp-offer');
  assert.deepEqual(again.timewarpOffer.options.map(o => o.cardId), rest.map(([, , card]) => card));
});

// As on 1 December 2026: after a purchase the game offers only what you can still afford, but every unsold card stays
// in Bob's row, closed up around the gap, so each card's slot counts the ones you can no longer buy.
test('after a purchase, Timewarped cards keep their place among every unsold card, affordable or not', () => {
  const first = run(atTimewarp()).state.timewarpOffer;
  assert.equal(first.size, 5);
  const affordable = [TIMEWARP_STOCK[2], TIMEWARP_STOCK[3]];
  const steps = [...atTimewarp(), sendChoice(3, ...TIMEWARP_STOCK[0]), chosen(3, ...TIMEWARP_STOCK[0]), timewarpOffer(4, affordable)];
  const again = run(steps).state.timewarpOffer;
  assert.equal(again.size, 4, 'Embalmer, Trainee, Teron and Dragonling still stand in the row');
  assert.deepEqual(again.options.map(o => [o.cardId, o.slot]), [['BG34_Treasure_607', 1], ['BG34_HeroPowerSpell_009', 2]]);
  const third = run([...steps, sendChoice(4, ...TIMEWARP_STOCK[3]), chosen(4, ...TIMEWARP_STOCK[3]), timewarpOffer(5, [TIMEWARP_STOCK[2]])]).state.timewarpOffer;
  assert.equal(third.size, 3);
  assert.deepEqual(third.options.map(o => [o.cardId, o.slot]), [['BG34_Treasure_607', 1]]);
});

test('the Timewarped Tavern\'s exit card is never offered as a pick', () => {
  const exit = ['Exit the Timewarped Tavern', 3460, 'BG34_BlackMarket_Skip'];
  const { state } = run([inGame(), turn(11), altTavern(1), timewarpOffer(3, [...TIMEWARP_STOCK.slice(0, 2), exit])]);
  assert.deepEqual(state.timewarpOffer.options.map(o => o.cardId), ['BG34_Giant_038', 'BG34_Giant_332']);
});

test('your Timewarped picks are kept with the game, through a reconnect', () => {
  const reconnect = [
    start(),
    power('FULL_ENTITY - Creating ID=121 CardID=TB_BaconShop_HERO_59'),
    power(`    TAG_CHANGE Entity=${ME} tag=HERO_ENTITY value=121 `),
  ];
  const { ended } = run([...atTimewarp(), chosen(3, ...TIMEWARP_STOCK[1]), reconnect, turn(12), complete()]);
  assert.deepEqual(ended[0].timewarps, [{ turn: 6, offered: TIMEWARP_STOCK.map(([, , card]) => card), chosen: 'BG34_Giant_332' }]);
});

test('a reconnect into an open Timewarped Tavern knows it is open from the game\'s own block', () => {
  const reconnect = [
    start(),
    power('    GameEntity EntityID=7'),
    power('        tag=BACON_ALT_TAVERN_IN_PROGRESS value=1'),
    power('        tag=TURN value=11'),
    power('FULL_ENTITY - Creating ID=121 CardID=TB_BaconShop_HERO_59'),
    power(`    TAG_CHANGE Entity=${ME} tag=HERO_ENTITY value=121 `),
    timewarpOffer(3),
  ];
  const { state } = run([...atTimewarp(), reconnect]);
  assert.equal(state.inTimewarp, true);
  assert.equal(state.status, 'timewarp-offer');
});
