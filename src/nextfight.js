// What to tell the player about the coming fight, worked out from what the log knows about it.
import { boardStats, paceOf } from './store.js';

/**
 * You rarely meet anyone twice before turn 8, so early on the only guide is what their hero usually has by now.
 * Checked against real fights: through turn 7, half of them landed within about 25% of that average.
 * After it boards diverge too far for an average to mean anything.
 */
export const LAST_ESTIMATED_TURN = 7;

/** Boards on turns 2 and 3 are a minion or two, too small for a comparison with an average to mean anything. */
export const FIRST_GUARDED_TURN = 4;

/**
 * Warn only when levelling would leave you below this share of what to expect. It is stricter than "Behind" on purpose:
 * in logged games, levelling below this finished about two places worse than levelling above it, while
 * the "Behind" line fired in most shops, including games that were won.
 */
const LEVEL_WARNING_RATIO = 0.6;

const MINION_COST = 3;
const BOARD_SLOTS = 7;
const VERDICT_WORDS = { Ahead: 'Ahead', 'On pace': 'Even', Behind: 'Behind' };

/** A loss deals at least the winner's tier plus one surviving minion, and at most the cap if there is one. */
function lossRisk(health, opponentTier, cap) {
  const least = Math.min(cap ?? Infinity, (opponentTier ?? 1) + 1);
  if (health <= least) return 'out';
  if (cap == null) return 'open';
  return health <= cap ? 'risky' : 'capped';
}

/**
 * @param fight what the log knows, from liveState().nextFight
 * @param context turn, your board, the opponent's { id, name }, their hero's average board this turn, and a card id cleaner
 */
export function planNextFight(fight, { turn, board, opponent, average, baseCard }) {
  const you = boardStats(board);
  const minions = board.length;
  const buyable = gold => Math.max(0, Math.min(Math.floor(gold / MINION_COST), BOARD_SLOTS - minions));
  // New minions are valued like the ones you have. Only used while boards are small, so buffs barely distort it.
  const boardIfSpent = gold => Math.round(you + buyable(gold) * (minions ? you / minions : 0));

  const ghost = fight.opponentHealth <= 0;
  const expected = !ghost && turn <= LAST_ESTIMATED_TURN && average ? Math.round(average) : null;
  const withGold = boardIfSpent(fight.gold);

  const canLevel = fight.levelCost > 0 && fight.gold >= fight.levelCost;
  const levellingHurts = expected && canLevel && turn >= FIRST_GUARDED_TURN && buyable(fight.gold) > 0
    && boardIfSpent(fight.gold - fight.levelCost) / expected < LEVEL_WARNING_RATIO;

  return {
    id: opponent.id,
    name: opponent.name,
    health: Math.max(fight.opponentHealth, 0),
    tier: fight.opponentTier,
    place: fight.opponentPlace,
    ghost,
    verdict: expected ? VERDICT_WORDS[paceOf(withGold, expected)] ?? null : null,
    you,
    withGold: withGold > you ? withGold : null,
    expected,
    myHealth: fight.health,
    loss: lossRisk(fight.health, fight.opponentTier, fight.damageCap),
    cap: fight.damageCap,
    lastMet: turn > LAST_ESTIMATED_TURN && fight.lastMet
      ? { turn: fight.lastMet.turn, age: turn - fight.lastMet.turn, cards: fight.lastMet.board.map(m => baseCard(m.cardId)) }
      : null,
    guard: levellingHurts ? { minions, stats: you, expected, gold: fight.gold, buys: buyable(fight.gold) } : null,
  };
}
