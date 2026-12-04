// How your early fights are going, by Bob's Buddy's odds rather than by results, which luck decides.
//
// Measured on 92 of your games with HDT's odds (2026-09-28 to 2026-11-12): when your fights on turns 2 to 7
// averaged under even odds, 51% of those games finished bottom 4 (average 4.46). At even odds or better, 21% did
// (average 3.31). The split held at every cut-off from turn 4 to turn 7, so the signal can speak from turn 4.

/** Turn 1 boards are one minion each and the fights are mostly ties, so they say nothing. */
export const FIRST_TURN = 2;
export const LAST_TURN = 7;
/** The shop after the last counted fight is the last place the verdict can still change what you do. */
export const SHOW_UNTIL_TURN = LAST_TURN + 1;
export const MIN_FIGHTS = 3;
const EVEN = 0.5;
const FAVOURED = 0.6;
const UNDERDOG = 0.35;

/** The most a lost fight can cost on each turn. The game raises the cap on turns 4 and 8 and lifts it near the end. */
const CAP_STEPS = [[8, 15], [4, 10], [1, 5]];
export const capOnTurn = turn => CAP_STEPS.find(([from]) => turn >= from)?.[1] ?? 5;

export const chanceOf = fight => fight.win + fight.tie / 2;

/**
 * Your chance of a top-4 finish given the average win chance of the fights counted so far: a logistic curve on
 * (average - 0.5), one per number of fights. Fitted on 98 of your games with HDT's odds (2026-10-05 to 2026-11-13,
 * 63% top 4) by scripts/fit-early-fights.js, which prints a fresh table. One fight says little, so the first curve
 * runs only from 55% to 73%; after six fights it runs from 40% to 83%.
 */
const TOP4_CURVES = [
  { a: 0.599, b: 0.792 }, // after 1 fight, 98 games
  { a: 0.595, b: 0.917 }, // after 2 fights, 97 games
  { a: 0.571, b: 1.162 }, // after 3 fights, 95 games
  { a: 0.601, b: 1.124 }, // after 4 fights, 93 games
  { a: 0.597, b: 1.596 }, // after 5 fights, 92 games
  { a: 0.599, b: 1.968 }, // after 6 fights, 92 games
];

/** The fitted chance of a top-4 finish, 0 to 1, after `count` fights that averaged `average` (0 to 1). */
export function top4Chance(average, count) {
  const curve = TOP4_CURVES[Math.min(count, TOP4_CURVES.length) - 1];
  if (!curve || !Number.isFinite(average)) return null;
  return 1 / (1 + Math.exp(-(curve.a + curve.b * (average - 0.5))));
}

/** Losses in a row your health is sure to survive, each costing the most the cap allows. Null once the cap is off. */
export function lossesToSpare(health, turn, cap) {
  if (cap == null || !(health > 0)) return null;
  let left = health;
  let losses = 0;
  for (let t = turn; losses < 20; t++) {
    left -= Math.max(cap, capOnTurn(t));
    if (left <= 0) break;
    losses++;
  }
  return losses;
}

/**
 * @param fights from HdtOdds.fightsBetween, one per turn
 * @param context the turn on screen, and your health and the damage cap from the coming fight, when known
 */
export function earlyFights(fights, { turn, health = null, cap = null }) {
  if (turn > SHOW_UNTIL_TURN) return null;
  const counted = fights.filter(f => f.turn >= FIRST_TURN && f.turn <= LAST_TURN && f.turn <= turn);
  if (!counted.length) return null;
  const chances = counted.map(chanceOf);
  const score = chances.reduce((a, b) => a + b, 0) / chances.length;
  const enough = counted.length >= MIN_FIGHTS;
  return {
    fights: counted.map((f, i) => ({
      turn: f.turn,
      chance: Math.round(chances[i] * 100),
      odds: chances[i] >= FAVOURED ? 'favoured' : chances[i] <= UNDERDOG ? 'underdog' : 'even',
      result: f.result,
    })),
    score: Math.round(score * 100),
    // To the nearest 5%: the curves rest on under a hundred games, so a finer figure would claim more than they know.
    top4: Math.round(top4Chance(score, counted.length) * 20) * 5,
    verdict: enough ? (score < EVEN ? 'behind' : 'fine') : null,
    favoured: chances.filter(c => c >= FAVOURED).length,
    spare: lossesToSpare(health, turn, cap),
  };
}
