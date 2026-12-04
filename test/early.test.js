import test from 'node:test';
import assert from 'node:assert/strict';
import { capOnTurn, earlyFights, lossesToSpare, top4Chance } from '../src/early.js';
import { readFights, timeOfDay } from '../src/hdtodds.js';

const fight = (turn, win, tie = 0, result = null) => ({ turn, win, tie, loss: 1 - win - tie, result });

test('stays quiet until three fights from turn 2 on have odds', () => {
  const two = earlyFights([fight(1, 0, 1), fight(2, 0.2), fight(3, 0.3)], { turn: 4 });
  assert.equal(two.fights.length, 2, 'turn 1 is left out');
  assert.equal(two.verdict, null);
  assert.equal(earlyFights([fight(2, 0.2), fight(3, 0.3), fight(4, 0.1)], { turn: 5 }).verdict, 'behind');
});

test('ties count as half a win', () => {
  const early = earlyFights([fight(2, 0, 1), fight(3, 0.5), fight(4, 0.4, 0.2)], { turn: 5 });
  assert.equal(early.score, 50);
  assert.equal(early.verdict, 'fine', 'even odds are not behind');
});

test('labels each fight by its odds, not its result', () => {
  const early = earlyFights([fight(2, 0.9, 0, 'Loss'), fight(3, 0.45), fight(4, 0.1, 0, 'Win')], { turn: 5 });
  assert.deepEqual(early.fights.map(f => f.odds), ['favoured', 'even', 'underdog']);
  assert.deepEqual(early.fights.map(f => f.result), ['Loss', null, 'Win']);
  assert.equal(early.favoured, 1);
});

test('only turns 2 to 7 count, and the verdict is gone after turn 8', () => {
  const fights = [2, 3, 4, 5, 6, 7, 8].map(t => fight(t, 0.2));
  assert.equal(earlyFights(fights, { turn: 8 }).fights.length, 6);
  assert.equal(earlyFights(fights, { turn: 9 }), null);
});

test('a fight later than the turn on screen is not counted yet', () => {
  assert.equal(earlyFights([fight(2, 0.2), fight(3, 0.2), fight(6, 0.2)], { turn: 4 }).fights.length, 2);
});

test('the cap rises on turns 4 and 8', () => {
  assert.deepEqual([1, 3, 4, 7, 8, 14].map(capOnTurn), [5, 5, 10, 10, 15, 15]);
});

test('counts the losses your health is sure to survive, with the cap rising as it goes', () => {
  assert.equal(lossesToSpare(23, 5, 10), 2, '23 -> 13 -> 3, and a third loss could end it');
  assert.equal(lossesToSpare(10, 5, 10), 0, 'a loss at the cap takes it all');
  assert.equal(lossesToSpare(30, 6, 10), 2, '30 -> 20 -> 10 on turns 6 and 7, then turn 8 can deal 15');
  assert.equal(lossesToSpare(30, 6, null), null, 'without a cap nothing is sure');
});

test('reads Bob\'s Buddy odds and results from HDT\'s log, on either clock', () => {
  assert.equal(timeOfDay('5:43:19 PM|Info|x'), 17 * 3600 + 43 * 60 + 19);
  assert.equal(timeOfDay('12:05:00 AM|Info|x'), 5 * 60);
  assert.equal(timeOfDay('17:43:19|Info|x'), 17 * 3600 + 43 * 60 + 19);
  const lines = [
    '11:58:00 PM|Info|GameEventHandler.HandleGameStart >> --- Game start ---',
    '11:59:00 PM|Info|GameEventHandler.HandleTurnStart >> --- Opponent turn 2 ---',
    '11:59:05 PM|Info|BobsBuddyInvoker.RunSimulation >> WinRate=84.3% (Lethal=0%), TieRate=9.5%, LossRate=6.2% (Lethal=1.5%)',
    '12:00:10 AM|Info|BobsBuddyInvoker.ValidateSimulationResultAsync >> result=Win, lethalResult=NoOneDied',
    '12:01:00 AM|Info|GameEventHandler.HandleTurnStart >> --- Opponent turn 3 ---',
    '12:01:04 AM|Info|BobsBuddyInvoker.RunSimulation >> WinRate=0% (Lethal=0%), TieRate=0%, LossRate=100% (Lethal=0%)',
  ];
  const fights = readFights(lines, new Date(2026, 10, 13));
  assert.equal(fights.length, 2);
  assert.deepEqual({ ...fights[0], at: undefined }, { at: undefined, turn: 2, win: 0.843, tie: 0.095, loss: 0.062, lethalWin: 0, lethalLoss: 0.015, result: 'Win' });
  assert.equal(new Date(fights[0].at).getDate(), 12, 'the fight before midnight belongs to the day before');
  assert.equal(new Date(fights[1].at).getDate(), 13);
  assert.equal(fights[1].result, null);
});

test('gives a top-4 chance from the first fight, to the nearest 5%, and trusts more fights more', () => {
  assert.equal(earlyFights([fight(2, 0)], { turn: 3 }).top4, 55, 'one lost fight barely moves it from the usual 63%');
  const sixLost = earlyFights([2, 3, 4, 5, 6, 7].map(t => fight(t, 0)), { turn: 8 });
  const sixWon = earlyFights([2, 3, 4, 5, 6, 7].map(t => fight(t, 1)), { turn: 8 });
  assert.deepEqual([sixLost.top4, sixWon.top4], [40, 85]);
  assert.equal(earlyFights([fight(2, 0.5), fight(3, 0.5), fight(4, 0.5)], { turn: 5 }).top4, 65, 'even odds sit near the usual rate');
  assert.ok(top4Chance(0.2, 6) < top4Chance(0.2, 1), 'six weak fights say more than one');
  assert.equal(top4Chance(0.5, 0), null, 'no fights, no chance to give');
  assert.equal(top4Chance(0.5, 9), top4Chance(0.5, 6), 'more than six fights reads as six');
});
