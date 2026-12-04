// Reads the local snapshot and answers the questions the UI asks.
import fs from 'node:fs';
import path from 'node:path';
import { SNAPSHOT_DIR, BRACKETS, TRIBES } from './config.js';
import { bracketEstimates, lobbySize, rankOptions, spreadRatio, tierOf, topFinishes, tribeAdjustment, tribeSignalVariance, wmean } from './estimate.js';

/** Under this many games a row is shown but not ranked. */
export const MIN_RANKED_GAMES = 50;

const COMP_TRIBES = { beast: 20, dragon: 24, undead: 11, mech: 17, demon: 15, murloc: 14, elemental: 18, quilboar: 43, pirate: 23, aberration: 126, naga: 92 };
const RACE_TRIBES = { MURLOC: 14, DEMON: 15, MECHANICAL: 17, ELEMENTAL: 18, BEAST: 20, PIRATE: 23, DRAGON: 24, QUILBOAR: 43, UNDEAD: 11, NAGA: 92, ABERRATION: 126 };

const CORE_CARD = 3;
const SUPPORT_CARD = 1;
/** A comp is only named once a board holds at least one of its key cards and this much of it overall. */
const MIN_COMP_SCORE = 4;

export const ratingOf = tier => ({ S: 'Strong', A: 'Strong', B: 'Okay', C: 'Weak', D: 'Weak' })[tier] ?? 'Few games';

/** Under this many plays a minion's numbers are too noisy to put a word on. */
export const MIN_RATED_PLAYS = 100;
/** Spread of finishing places 1 to 8, for telling a real difference from noise. */
const PLACE_SD = 2.3;
export const PLAY_RATINGS = ['strong', 'good', 'average', 'below', 'weak', 'few'];

/**
 * One word for how players who played a minion finished against players who played another card on the same turn.
 * impact is their place difference, so below zero means they finished higher.
 */
export function playRating(impact, played) {
  if (impact == null || !(played >= MIN_RATED_PLAYS)) return 'few';
  const gained = -impact;
  // Under 0.07 places, or within two standard errors of nothing, the card makes no clear difference.
  if (Math.abs(gained) < Math.max(0.07, (2 * PLACE_SD) / Math.sqrt(played))) return 'average';
  if (gained >= 0.2) return 'strong';
  if (gained > 0) return 'good';
  return gained <= -0.2 ? 'weak' : 'below';
}

export const boardStats = board => (board ?? []).reduce((sum, m) => sum + m.atk + m.health, 0);

/** A few huge boards pull the average up, so a board somewhat under it is still normal. */
export function paceOf(yours, average) {
  if (!yours || !average) return null;
  const ratio = yours / average;
  if (ratio >= 1.15) return 'Ahead';
  return ratio >= 0.75 ? 'On pace' : 'Behind';
}

const humanize = id => id.replace(/_/g, ' ').replace(/(^|\s)\w/g, c => c.toUpperCase());
const bracketsUpTo = mmr => BRACKETS.slice(0, BRACKETS.indexOf(mmr) + 1);

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = { 'past-seven': 7, 'past-three': 3 };
/** A patch dated up to this long before our first game of a season is that season's own patch. */
const SEASON_PATCH_GRACE_MS = 2 * DAY_MS;

export class Store {
  constructor(dir = SNAPSHOT_DIR) {
    this.dir = dir;
    /** When our first game of the current season began (ISO), or null; the server points this at the game history. */
    this.seasonStartOf = () => null;
    this.reset();
  }

  reset() {
    this.cache = new Map();
    this.memo = new Map();
  }

  read(key) {
    if (!this.cache.has(key)) {
      let value = null;
      try {
        value = JSON.parse(fs.readFileSync(path.join(this.dir, `${key}.json`), 'utf8'));
      } catch {
        value = null;
      }
      if (value) this.cache.set(key, value);
      return value;
    }
    return this.cache.get(key);
  }

  get ready() {
    return !!this.read('cards') && !!this.read('heroes-solo-100-last-patch');
  }

  card(id) {
    return this.read('cards')?.cards[id] ?? null;
  }

  name(id, fallback = null) {
    return this.card(id)?.name ?? fallback ?? id;
  }

  /** Maps a cosmetic skin to the hero its stats are filed under. */
  baseHero(id) {
    if (!id) return id;
    return this.read('cards')?.skinToBase[id] ?? id.replace(/_SKIN_.*$/, '');
  }

  cutoffs() {
    return this.read(`heroes-solo-100-${this.period}`)?.cutoffs ?? [];
  }

  /** When the "this patch" stats begin, from Firestone's patch list, or null if it has not been downloaded. */
  statsSince() {
    return this.read('patches')?.statsSince ?? null;
  }

  /**
   * Which Firestone period every table reads: the longest one holding only this season's games. Early in a season
   * none does yet, so the last three days are used, which hold the most of it; `pure` is then false and `pureFrom`
   * says when the last day of the old season drops out. Without a known season start, "this patch" is used.
   */
  seasonPeriod() {
    const seasonStart = this.seasonStartOf();
    const start = Date.parse(seasonStart ?? '');
    if (!Number.isFinite(start)) return { period: 'last-patch', pure: true, since: this.statsSince(), seasonStart: null };
    const since = Date.parse(this.statsSince() ?? '');
    // Firestone dates a patch from its release, a little before anyone's first game on it.
    if (since >= start - SEASON_PATCH_GRACE_MS) return { period: 'last-patch', pure: true, since: this.statsSince(), seasonStart };
    // A "past N days" file covers the N days before it was built. Card stats are built once a day and hero stats more
    // often, so the oldest of a period's files decides where its window starts.
    const windowStart = period => {
      const built = ['heroes-solo-100', 'minions-100', 'comps'].map(kind => Date.parse(this.read(`${kind}-${period}`)?.updated ?? ''));
      return built.every(Number.isFinite) ? Math.min(...built) - WINDOW_DAYS[period] * DAY_MS : null;
    };
    const from7 = windowStart('past-seven');
    if (from7 != null && from7 >= start) return { period: 'past-seven', pure: true, since: new Date(from7).toISOString(), seasonStart };
    // Firestone's 3-day hero files carry its 7-day board stats and combats won by turn, so those hold the old
    // season for four more days than the rest of the file.
    const boardsPureFrom = new Date(start + WINDOW_DAYS['past-seven'] * DAY_MS).toISOString();
    const from3 = windowStart('past-three');
    if (from3 != null && from3 >= start) return { period: 'past-three', pure: true, since: new Date(from3).toISOString(), seasonStart, boardsPureFrom };
    if (from3 == null) return { period: 'last-patch', pure: false, since: this.statsSince(), seasonStart };
    return { period: 'past-three', pure: false, since: new Date(from3).toISOString(), seasonStart, pureFrom: new Date(start + WINDOW_DAYS['past-three'] * DAY_MS).toISOString(), boardsPureFrom };
  }

  get period() {
    return this.seasonPeriod().period;
  }

  _memo(key, build) {
    if (!this.memo.has(key)) this.memo.set(key, build());
    return this.memo.get(key);
  }

  _heroFile(mode, mmr, period) {
    return this.read(`heroes-${mode}-${mmr}-${period}`);
  }

  heroes({ mmr = 100, period = this.period, mode = 'solo' }) {
    const file = this._heroFile(mode, mmr, period);
    if (!file) return null;
    return this._memo(`heroes:${mode}:${mmr}:${period}`, () => {
      const ranked = file.heroes.filter(h => h.games >= MIN_RANKED_GAMES);
      const mean = wmean(file.heroes, h => h.avg, h => h.games);
      const rows = file.heroes.map(h => {
        const delta = h.avg - mean;
        const places = h.places.map(p => Math.round(p * 10) / 10);
        return {
          id: h.id,
          name: this.name(h.id),
          games: h.games,
          pick: h.offered ? h.picked / h.offered : null,
          avg: h.avg,
          delta,
          places,
          top4: h.places.slice(0, 4).reduce((a, b) => a + b, 0),
          win: h.places[0],
          tier: h.games >= MIN_RANKED_GAMES ? tierOf(delta) : null,
        };
      }).sort((a, b) => (b.tier ? 1 : 0) - (a.tier ? 1 : 0) || a.avg - b.avg);
      return { updated: file.updated, games: file.games, mean, ranked: ranked.length, rows };
    });
  }

  _heroEstimates(mode, mmr, period) {
    return this._memo(`estimates:${mode}:${mmr}:${period}`, () => {
      const layers = bracketsUpTo(mmr)
        .map(b => this._heroFile(mode, b, period))
        .filter(Boolean)
        .map(file => new Map(file.heroes.map(h => [h.id, { avg: h.avg, n: h.games }])));
      return bracketEstimates(layers);
    });
  }

  _tribeModel(mode, mmr, period) {
    return this._memo(`tribe-model:${mode}:${mmr}:${period}`, () => {
      const heroes = this._heroFile(mode, mmr, period)?.heroes ?? [];
      // Lobby size comes from the full population: top brackets under-report games where a tribe was absent.
      const everyone = this._heroFile(mode, 100, period)?.heroes ?? heroes;
      return { signal: tribeSignalVariance(heroes), lobby: lobbySize(everyone) };
    });
  }

  /**
   * A hero's row in the requested bracket or, when that bracket has too few games (the source
   * drops rarely played heroes from high brackets altogether), the nearest wider one that does.
   */
  _heroAtOrWider(id, { mode, mmr, period }) {
    let widest = null;
    for (const bracket of bracketsUpTo(mmr).reverse()) {
      const hero = this._heroFile(mode, bracket, period)?.heroes.find(h => h.id === id);
      if (!hero) continue;
      widest = { hero, mmr: bracket };
      if (hero.games >= MIN_RANKED_GAMES) break;
    }
    return widest;
  }

  tribesInData() {
    const heroes = this.read(`heroes-solo-100-${this.period}`)?.heroes ?? [];
    const ids = new Set(heroes.flatMap(h => h.tribes.map(t => t.tribe)));
    return [...ids].map(id => ({ id, name: TRIBES[id] ?? `Tribe ${id}` })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** One hero's numbers for the pick screen, including the lobby's tribes when they are known. */
  heroOption(rawId, { mmr, period, mode }, lobby) {
    const id = this.baseHero(rawId);
    const file = this._heroFile(mode, mmr, period);
    const hero = this._heroAtOrWider(id, { mode, mmr, period })?.hero;
    const estimate = this._heroEstimates(mode, mmr, period).get(id);
    const games = file?.heroes.find(h => h.id === id)?.games ?? 0;
    const out = { id, name: this.name(id), games, est: null, se: null, tribeShift: 0, top4: null, win: null, places: null, pick: null };
    if (hero) {
      out.places = hero.places.map(p => Math.round(p * 10) / 10);
      out.top4 = hero.places.slice(0, 4).reduce((a, b) => a + b, 0);
      out.win = hero.places[0];
      out.pick = hero.offered ? hero.picked / hero.offered : null;
    }
    if (estimate) {
      const { signal, lobby: size } = this._tribeModel(mode, mmr, period);
      const adjust = hero ? tribeAdjustment(hero, lobby, signal, size) : { shift: 0, variance: 0, parts: [] };
      out.est = estimate.est + adjust.shift;
      out.se = Math.sqrt(estimate.se ** 2 + adjust.variance);
      out.tribeShift = adjust.shift;
      out.tribeParts = adjust.parts.map(p => ({ ...p, name: TRIBES[p.tribe] ?? `Tribe ${p.tribe}` }));
    }
    const delta = out.est != null ? out.est - (file ? this.heroes({ mmr, period, mode }).mean : out.est) : null;
    out.delta = delta;
    out.tier = delta != null && out.games >= MIN_RANKED_GAMES ? tierOf(delta) : null;
    out.tip = this.currentTips(this.read('guides-heroes')?.[id])[0] ?? null;
    return out;
  }

  rankHeroes(rawIds, opts, lobby) {
    return rankOptions(rawIds.map(id => this.heroOption(id, opts, lobby)));
  }

  /** The hero whose Hero Power this is, for Sir Finley's offer of other heroes' powers. Null for a power no hero starts with. */
  heroForPower(powerId) {
    const dbf = this.card(powerId)?.dbf;
    if (dbf == null) return null;
    const owners = this._memo('power-owners', () => {
      const map = new Map();
      for (const c of Object.values(this.read('cards')?.cards ?? {})) if (c.hero && c.heroPowerDbf && !map.has(c.heroPowerDbf)) map.set(c.heroPowerDbf, c.id);
      return map;
    });
    return owners.get(dbf) ?? null;
  }

  /**
   * Sir Finley's offer, ranked by how each power's own hero does: the hero's expected place, top 4 and tier stand in
   * for the power, since there are no stats for Finley with a borrowed power.
   */
  rankPowers(powerIds, opts, lobby) {
    return rankOptions(powerIds.map(powerId => {
      const heroId = this.heroForPower(powerId);
      const row = heroId ? this.heroOption(heroId, opts, lobby) : { est: null, se: null, games: 0, tier: null, top4: null, win: null, pick: null };
      return { ...row, id: powerId, name: this.name(powerId), heroId, hero: heroId ? this.name(heroId) : null };
    }));
  }

  heroDetail(rawId, opts) {
    const id = this.baseHero(rawId);
    const found = this._heroAtOrWider(id, opts);
    if (!found) return null;
    const { hero, mmr: bracketUsed } = found;
    const row = this.heroes({ ...opts, mmr: bracketUsed }).rows.find(r => r.id === id);
    const card = this.card(id);
    const power = card?.heroPowerDbf ? Object.values(this.read('cards').cards).find(c => c.dbf === card.heroPowerDbf) : null;
    return {
      ...row,
      bracketUsed,
      power: power ? { name: power.name, text: power.text } : null,
      warband: hero.warband,
      combat: hero.combat,
      tribes: hero.tribes
        .map(t => ({ tribe: t.tribe, name: TRIBES[t.tribe] ?? `Tribe ${t.tribe}`, n: t.n, nOff: t.nOff, on: t.on, off: t.off, effect: t.on - t.off }))
        .sort((a, b) => a.effect - b.effect),
      comps: this.compsForHero(id, opts.mmr),
      tips: this.currentTips(this.read('guides-heroes')?.[id]),
    };
  }

  /** What this hero's board usually adds up to on a given turn. Asked several times a second, so it avoids heroDetail. */
  boardAverage(rawId, opts, turn) {
    return this._heroAtOrWider(this.baseHero(rawId), opts)?.hero.warband?.find(([t]) => t === turn)?.[1] ?? null;
  }

  /**
   * `mmr` picks the bracket for the field-relative numbers; per-hero comp samples only exist across all brackets.
   *
   * A game only counts for a comp when its final board holds the comp's key cards. A comp built on tier 5 and 6
   * cards is therefore almost never named on the boards of players who went out early, and its plain average
   * flatters it, while a comp named from a tier 3 card takes its share of early exits. By the time four players
   * are left every comp has had time to come together, so comps are rated on where they finish in the top 4.
   * That leaves out how often a comp gets you there, which these files cannot show fairly.
   */
  comps({ mmr = 100 }) {
    const period = this.period;
    const file = this.read(`comps-${period}`);
    if (!file) return null;
    return this._memo(`comps:${period}:${mmr}`, () => {
      const brackets = bracketsUpTo(mmr);
      const layers = brackets.map(b => new Map(file.comps.map(c => [c.id, c.byMmr[b]]).filter(([, v]) => v)));
      const estimates = bracketEstimates(layers);
      const topLayers = brackets.map(b => new Map(file.comps.map(c => [c.id, topFinishes(c.places[b], c.byMmr[b]?.n)]).filter(([, v]) => v)));
      const topEstimates = bracketEstimates(topLayers);
      // Top-4 and 1st-place rates are steadied the same way: a thin bracket leans on the wider ones. A rate's spread
      // per game (p(1-p), up to 0.25) over its likely shift between brackets (~0.04) gives a pull close to PRIOR_GAMES.
      const rateLayers = share => brackets.map(b => new Map(file.comps
        .filter(c => c.places[b] && c.byMmr[b]?.n > 0)
        .map(c => [c.id, { avg: share(c.places[b]), n: c.byMmr[b].n }])));
      const top4Rates = bracketEstimates(rateLayers(p => p.slice(0, 4).reduce((a, b) => a + b, 0)));
      const firstRates = bracketEstimates(rateLayers(p => p[0]));
      const rate = (estimates, id) => {
        const est = estimates.get(id)?.est;
        return est == null ? null : Math.min(100, Math.max(0, est));
      };
      const guides = this.read('guides-comps') ?? {};
      const mean = wmean([...layers.at(-1).values()], r => r.avg, r => r.n);
      const topMean = wmean([...topLayers.at(-1).values()], r => r.avg, r => r.n);
      const field = new Array(8).fill(0);
      for (const c of file.comps) (c.places[mmr] ?? []).forEach((share, i) => { field[i] += share * (c.byMmr[mmr]?.n ?? 0); });
      // Places 1 to 4 spread about half as much as places 1 to 8, so a top-4 gap is scaled up to be graded like a whole-game one.
      const scale = spreadRatio(field);
      // Retired comps still count toward the field above, but are never offered.
      const rows = file.comps.filter(c => !this._retired(guides[c.id])).map(c => {
        const at = c.byMmr[mmr] ?? { n: 0, avg: null };
        const guide = guides[c.id];
        const prefix = c.id.split('_')[0];
        const topAvg = topEstimates.get(c.id)?.est ?? null;
        const delta = topAvg != null && topMean != null ? topAvg - topMean : null;
        const places = c.places[mmr] ?? null;
        return {
          id: c.id,
          name: guide?.name || humanize(c.id),
          tribe: COMP_TRIBES[prefix] ?? null,
          tribeName: COMP_TRIBES[prefix] ? TRIBES[COMP_TRIBES[prefix]] : 'Any tribe',
          games: at.n,
          avg: at.avg,
          est: estimates.get(c.id)?.est ?? null,
          topAvg,
          delta,
          tier: at.n >= MIN_RANKED_GAMES && delta != null && scale ? tierOf(scale * delta) : null,
          places: places?.map(p => Math.round(p * 10) / 10) ?? null,
          top4: places ? places.slice(0, 4).reduce((a, b) => a + b, 0) : null,
          win: places?.[0] ?? null,
          top4Est: rate(top4Rates, c.id),
          winEst: rate(firstRates, c.id),
          difficulty: guide?.difficulty ?? null,
          core: c.core.filter(m => !this.leftGame(m.id)).map(m => ({ ...m, name: this.name(m.id), text: this.card(m.id)?.text ?? '' })),
          guideCards: this._guideCards(c.id).filter(x => x.status === 'CORE').map(x => ({ id: x.id, name: x.name, text: this.card(x.id)?.text ?? '' })),
          tips: this.currentTips(guide?.tips),
          bestHeroes: c.heroes
            .filter(h => h.n >= 20)
            .sort((a, b) => a.avg - b.avg)
            .slice(0, 6)
            .map(h => ({ id: h.id, name: this.name(this.baseHero(h.id)), n: h.n, avg: h.avg })),
        };
      }).sort((a, b) => (b.tier ? 1 : 0) - (a.tier ? 1 : 0) || (a.topAvg ?? 9) - (b.topAvg ?? 9) || (a.avg ?? 9) - (b.avg ?? 9));
      return { updated: file.updated, games: file.games, mean, topMean, scale, rows };
    });
  }

  baseMinion(id) {
    return this.read('cards')?.goldToBase[id] ?? id.replace(/_G$/, '');
  }

  /**
   * Tribes proven to be in this game by what Bob has offered. A minion with two tribes
   * proves nothing, because it appears when either one of them is in the lobby.
   */
  lobbyFromShop(cardIds) {
    const tribes = new Set();
    for (const raw of cardIds ?? []) {
      const card = this.card(this.baseMinion(raw));
      if (!card?.pool) continue;
      const races = (card.races ?? []).filter(r => r !== 'ALL');
      if (races.length === 1 && RACE_TRIBES[races[0]]) tribes.add(RACE_TRIBES[races[0]]);
    }
    return tribes;
  }

  /**
   * The cards a comp's guide names, as their non-golden versions. Guides are written by hand and lag
   * behind patches, so minions that have left the game are dropped here, for everything that reads them.
   */
  _guideCards(compId) {
    return this._memo(`guide-cards:${compId}`, () => (this.read('guides-comps')?.[compId]?.cards ?? [])
      .map(card => ({ ...card, id: this.baseMinion(card.id) }))
      .filter(card => {
        const known = this.card(card.id);
        return known && (known.type !== 'MINION' || known.pool);
      }));
  }

  _everPooled() {
    return this._memo('ever-pooled', () => new Set(this.read('pool-history')?.ids ?? []));
  }

  /**
   * A minion that was in the shop pool in an earlier season and is not now. Tokens were never in the pool, so
   * they are not caught by this.
   */
  leftGame(id) {
    const base = this.baseMinion(id);
    const card = this.card(base);
    return !!card && card.type === 'MINION' && !card.pool && this._everPooled().has(base);
  }

  /**
   * Guide tips that name a minion no longer in the game were written for an older game, so they are left out.
   * A name that a current card still carries does not count.
   */
  currentTips(tips) {
    const gone = this._memo('left-names', () => {
      const current = new Set(Object.values(this.read('cards')?.cards ?? {}).filter(c => c.pool).map(c => c.name.toLowerCase()));
      const names = [...new Set([...this._everPooled()].filter(id => this.leftGame(id)).map(id => this.name(id)))]
        .filter(name => !current.has(name.toLowerCase()));
      if (!names.length) return null;
      const escaped = names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      return new RegExp(`(?<![\\w'])(${escaped.join('|')})(?![\\w'])`, 'i');
    });
    return gone ? (tips ?? []).filter(t => !gone.test(`${t.text ?? ''} ${t.when ?? ''}`)) : (tips ?? []);
  }

  /**
   * A comp that has left the game: its guide row is marked retired, or half or more of the minions the guide
   * calls key cards have left the minion pool. Firestone's stats keep listing such a comp until its patch rolls over.
   */
  _retired(guide) {
    if (!guide) return false;
    if (guide.retired) return true;
    const key = (guide.cards ?? [])
      .filter(c => c.status === 'CORE')
      .map(c => this.card(this.baseMinion(c.id)))
      .filter(card => card?.type === 'MINION');
    return key.length > 0 && key.filter(card => card.pool).length * 2 <= key.length;
  }

  _compCards(row) {
    return this._memo(`comp-cards:${row.id}`, () => {
      const weights = new Map();
      for (const card of this._guideCards(row.id)) {
        if (card.status === 'CORE') weights.set(card.id, CORE_CARD);
        else if (card.status === 'ADDON') weights.set(card.id, SUPPORT_CARD);
      }
      if (!weights.size) for (const m of row.core) weights.set(m.id, m.share >= 0.5 ? CORE_CARD : SUPPORT_CARD);
      return weights;
    });
  }

  /** Works out which comp a board is heading for, how good that comp is, and which key cards are still missing. */
  identifyComp(board, mmr, lobby = null) {
    const table = this.comps({ mmr });
    if (!table || !board?.length) return null;
    const onBoard = new Set(board.map(m => this.baseMinion(m.cardId)));
    let best = null;
    for (const row of table.rows) {
      if (lobby?.size && row.tribe != null && !lobby.has(row.tribe)) continue;
      let score = 0;
      let core = 0;
      for (const [id, weight] of this._compCards(row)) {
        if (!onBoard.has(id)) continue;
        score += weight;
        if (weight === CORE_CARD) core++;
      }
      if (!best || score > best.score || (score === best.score && core > best.core)) best = { row, score, core };
    }
    if (!best || !best.core || best.score < MIN_COMP_SCORE) return null;
    const keyCards = [...this._compCards(best.row)].filter(([, weight]) => weight === CORE_CARD).map(([id]) => id);
    const missing = keyCards.filter(id => !onBoard.has(id)).slice(0, 3).map(id => ({ id, name: this.name(id) }));
    return {
      id: best.row.id,
      name: best.row.name,
      tier: best.row.tier,
      rating: ratingOf(best.row.tier),
      avg: best.row.avg,
      need: missing.map(card => card.name),
      needCards: missing,
      have: best.core,
      total: keyCards.length,
      clear: best.core >= 2,
    };
  }

  /**
   * Cards Bob is selling right now that are worth stopping for: pieces your comp is missing or, before
   * you have a comp, key cards of your hero's strongest comps. Cards already on your board are left out.
   */
  shopPicks(shop, board, current, heroComps, mmr) {
    const table = this.comps({ mmr });
    if (!table || !shop?.length) return [];
    const selling = new Set(shop.map(id => this.baseMinion(id)));
    const owned = new Set((board ?? []).map(m => this.baseMinion(m.cardId)));
    const picks = new Map();
    const collect = (compId, keyOnly) => {
      const row = table.rows.find(r => r.id === compId);
      if (!row) return;
      for (const [id, weight] of this._compCards(row)) {
        const key = weight === CORE_CARD;
        if (!selling.has(id) || owned.has(id) || picks.has(id) || (keyOnly && !key)) continue;
        picks.set(id, { id, name: this.name(id), comp: row.name, key, forCurrent: compId === current?.id });
      }
    };
    if (current) collect(current.id, false);
    else (heroComps ?? []).filter(c => c.rating === 'Strong').slice(0, 3).forEach(c => collect(c.id, true));
    return [...picks.values()].sort((a, b) => b.key - a.key).slice(0, 2);
  }

  /**
   * Every minion Bob is selling, with the comps in this lobby it belongs to. A key card is a core card of your comp
   * or, before you have one, of your hero's strongest comps: the same cards the gold shop alert looks for.
   * @param row from the live state's shopRow, Bob's spell included, because it takes a place in the row
   */
  tavernRow(row, board, current, heroComps, mmr, lobby = null) {
    const table = this.comps({ mmr });
    if (!table || !row?.length) return null;
    const guides = this.read('guides-comps') ?? {};
    const order = { S: 0, A: 1, B: 2, C: 3, D: 4 };
    const comps = table.rows
      .filter(r => r.avg != null && (!lobby?.size || r.tribe == null || lobby.has(r.tribe)))
      .map(r => ({ row: r, tier: r.tier ?? guides[r.id]?.power ?? null }));
    const keyComps = current ? [current.id] : (heroComps ?? []).filter(c => c.rating === 'Strong').slice(0, 3).map(c => c.id);
    const owned = new Set((board ?? []).map(m => this.baseMinion(m.cardId)));
    const impact = this._memo(`impact:${this.period}:${mmr}`, () => new Map((this.minions({ mmr })?.rows ?? []).filter(m => m.played >= 500).map(m => [m.id, m.impact])));

    const minions = row.filter(item => !item.spell).map(({ cardId, slot }) => {
      const id = this.baseMinion(cardId);
      const builds = comps
        .filter(({ row: r }) => this._compCards(r).has(id))
        .map(({ row: r, tier }) => ({ id: r.id, name: r.name, tier, core: this._compCards(r).get(id) === CORE_CARD, yours: r.id === current?.id }))
        .sort((a, b) => b.yours - a.yours || b.core - a.core || (order[a.tier] ?? 5) - (order[b.tier] ?? 5));
      const key = builds.find(b => b.core && keyComps.includes(b.id)) ?? null;
      return {
        id,
        name: this.name(id),
        slot,
        tier: this.card(id)?.tier ?? null,
        key: key?.name ?? null,
        core: builds.filter(b => b.core).length,
        fits: builds.length,
        builds: builds.slice(0, 5).map(({ id: _, ...b }) => b),
        owned: owned.has(id),
        impact: impact.get(id) ?? null,
      };
    });
    return { size: row.length, minions };
  }

  /** Every comp possible in this lobby with its full guide, strongest tier first. */
  compGuides(mmr, lobby = null) {
    const table = this.comps({ mmr });
    if (!table) return [];
    const guides = this.read('guides-comps') ?? {};
    const files = this.read(`comps-${this.period}`)?.comps ?? [];
    const order = { S: 0, A: 1, B: 2, C: 3, D: 4 };
    // The table is already in rating order, so within a tier that order is kept.
    return table.rows
      .filter(r => r.avg != null && (!lobby?.size || r.tribe == null || lobby.has(r.tribe)))
      .map((r, rank) => {
        const guide = guides[r.id];
        const cards = status => this._guideCards(r.id).filter(c => c.status === status).map(c => ({ id: c.id, name: c.name }));
        const tip = r.tips[0] ?? null;
        return {
          id: r.id,
          rank,
          name: r.name,
          tribeName: r.tribeName,
          tier: r.tier ?? guide?.power ?? null, // too few games in this bracket: fall back on the guide writers' grade
          avg: r.avg,
          games: r.games,
          top4: r.top4Est, // percent of games in the top 4, steadied
          first: r.winEst, // percent of games won outright, steadied
          difficulty: r.difficulty,
          howTo: tip?.text ?? null,
          when: tip?.when ?? null,
          date: tip?.date ?? null,
          core: cards('CORE'),
          addon: cards('ADDON').slice(0, 10),
          // Boards from before a season change can hold minions that have since left; they are not examples any more.
          examples: (files.find(c => c.id === r.id)?.examples ?? []).filter(example => !example.board.some(m => this.leftGame(m.id))).map(example => ({
            hero: this.name(this.baseHero(example.hero)),
            mmr: example.mmr,
            turn: example.turn,
            board: example.board.map(m => ({ ...m, name: this.name(m.id) })),
          })),
        };
      })
      .sort((a, b) => (order[a.tier] ?? 5) - (order[b.tier] ?? 5) || a.rank - b.rank)
      .map(({ rank: _, ...guide }) => guide);
  }

  tipsFor(id, kind) {
    return this.currentTips(this.read(kind === 'hero' ? 'guides-heroes' : 'guides-trinkets')?.[id]);
  }

  /** Comps of the tribes a trinket is built around. A trinket with no tribe suits anything, so it gets the lobby's best comps. */
  compsForTrinket(trinketId, mmr, lobby = null) {
    const tribes = (this.card(trinketId)?.assoc ?? []).map(r => RACE_TRIBES[r]).filter(Boolean);
    const table = this.comps({ mmr });
    if (!table || (!tribes.length && !lobby?.size)) return [];
    // The table is already best-rated first.
    return table.rows
      .filter(r => r.avg != null && (!tribes.length || tribes.includes(r.tribe)) && (!lobby?.size || r.tribe == null || lobby.has(r.tribe)))
      .slice(0, 3)
      .map(r => ({
        id: r.id,
        name: r.name,
        tribeName: r.tribeName,
        n: r.games,
        est: r.avg,
        rating: ratingOf(r.tier),
        core: r.guideCards.length ? r.guideCards.slice(0, 4).map(c => c.name) : r.core.slice(0, 4).map(c => c.name),
        when: r.tips[0]?.when ?? null,
      }));
  }

  /**
   * Comps this hero does best with: how the comp rates (see comps()), plus how much better or worse this hero
   * does on it than everyone else on it, steadied toward no difference when the hero has few games there.
   */
  compsForHero(heroId, mmr, lobby = null) {
    const file = this.read(`comps-${this.period}`);
    const table = this.comps({ mmr });
    if (!file || !table) return [];
    const WEIGHT = 40;
    const results = [];
    for (const comp of file.comps) {
      const hero = comp.heroes.find(h => this.baseHero(h.id) === heroId);
      if (!hero) continue;
      const row = table.rows.find(r => r.id === comp.id);
      if (!row || row.avg == null) continue;
      if (lobby?.size && row.tribe != null && !lobby.has(row.tribe)) continue;
      // A hero's result on a comp only exists across all brackets, so it is compared with everyone's there too.
      // Both share the same early exits the comp's name misses, so the difference between them is fair.
      const compOverall = comp.byMmr[100]?.avg ?? row.avg;
      const fit = (hero.n * (hero.avg - compOverall)) / (hero.n + WEIGHT);
      const score = row.delta != null && table.scale ? table.scale * row.delta + fit : null;
      results.push({
        id: comp.id,
        name: row.name,
        tribeName: row.tribeName,
        n: hero.n,
        avg: hero.avg,
        est: compOverall + fit,
        rating: ratingOf(score != null ? tierOf(score) : null),
        score,
        core: row.guideCards.length ? row.guideCards.slice(0, 4).map(c => c.name) : row.core.slice(0, 4).map(c => c.name),
        coreCards: (row.guideCards.length ? row.guideCards : row.core).slice(0, 4).map(c => ({ id: c.id, name: c.name })),
        when: row.tips[0]?.when ?? null,
      });
    }
    return results.sort((a, b) => (a.score ?? 9) - (b.score ?? 9) || a.est - b.est).slice(0, 5);
  }

  trinkets({ mmr = 100, period = 'last-patch' }) {
    const file = this.read(`trinkets-${period}`);
    if (!file) return null;
    return this._memo(`trinkets:${mmr}:${period}`, () => {
      const kindOf = id => (this.card(id)?.school === 'GREATER_TRINKET' ? 'greater' : 'lesser');
      const models = {};
      for (const kind of ['lesser', 'greater']) {
        const group = file.trinkets.filter(t => kindOf(t.id) === kind);
        const layers = bracketsUpTo(mmr).map(b => new Map(group.map(t => [t.id, t.byMmr[b]]).filter(([, v]) => v)));
        models[kind] = { estimates: bracketEstimates(layers), mean: wmean([...layers.at(-1).values()], r => r.avg, r => r.n) };
      }
      const guides = this.read('guides-trinkets') ?? {};
      const rows = file.trinkets.map(t => {
        const at = t.byMmr[mmr] ?? { n: 0, avg: null, pick: null };
        const kind = kindOf(t.id);
        const delta = at.avg != null ? at.avg - models[kind].mean : null;
        const estimate = models[kind].estimates.get(t.id);
        const card = this.card(t.id);
        return {
          id: t.id,
          name: this.name(t.id),
          kind,
          text: card?.text ?? '',
          games: at.n,
          avg: at.avg,
          pick: at.pick ?? null,
          delta,
          est: estimate?.est ?? null,
          se: estimate?.se ?? null,
          tier: at.n >= MIN_RANKED_GAMES && delta != null ? tierOf(delta) : null,
          tip: guides[t.id]?.[0] ?? null,
        };
      }).sort((a, b) => (b.tier ? 1 : 0) - (a.tier ? 1 : 0) || (a.avg ?? 9) - (b.avg ?? 9));
      return { updated: file.updated, games: file.games, means: { lesser: models.lesser.mean, greater: models.greater.mean }, rows };
    });
  }

  rankTrinkets(options, { mmr, period }) {
    const table = this.trinkets({ mmr, period });
    return rankOptions(options.map(o => {
      const row = table?.rows.find(r => r.id === o.cardId);
      return row
        ? { ...row, name: row.name || o.name }
        : { id: o.cardId, name: o.name ?? this.name(o.cardId), text: this.card(o.cardId)?.text ?? '', est: null, se: null, games: 0, pick: null, tier: null, tip: null };
    }));
  }

  /**
   * Timewarped cards are sold only in the Timewarped Tavern, for Chronum. The card database passes on no flag for them,
   * but all 196 of Season 12's are named "Timewarped …", or "Power of …" for the ones that cast a Hero Power when bought.
   * Golden copies are left out: they come from tripling, not from the Tavern.
   */
  /** The season's Timewarped Tavern pool from HDT's card tags (see timewarppool.js), or null when it is unknown. */
  timewarpPool() {
    return this._memo('timewarp-pool', () => {
      const ids = this.read('timewarp-pool')?.ids;
      return ids?.length ? new Set(ids) : null;
    });
  }

  isTimewarped(id) {
    const card = this.card(id);
    if (!card || card.tier == null || card.duosOnly) return false;
    const pool = this.timewarpPool();
    if (pool) return pool.has(id);
    return !card.pool && (card.type === 'MINION' || card.type === 'BATTLEGROUND_SPELL')
      && /^(Timewarped |Power of )/.test(card.name ?? '') && !this.read('cards')?.goldToBase?.[id];
  }

  /**
   * Timewarped cards at a bracket, from the card stats: the average finish of players who played each one, steadied
   * across wider brackets as trinkets are. Each is tiered against the other Timewarped cards of its own tavern tier,
   * because the turn-6 visit sells tier 3 cards and the turn-9 visit tier 5 ones. Before Season 15 these cards were only
   * played when a hero handed them out, so those numbers come from a different game than the Tavern's.
   */
  timewarped({ mmr = 100 }) {
    const period = this.period;
    return this._memo(`timewarped:${period}:${mmr}`, () => {
      const files = bracketsUpTo(mmr).map(b => this.read(`minions-${b}-${period}`)).filter(Boolean);
      const target = files.at(-1);
      if (!target) return null;
      const warped = files.map(file => file.minions.filter(m => m.avg != null && m.played > 0 && this.isTimewarped(m.id)));
      const tavernTier = id => this.card(id)?.tier ?? null;
      const own = new Map(warped.at(-1).map(m => [m.id, m]));
      const rows = [];
      for (const group of new Set(warped.flat().map(m => tavernTier(m.id)))) {
        const layers = warped.map(list => new Map(list.filter(m => tavernTier(m.id) === group).map(m => [m.id, { avg: m.avg, n: m.played }])));
        const estimates = bracketEstimates(layers);
        const mean = wmean([...layers.at(-1).values()], r => r.avg, r => r.n);
        for (const [id, estimate] of estimates) {
          const at = own.get(id);
          const delta = at && mean != null ? at.avg - mean : null;
          rows.push({
            id,
            name: this.name(id),
            text: this.card(id)?.text ?? '',
            races: this.card(id)?.races ?? [],
            tavernTier: group,
            games: at?.played ?? 0,
            avg: at?.avg ?? null,
            impact: at?.impact ?? null,
            delta,
            est: estimate.est,
            se: estimate.se,
            tier: (at?.played ?? 0) >= MIN_RANKED_GAMES && delta != null ? tierOf(delta) : null,
          });
        }
      }
      rows.sort((a, b) => a.tavernTier - b.tavernTier || (b.tier ? 1 : 0) - (a.tier ? 1 : 0) || (a.est ?? 9) - (b.est ?? 9));
      return { updated: target.updated, games: target.games, rows };
    });
  }

  /** The Timewarped Tavern's stock, best first. A card with no plays yet comes last. */
  rankTimewarped(options, { mmr }) {
    const table = this.timewarped({ mmr });
    return rankOptions(options.map(o => {
      const row = table?.rows.find(r => r.id === o.cardId);
      if (row) return { ...row, name: row.name || o.name };
      const card = this.card(o.cardId);
      return { id: o.cardId, name: o.name ?? this.name(o.cardId), text: card?.text ?? '', tavernTier: card?.tier ?? null, games: 0, avg: null, impact: null, delta: null, est: null, se: null, tier: null };
    }));
  }

  minions({ mmr = 100 }) {
    const period = this.period;
    const file = this.read(`minions-${mmr}-${period}`);
    if (!file) return null;
    return this._memo(`minions:${period}:${mmr}`, () => ({
      updated: file.updated,
      games: file.games,
      rows: file.minions
        .map(m => {
          const card = this.card(m.id);
          // Duos-only minions turn up in these solo stats a handful of times, with meaningless numbers.
          return card?.type === 'MINION' && card.pool && !card.duosOnly
            ? { id: m.id, name: card.name, tier: card.tier, races: card.races ?? [], text: card.text, played: m.played, avg: m.avg, impact: m.impact, rating: playRating(m.impact, m.played) }
            : null;
        })
        .filter(Boolean)
        .sort((a, b) => PLAY_RATINGS.indexOf(a.rating) - PLAY_RATINGS.indexOf(b.rating) || (a.impact ?? 9) - (b.impact ?? 9)),
    }));
  }
}
