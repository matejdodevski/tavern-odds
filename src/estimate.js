// The maths behind pick advice. Raw averages from small samples are noisy, so the numbers here are
// pulled toward what wider MMR brackets show, in proportion to how little data the bracket has.

/** Typical spread of a finishing position; the hero files report 2.0 to 2.3. */
export const SIGMA = 2.2;

/**
 * How many games of evidence a wider bracket's result counts for.
 * This is sigma^2 / tau^2 with tau about 0.2: heroes rarely move more than ~0.2 places
 * relative to the field between neighbouring brackets.
 */
export const PRIOR_GAMES = 120;

export const wmean = (rows, value, weight) => {
  let sum = 0;
  let total = 0;
  for (const r of rows) {
    const w = weight(r);
    const v = value(r);
    if (w > 0 && Number.isFinite(v)) {
      sum += v * w;
      total += w;
    }
  }
  return total ? sum / total : null;
};

/**
 * Estimates each item's finish in the target bracket.
 * `layers` runs from the widest bracket to the target. Each layer maps id -> { avg, n }.
 * Returns id -> { est, se, n }, where n is the sample in the target bracket.
 */
export function bracketEstimates(layers) {
  const means = layers.map(layer => wmean([...layer.values()], r => r.avg, r => r.n));
  let previous = new Map();
  layers.forEach((layer, depth) => {
    const current = new Map();
    const ids = new Set([...layer.keys(), ...previous.keys()]);
    for (const id of ids) {
      const row = layer.get(id);
      const n = row?.n > 0 ? row.n : 0;
      const parent = previous.get(id);
      const prior = parent && depth > 0 ? parent.est - means[depth - 1] + means[depth] : null;
      if (prior == null) {
        if (n > 0) current.set(id, { est: row.avg, se: SIGMA / Math.sqrt(n), n });
      } else {
        const est = (n * (row?.avg ?? 0) + PRIOR_GAMES * prior) / (n + PRIOR_GAMES);
        current.set(id, { est, se: SIGMA / Math.sqrt(n + PRIOR_GAMES), n });
      }
    }
    previous = current;
  });
  return previous;
}

const tribeSE2 = (n, total) => SIGMA * SIGMA * Math.max(1 / Math.max(n, 1) - 1 / Math.max(total, 1), 0);

/**
 * How much real signal there is in tribe effects across all heroes: the observed spread
 * minus the part sampling noise alone would produce. Used to discount thin per-tribe samples.
 */
export function tribeSignalVariance(heroes) {
  let squares = 0;
  let noise = 0;
  let count = 0;
  for (const hero of heroes) {
    for (const t of hero.tribes ?? []) {
      const total = t.n + t.nOff;
      for (const [n, value] of [[t.n, t.on], [t.nOff, t.off]]) {
        if (n >= 30 && Number.isFinite(value) && Number.isFinite(t.ref)) {
          squares += (value - t.ref) ** 2;
          noise += tribeSE2(n, total);
          count++;
        }
      }
    }
  }
  return count ? Math.max(0.0004, squares / count - noise / count) : 0.0004;
}

/** Typical number of tribes in a lobby, read from how often each tribe shows up in the data. */
export function lobbySize(heroes) {
  let present = 0;
  let total = 0;
  const seen = new Set();
  for (const hero of heroes) {
    for (const t of hero.tribes ?? []) {
      seen.add(t.tribe);
      present += t.n;
      total += t.n + t.nOff;
    }
  }
  return total ? Math.round((present / total) * seen.size) : 5;
}

/**
 * Shift in expected placement from the tribes known to be in (or, once the lobby is fully marked, out of) this game.
 * Negative is better. Each tribe's effect is discounted by how much data backs it.
 */
export function tribeAdjustment(hero, lobby, signalVariance, fullLobbySize) {
  if (!lobby?.size) return { shift: 0, variance: 0, parts: [] };
  const fullyMarked = lobby.size >= fullLobbySize;
  let shift = 0;
  let variance = 0;
  const parts = [];
  for (const t of hero.tribes ?? []) {
    const inLobby = lobby.has(t.tribe);
    if (!inLobby && !fullyMarked) continue;
    const n = inLobby ? t.n : t.nOff;
    const value = inLobby ? t.on : t.off;
    if (!(n > 0) || !Number.isFinite(value) || !Number.isFinite(t.ref)) continue;
    const se2 = tribeSE2(n, t.n + t.nOff);
    const weight = signalVariance / (signalVariance + se2);
    const effect = weight * (value - t.ref);
    shift += effect;
    variance += weight * se2;
    parts.push({ tribe: t.tribe, inLobby, effect });
  }
  return { shift, variance, parts };
}

/** Below this gap, options are effectively tied whatever the sample size. */
const NEGLIGIBLE_GAP = 0.1;

/**
 * Sorts options best-first and labels each: 'best', 'close' (cannot be told apart from the best
 * on this data), or 'weaker'. Options without an estimate go last as 'unknown'.
 */
export function rankOptions(options) {
  const known = options.filter(o => o.est != null).sort((a, b) => a.est - b.est);
  const unknown = options.filter(o => o.est == null);
  const best = known[0];
  for (const o of known) {
    o.gap = o.est - best.est;
    if (o === best) o.verdict = 'best';
    else o.verdict = o.gap < NEGLIGIBLE_GAP || o.gap / Math.hypot(o.se, best.se) < 1 ? 'close' : 'weaker';
  }
  for (const o of unknown) {
    o.gap = null;
    o.verdict = 'unknown';
  }
  return [...known, ...unknown];
}

/**
 * Average place among the finishes in the top `top`, and how many games that is.
 * `shares` gives how often each place from 1st down happened, on any scale (percentages, counts).
 */
export function topFinishes(shares, games, top = 4) {
  const head = (shares ?? []).slice(0, top);
  const inTop = head.reduce((a, b) => a + b, 0);
  const all = (shares ?? []).reduce((a, b) => a + b, 0);
  if (!(inTop > 0) || !(all > 0) || !(games > 0)) return null;
  return { n: (games * inTop) / all, avg: head.reduce((sum, share, i) => sum + share * (i + 1), 0) / inTop };
}

/**
 * How many times wider finishing places spread over all places than over the top `top`, for one distribution of finishes.
 * A difference measured among top-4 finishes is multiplied by this to read on the same scale as a whole-game one.
 */
export function spreadRatio(shares, top = 4) {
  const spread = list => {
    const total = list.reduce((a, b) => a + b, 0);
    if (!(total > 0)) return null;
    const mean = list.reduce((sum, share, i) => sum + share * (i + 1), 0) / total;
    return Math.sqrt(list.reduce((sum, share, i) => sum + share * (i + 1 - mean) ** 2, 0) / total);
  };
  const whole = spread(shares ?? []);
  const head = spread((shares ?? []).slice(0, top));
  return whole && head ? whole / head : null;
}

/** Letter grade from distance to the field average. Lower placement is better, so negative deltas are good. */
export function tierOf(delta) {
  if (delta <= -0.35) return 'S';
  if (delta <= -0.15) return 'A';
  if (delta <= 0.05) return 'B';
  if (delta <= 0.25) return 'C';
  return 'D';
}

/** The highest bracket a rating qualifies for, given [{percentile, mmr}] cut-offs. */
export function bracketForRating(rating, cutoffs) {
  if (!rating || !cutoffs?.length) return 100;
  const qualifying = cutoffs.filter(c => rating >= c.mmr).sort((a, b) => a.percentile - b.percentile);
  return qualifying[0]?.percentile ?? 100;
}
