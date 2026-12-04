import test from 'node:test';
import assert from 'node:assert/strict';
import { planNextFight } from '../src/nextfight.js';

const minions = (count, stats) => Array.from({ length: count }, () => ({ cardId: 'X', atk: stats / count / 2, health: stats / count / 2 }));
const FIGHT = { opponent: 'H', opponentHealth: 40, opponentTier: 3, opponentPlace: 3, health: 39, gold: 7, levelCost: 7, damageCap: 10, lastMet: null };
const plan = (fight = {}, context = {}) => planNextFight(
  { ...FIGHT, ...fight },
  { turn: 5, board: minions(3, 18), opponent: { id: 'H', name: 'Hero' }, average: 40, baseCard: id => id.replace(/_G$/, ''), ...context },
);

test('counts what your gold could still add before calling the fight', () => {
  const p = plan({ levelCost: 20 });
  assert.equal(p.you, 18);
  assert.equal(p.withGold, 30, 'two more minions the size of the ones you have');
  assert.equal(p.expected, 40);
  assert.equal(p.verdict, 'Even');
});

test('once the gold is spent, the board you have is the board that fights', () => {
  const p = plan({ gold: 1, levelCost: 20 });
  assert.equal(p.withGold, null);
  assert.equal(p.verdict, 'Behind');
});

test('reads ahead, even and behind from the same limits as your pace', () => {
  assert.equal(plan({ gold: 0 }, { board: minions(5, 60) }).verdict, 'Ahead');
  assert.equal(plan({ gold: 0 }, { board: minions(5, 40) }).verdict, 'Even');
  assert.equal(plan({ gold: 0 }, { board: minions(5, 20) }).verdict, 'Behind');
});

test('warns when levelling would spend the gold your board needs', () => {
  assert.deepEqual(plan().guard, { minions: 3, stats: 18, expected: 40, gold: 7, buys: 2 });
});

test('stays quiet when you cannot afford to level', () => {
  assert.equal(plan({ gold: 6 }).guard, null);
});

test('stays quiet when levelling still leaves you in the fight', () => {
  assert.equal(plan({}, { board: minions(5, 40) }).guard, null);
});

test('is stricter than calling you behind, so it does not cry wolf', () => {
  const p = plan({ levelCost: 7 }, { board: minions(3, 26) });
  assert.equal(p.guard, null, '26 of an expected 40 is behind if you level, but not by enough to warn');
  assert.notEqual(plan({ levelCost: 7 }, { board: minions(3, 23) }).guard, null, '23 of 40 is under the line');
});

test('counts gold left over after levelling', () => {
  assert.equal(plan({ gold: 13 }).guard, null, 'six gold left buys the two minions that close the gap');
});

test('does not warn before turn 4, when boards are too small to compare', () => {
  assert.equal(plan({}, { turn: 3 }).guard, null);
  assert.notEqual(plan({}, { turn: 4 }).guard, null);
});

test('does not warn when there is nothing better to buy', () => {
  assert.equal(plan({}, { board: minions(7, 28) }).guard, null, 'the board is full');
  assert.equal(plan({ gold: 2, levelCost: 2 }).guard, null, 'too little gold for a minion anyway');
  assert.equal(plan({ gold: 7, levelCost: 0 }).guard, null, 'a free level costs the board nothing');
});

test('an average is only trusted through turn 7', () => {
  const late = plan({}, { turn: 8 });
  assert.equal(late.expected, null);
  assert.equal(late.verdict, null);
  assert.equal(late.guard, null);
});

test('from turn 8 it shows what they played last time, and how long ago that was', () => {
  const lastMet = { turn: 3, board: [{ cardId: 'A_G', atk: 4, health: 3 }, { cardId: 'B', atk: 4, health: 4 }] };
  assert.deepEqual(plan({ lastMet }, { turn: 10 }).lastMet, { turn: 3, age: 7, cards: ['A', 'B'] });
  assert.equal(plan({ lastMet }, { turn: 7 }).lastMet, null, 'the estimate is better while it lasts');
});

test('a dead opponent is a ghost with no estimate', () => {
  const p = plan({ opponentHealth: -11 });
  assert.equal(p.ghost, true);
  assert.equal(p.health, 0);
  assert.equal(p.expected, null);
  assert.equal(p.verdict, null);
});

test('a hero with no stats gets no estimate rather than a guess', () => {
  const p = plan({}, { average: null });
  assert.equal(p.expected, null);
  assert.equal(p.guard, null);
});

test('says what a loss means for your health', () => {
  assert.equal(plan({ health: 39, damageCap: 10 }).loss, 'capped');
  assert.equal(plan({ health: 9, damageCap: 10 }).loss, 'risky', 'a big enough loss would end it');
  assert.equal(plan({ health: 4, damageCap: 10, opponentTier: 3 }).loss, 'out', 'even the smallest loss would end it');
  assert.equal(plan({ health: 20, damageCap: null }).loss, 'open', 'no cap left');
  assert.equal(plan({ health: 3, damageCap: null, opponentTier: 4 }).loss, 'out');
});
