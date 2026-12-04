// Arena advice: which offered card to draft, judged on its win rate and on the mana curve the deck still needs,
// and which starting cards to keep. Every number comes from Firestone's public Arena stats for the current patch.

export const CLASSES = ['deathknight', 'demonhunter', 'druid', 'hunter', 'mage', 'paladin', 'priest', 'rogue', 'shaman', 'warlock', 'warrior'];
export const ARENA_MODES = ['arena', 'arena-underground'];
export const DECK_SIZE = 30;

/** Hearthstone's own draft screen groups the curve as 0 to 6 and 7+. */
export const CURVE_BUCKETS = 8;
export const bucketOf = cost => Math.max(0, Math.min(CURVE_BUCKETS - 1, cost ?? 0));

/** Below this many games a class's own numbers for a card give way to the numbers across all classes. */
const CLASS_MIN_DRAWN = 200;
/** Win rates from few games are pulled toward the class average; this many games count as half evidence. */
const PRIOR_GAMES = 300;
const PRIOR_MULLIGAN = 150;
/** Gaps smaller than this, in win-rate points, are within what chance and the curve guess could produce. */
export const CLOSE_PICK = 0.75;
/** A starting card this many points better than it does on average in the deck is a keep; this much worse, a toss. */
const KEEP_EDGE = 0.75;

/** A curve bonus never outweighs a gap in card quality bigger than this, in win-rate points. */
export const CURVE_CAP = 2;
/** Win-rate points per card a cost is short of (or over) where winning decks are: from the first pick to the last. */
const CURVE_WEIGHT_FIRST = 0.4;
const CURVE_WEIGHT_LAST = 1.6;

// ---------------------------------------------------------------------------------------------------------------
// Deck codes

function readVarint(bytes, at) {
  let value = 0;
  let shift = 0;
  for (;;) {
    const byte = bytes[at.i++];
    if (byte === undefined) throw new Error('truncated deck code');
    value += (byte & 0x7f) * 2 ** shift;
    if (!(byte & 0x80)) return value;
    shift += 7;
  }
}

/** Reads a Hearthstone deck code into card dbf ids, one entry per copy. */
export function decodeDeck(code) {
  const bytes = Buffer.from(code, 'base64');
  const at = { i: 0 };
  if (bytes[at.i++] !== 0) throw new Error('not a deck code');
  readVarint(bytes, at); // version
  readVarint(bytes, at); // format
  const heroes = readVarint(bytes, at);
  for (let i = 0; i < heroes; i++) readVarint(bytes, at);
  const cards = [];
  for (const copies of [1, 2]) {
    const count = readVarint(bytes, at);
    for (let i = 0; i < count; i++) {
      const dbf = readVarint(bytes, at);
      for (let c = 0; c < copies; c++) cards.push(dbf);
    }
  }
  if (at.i < bytes.length) {
    const count = readVarint(bytes, at);
    for (let i = 0; i < count; i++) {
      const dbf = readVarint(bytes, at);
      const copies = readVarint(bytes, at);
      for (let c = 0; c < copies; c++) cards.push(dbf);
    }
  }
  return cards;
}

/** How many cards of each cost a deck holds. */
export function curveOf(costs) {
  const curve = new Array(CURVE_BUCKETS).fill(0);
  for (const cost of costs) curve[bucketOf(cost)]++;
  return curve;
}

/**
 * The curve winning decks end up with, per class, scaled to a 30-card deck. Runs are weighted by their wins, so
 * a 12-win deck counts twelve times as much as a 1-win deck; decks that won nothing say nothing about what works.
 * @param {{ playerClass: string, decklist: string, wins: number }[]} runs
 * @param {Map<number, number>} costByDbf
 */
export function targetCurves(runs, costByDbf) {
  const sums = new Map();
  const add = (key, curve, weight) => {
    const entry = sums.get(key) ?? { curve: new Array(CURVE_BUCKETS).fill(0), weight: 0, decks: 0 };
    for (let b = 0; b < CURVE_BUCKETS; b++) entry.curve[b] += curve[b] * weight;
    entry.weight += weight;
    entry.decks++;
    sums.set(key, entry);
  };
  for (const run of runs) {
    if (!(run.wins > 0) || !run.decklist) continue;
    let dbfs;
    try {
      dbfs = decodeDeck(run.decklist);
    } catch {
      continue;
    }
    const costs = dbfs.map(dbf => costByDbf.get(dbf)).filter(cost => cost != null);
    if (costs.length < 20) continue;
    const curve = curveOf(costs).map(n => (n * DECK_SIZE) / costs.length);
    add(run.playerClass?.toLowerCase(), curve, run.wins);
    add('all', curve, run.wins);
  }
  const out = {};
  const all = sums.get('all');
  for (const [key, entry] of sums) {
    // A class with few decks leans on the curve every class shares.
    const own = Math.min(1, entry.decks / 60);
    out[key] = {
      decks: entry.decks,
      curve: entry.curve.map((sum, b) => +(own * (sum / entry.weight) + (1 - own) * (all ? all.curve[b] / all.weight : 0)).toFixed(2)),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Win rates

const rate = ([games, wins]) => (games > 0 ? wins / games : null);

/** Pulls a rate from few games toward the baseline. */
const shrink = (value, games, baseline, prior) => (value == null ? baseline : (value * games + baseline * prior) / (games + prior));

/** The class's numbers for a card when there are enough of them, otherwise the numbers across all classes. */
function statForId(id, classStats, globalStats) {
  const own = classStats?.cards?.[id];
  if (own && own.dr[0] >= CLASS_MIN_DRAWN) return { stat: own, source: 'class' };
  const global = globalStats?.cards?.[id];
  if (global) return { stat: global, source: 'global' };
  return own ? { stat: own, source: 'class' } : null;
}

const namesakes = new WeakMap();

/**
 * A card's numbers, under whichever of its ids Firestone files them. A card reprinted in the Core set has several
 * ids, and the game logs one (CORE_SW_066) while the stats use another (SW_066), so other ids with the same name,
 * cost and type are tried.
 */
function statFor(id, classStats, globalStats, cards) {
  const direct = statForId(id, classStats, globalStats);
  if (direct || !cards) return direct;
  const card = cards.get(id);
  if (!card) return null;
  let index = namesakes.get(cards);
  if (!index) {
    index = new Map();
    for (const [otherId, other] of cards) {
      const key = `${other.name}|${other.cost}|${other.type}`;
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(otherId);
    }
    namesakes.set(cards, index);
  }
  let best = null;
  for (const otherId of index.get(`${card.name}|${card.cost}|${card.type}`) ?? []) {
    if (otherId === id) continue;
    const found = statForId(otherId, classStats, globalStats);
    if (found && (!best || found.stat.dr[0] > best.stat.dr[0])) best = found;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// Draft picks

/**
 * How much a card of this cost would help the curve right now, in win-rate points. A cost bucket that is short of
 * where winning decks are at this point of the draft gets a bonus; one already over gets a penalty. Late in the
 * draft there are fewer picks left to fix a gap, so the curve counts for more.
 */
export function curveBonus(cost, deckCurve, target, picksMade) {
  if (!target) return 0;
  const bucket = bucketOf(cost);
  const progress = Math.min(1, (picksMade + 1) / DECK_SIZE);
  const due = target[bucket] * progress;
  const short = due - (deckCurve[bucket] ?? 0);
  const weight = CURVE_WEIGHT_FIRST + (CURVE_WEIGHT_LAST - CURVE_WEIGHT_FIRST) * progress;
  return Math.max(-CURVE_CAP, Math.min(CURVE_CAP, short * weight));
}

/** What the curve says about a card, in a few words, or null when it hardly matters. */
export function curveNote(cost, deckCurve, target, picksMade) {
  if (!target) return null;
  const bucket = bucketOf(cost);
  const label = bucket === CURVE_BUCKETS - 1 ? '7+ drops' : `${bucket}-drops`;
  const progress = Math.min(1, (picksMade + 1) / DECK_SIZE);
  const due = target[bucket] * progress;
  const have = deckCurve[bucket] ?? 0;
  if (due - have >= 0.8) return `Needs ${label}`;
  if (have - due >= 0.8) return `Plenty of ${label}`;
  return null;
}

/**
 * Ranks the offered cards. Each card's value is how much more often decks win once they draw it than the class
 * wins on average, plus what it does for the curve.
 * @param {{ id: string, slot: number }[]} options
 * @param {{ cards: Map<string, {name: string, cost: number}>, classStats, globalStats, classWinrate: number,
 *   deck: string[], target: number[] | null }} context
 */
export function rankPicks(options, { cards, classStats, globalStats, classWinrate, deck, target }) {
  const deckCurve = curveOf(deck.map(id => cards.get(id)?.cost ?? 0));
  const picksMade = deck.length;
  const rows = options.map(option => {
    const card = cards.get(option.id);
    const found = statFor(option.id, classStats, globalStats, cards);
    const drawn = found ? found.stat.dr[0] : 0;
    const drawnRate = found ? rate(found.stat.dr) : null;
    const deckRate = found ? rate(found.stat.dk) : null;
    const quality = drawnRate == null ? null : 100 * (shrink(drawnRate, drawn, classWinrate, PRIOR_GAMES) - classWinrate);
    const curve = curveBonus(card?.cost, deckCurve, target, picksMade);
    return {
      id: option.id,
      slot: option.slot,
      name: card?.name ?? option.id,
      cost: card?.cost ?? null,
      drawnWinrate: drawnRate == null ? null : 100 * drawnRate,
      deckWinrate: deckRate == null ? null : 100 * deckRate,
      quality,
      curve,
      score: quality == null ? null : quality + curve,
      games: drawn,
      source: found?.source ?? null,
      note: curveNote(card?.cost, deckCurve, target, picksMade),
    };
  });
  const scored = rows.filter(r => r.score != null).sort((a, b) => b.score - a.score);
  const best = scored[0]?.score;
  for (const row of rows) {
    if (row.score == null) row.verdict = 'unknown';
    else if (row === scored[0]) row.verdict = 'best';
    else row.verdict = best - row.score < CLOSE_PICK ? 'close' : 'weaker';
    row.gap = row.score == null || best == null ? null : best - row.score;
  }
  return [...scored, ...rows.filter(r => r.score == null)];
}

// ---------------------------------------------------------------------------------------------------------------
// The hero choice

/** How many of a class's best cards the hero choice names. */
export const STANDOUT_COUNT = 6;
/** Cards drawn fewer times than this are left out: rarely offered, or too few games to stand out reliably. */
const STANDOUT_MIN_DRAWN = 1000;

/**
 * A class's best cards to look out for in the draft: its own non-legendary cards, by how much more often decks
 * win once they draw them than the class does on average, the measure the draft badges use. Legendaries are
 * left out: they come in the first pick's Legendary groups, which get badges of their own.
 * @returns {{ id, name, cost, drawnWinrate, quality, games }[]} best first
 */
export function classStandouts(cls, { cards, classStats, classWinrate, count = STANDOUT_COUNT }) {
  const byName = new Map();
  for (const [id, stat] of Object.entries(classStats?.cards ?? {})) {
    const card = cards.get(id);
    if (!card || card.cls !== cls || !card.rarity || card.rarity === 'LEGENDARY' || card.type === 'HERO') continue;
    const drawn = stat.dr[0];
    if (drawn < STANDOUT_MIN_DRAWN) continue;
    // A Core reprint is filed under several ids; the one with the most games speaks for the card.
    if ((byName.get(card.name)?.games ?? -1) >= drawn) continue;
    const drawnRate = rate(stat.dr);
    byName.set(card.name, {
      id,
      name: card.name,
      cost: card.cost ?? null,
      drawnWinrate: 100 * drawnRate,
      quality: 100 * (shrink(drawnRate, drawn, classWinrate, PRIOR_GAMES) - classWinrate),
      games: drawn,
    });
  }
  return [...byName.values()].sort((a, b) => b.quality - a.quality).slice(0, count);
}

/** How many of the opponent's likely cards an Arena game lists. */
export const LIKELY_COUNT = 15;

/**
 * The cards an opponent of this class most likely brought: the class's own cards found in the most of its decks,
 * cheapest first. Neutral cards are left out, since every class runs them alike and they say nothing about this
 * opponent.
 * @returns {{ id, name, cost, rarity, share }[]} share: percent of the class's decks holding the card
 */
export function likelyCards(cls, { cards, classStats, classGames, count = LIKELY_COUNT }) {
  if (!classStats || !(classGames > 0)) return [];
  const byName = new Map();
  for (const [id, stat] of Object.entries(classStats.cards ?? {})) {
    const card = cards.get(id);
    if (!card || card.cls !== cls || !card.rarity || card.type === 'HERO') continue;
    const decks = stat.dk[0];
    // A Core reprint is filed under several ids; the one in the most decks speaks for the card.
    if ((byName.get(card.name)?.decks ?? -1) >= decks) continue;
    byName.set(card.name, { id, name: card.name, cost: card.cost ?? null, rarity: card.rarity, decks });
  }
  return [...byName.values()]
    .sort((a, b) => b.decks - a.decks)
    .slice(0, count)
    .map(({ decks, ...card }) => ({ ...card, share: Math.min(100, (100 * decks) / classGames) }))
    .sort((a, b) => (a.cost ?? 99) - (b.cost ?? 99) || b.share - a.share);
}

/** When a run ends, per Blizzard's announcement of the Underground: Arena after 5 wins or 2 losses, the Underground after 12 or 3. */
export const RUN_LIMITS = { arena: { wins: 5, losses: 2 }, 'arena-underground': { wins: 12, losses: 3 } };

/**
 * How many games a run lasts on average when each game is won with chance p. Every score short of both limits
 * is reached by some path and plays one game, so the expected length is the chance of reaching each such score.
 */
export function gamesPerRun(p, { wins, losses }) {
  let total = 0;
  let row = 1; // C(w + l, w) p^w q^l, built up one win at a time
  for (let w = 0; w < wins; w++) {
    let reach = row;
    for (let l = 0; l < losses; l++) {
      total += reach;
      reach *= ((w + l + 1) / (l + 1)) * (1 - p);
    }
    row *= p;
  }
  return total;
}

/**
 * Each class's share of Arena runs, in percent: its games divided by how long its runs last at its win rate.
 * Counting games would overcount strong classes, whose runs last longer, all the more in normal Arena, where a
 * good class often stops at 5 wins with a loss or none.
 * @param {{ [cls: string]: { games: number, wins: number } }} classes
 */
export function runShares(classes, limits = RUN_LIMITS.arena) {
  const runs = Object.fromEntries(Object.entries(classes).map(([cls, s]) =>
    [cls, s.games > 0 ? s.games / gamesPerRun(s.wins / s.games, limits) : 0]));
  const total = Object.values(runs).reduce((sum, n) => sum + n, 0);
  return Object.fromEntries(Object.keys(classes).map(cls => [cls, total > 0 ? (100 * runs[cls]) / total : null]));
}

// ---------------------------------------------------------------------------------------------------------------
// Redraft after a loss

/**
 * After a loss in the Underground, five new cards are drafted and the deck goes back to 30 from the 35: any mix of
 * new cards in and old cards out. This cuts the cards worth least, one at a time. A card is worth its win-rate edge
 * plus what it does for the curve, and the curve is recounted after every cut, so a second 2-drop is judged on a
 * curve already one 2-drop lighter.
 * @param {string[]} deck the deck before the redraft, one entry per copy; it is cut back to this size
 * @param {string[]} added the cards drafted after the loss
 * @returns {{ cuts: object[], kept: object[] }} cuts in the order made, worst first; `index` is each card's place
 *   in deck followed by added
 */
export function redraftCuts(deck, added, { cards, classStats, globalStats, classWinrate, target }) {
  // A deck known only by its distinct cards is short of 30, and the curve it is held to shrinks with it.
  const scale = deck.length / DECK_SIZE;
  const kept = [...deck.map(id => ({ id, isNew: false })), ...added.map(id => ({ id, isNew: true }))].map((entry, index) => {
    const card = cards.get(entry.id);
    const found = statFor(entry.id, classStats, globalStats, cards);
    const drawnRate = found ? rate(found.stat.dr) : null;
    const games = found ? found.stat.dr[0] : 0;
    return {
      ...entry,
      index,
      name: card?.name ?? entry.id,
      cost: card?.cost ?? null,
      drawnWinrate: drawnRate == null ? null : 100 * drawnRate,
      quality: drawnRate == null ? null : 100 * (shrink(drawnRate, games, classWinrate, PRIOR_GAMES) - classWinrate),
      games,
      source: found?.source ?? null,
    };
  });
  const value = () => {
    const curve = curveOf(kept.map(e => e.cost ?? 0));
    for (const e of kept) {
      const b = bucketOf(e.cost);
      const due = target ? target[b] * scale : 0;
      // What taking this card out would leave the curve short of (or still over) where winning decks end up.
      e.curve = target ? Math.max(-CURVE_CAP, Math.min(CURVE_CAP, (due - (curve[b] - 1)) * CURVE_WEIGHT_LAST)) : 0;
      e.value = (e.quality ?? 0) + e.curve;
      e.note = target ? curveCutNote(b, curve[b], due) : null;
    }
  };
  const cuts = [];
  while (kept.length > deck.length) {
    value();
    let worst = kept[0];
    for (const e of kept) if (e.value < worst.value || (e.value === worst.value && e.isNew && !worst.isNew)) worst = e;
    kept.splice(kept.indexOf(worst), 1);
    cuts.push({ ...worst });
  }
  value();
  return { cuts, kept: kept.sort((a, b) => a.value - b.value) };
}

function curveCutNote(bucket, have, due) {
  const label = bucket === CURVE_BUCKETS - 1 ? '7+ drops' : `${bucket}-drops`;
  if (have - due >= 0.8) return `${have} ${label}, winning decks run ${Math.round(due)}`;
  if (due - (have - 1) >= 0.8) return `Few ${label} to spare`;
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Mulligan

/**
 * Keep or toss for each starting card. A card is worth keeping when decks that start with it in hand win more
 * often than decks that merely hold it somewhere in the deck: that difference is what keeping it adds. Against a
 * known opponent class the matchup's own numbers are used, pulled toward the overall ones while they are few.
 * @param {string[]} hand card ids, left to right
 */
export function mulliganAdvice(hand, { cards, classStats, globalStats, opponentClass }) {
  return hand.map((id, slot) => {
    const card = cards.get(id);
    const found = statFor(id, classStats, globalStats, cards);
    if (!found) return { id, slot, name: card?.name ?? id, cost: card?.cost ?? null, verdict: 'unknown', impact: null, keptBy: null, games: 0 };
    const { stat } = found;
    const inDeck = rate([stat.n, stat.w]);
    const inHand = rate(stat.mh);
    let impact = inDeck == null || inHand == null ? null : 100 * (shrink(inHand, stat.mh[0], inDeck, PRIOR_MULLIGAN) - inDeck);
    let versus = false;
    const matchup = opponentClass ? stat.vs?.[opponentClass] : null;
    if (impact != null && matchup && matchup.mh[0] > 0 && matchup.n > 0) {
      const deckVs = rate([matchup.n, matchup.w]);
      const handVs = rate(matchup.mh);
      const vsImpact = 100 * (shrink(handVs, matchup.mh[0], deckVs, PRIOR_MULLIGAN) - deckVs);
      const weight = matchup.mh[0] / (matchup.mh[0] + PRIOR_MULLIGAN);
      impact = weight * vsImpact + (1 - weight) * impact;
      versus = weight >= 0.25;
    }
    const keptBy = stat.kp[0] > 0 ? (100 * stat.kp[1]) / stat.kp[0] : null;
    const verdict = impact == null ? 'unknown' : impact >= KEEP_EDGE ? 'keep' : impact <= -KEEP_EDGE ? 'toss' : 'either';
    return {
      id,
      slot,
      name: card?.name ?? id,
      cost: card?.cost ?? null,
      impact,
      keptBy,
      verdict,
      versus,
      games: stat.mh[0],
      source: found.source,
      handWinrate: inHand == null ? null : 100 * inHand,
      deckWinrate: inDeck == null ? null : 100 * inDeck,
    };
  });
}
