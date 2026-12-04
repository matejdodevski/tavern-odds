// Downloads the public stats files and keeps a trimmed copy on disk, so the app keeps working offline.
// Each file is only re-fetched once it is older than its cache lifetime, and then conditionally (ETag),
// which keeps the load on the source to a handful of small requests.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { SNAPSHOT_DIR, BRACKETS, PERIODS, MODES, findHdtDir } from './config.js';
import { syncTimewarpPool } from './timewarppool.js';
import { ARENA_MODES, targetCurves } from './arena.js';

const STATS = 'https://static.zerotoheroes.com/api/bgs';
export const ARENA_STATS = 'https://static.zerotoheroes.com/api/arena/stats';
const GUIDES = 'https://static.zerotoheroes.com/hearthstone/data/battlegrounds-strategies';
const PATCHES = 'https://static.zerotoheroes.com/hearthstone/data/patches.json';
const CARD_DB = 'https://api.hearthstonejson.com/v1/latest/enUS/cards.json';
const USER_AGENT = 'tavern-odds/1.0 (personal stats companion)';
const STATS_MAX_AGE_HOURS = 8; // matches the max-age the stats files are served with
const DAILY = 24;
const CONCURRENCY = 4;
const MANIFEST = path.join(SNAPSHOT_DIR, 'manifest.json');
const SNAPSHOT_FORMAT = 4; // bump when the trimmed files change shape or meaning

export const cleanText = text => {
  const plain = (text ?? '')
    .replace(/\[x\]/g, '')
    .replace(/<\/?[a-z]+>/gi, '')
    .replace(/[$#](?=\d)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // A card with a countdown has a second text for while it counts down, joined on by a digit:
  // "… (2 times per turn.)2After you cast …". The first is the one printed on the card.
  const twice = /^(.{12,}?[.!)])\d([A-Z].*)$/.exec(plain);
  return twice && twice[2].startsWith(twice[1].slice(0, 12)) ? twice[1] : plain;
};

const cleanTip = text => (text ?? '').replace(/\[\[(.*?)\]\]/g, '$1').trim();

function slimCards(raw) {
  const relevant = raw.filter(
    c => c.set === 'BATTLEGROUNDS' || c.isBattlegroundsPoolMinion || c.battlegroundsHero
      || c.battlegroundsSkinParentId || c.type === 'BATTLEGROUND_TRINKET' || c.techLevel,
  );
  const dbfToId = new Map(raw.map(c => [c.dbfId, c.id]));
  const skinToBase = {};
  const goldToBase = {};
  const cards = {};
  for (const c of relevant) {
    if (c.battlegroundsSkinParentId) {
      const base = dbfToId.get(c.battlegroundsSkinParentId);
      if (base) skinToBase[c.id] = base;
      continue; // skins share everything with the base hero
    }
    if (c.battlegroundsPremiumDbfId) {
      const gold = dbfToId.get(c.battlegroundsPremiumDbfId);
      if (gold) goldToBase[gold] = c.id;
    }
    cards[c.id] = {
      id: c.id,
      dbf: c.dbfId,
      name: c.name,
      text: cleanText(c.text),
      type: c.type,
      tier: c.techLevel ?? null,
      races: c.races ?? null,
      assoc: c.battlegroundsAssociatedRaces ?? null,
      school: c.spellSchool ?? null,
      hero: !!c.battlegroundsHero,
      pool: !!c.isBattlegroundsPoolMinion,
      heroPowerDbf: c.heroPowerDbfId ?? null,
      duosOnly: !!c.isBattlegroundsDuosExclusive,
    };
  }
  return { cards, skinToBase, goldToBase };
}

const placesFrom = dist => {
  const places = new Array(8).fill(0);
  for (const p of dist ?? []) if (p.rank >= 1 && p.rank <= 8) places[p.rank - 1] = p.percentage ?? 0;
  return places;
};

function slimHeroes(raw) {
  return {
    updated: raw.lastUpdateDate,
    games: raw.dataPoints,
    cutoffs: raw.mmrPercentiles ?? [],
    heroes: raw.heroStats.filter(h => h.dataPoints > 0).map(h => ({
      id: h.heroCardId,
      games: h.dataPoints,
      offered: h.totalOffered,
      picked: h.totalPicked,
      avg: h.averagePosition,
      sd: h.standardDeviation,
      places: placesFrom(h.placementDistribution),
      warband: (h.warbandStats ?? []).filter(x => x.averageStats != null).map(x => [x.turn, x.averageStats]),
      combat: (h.combatWinrate ?? []).filter(x => x.winrate != null).map(x => [x.turn, x.winrate]),
      tribes: (h.tribeStats ?? []).map(t => ({
        tribe: t.tribe,
        n: t.dataPoints,
        nOff: t.dataPointsOnMissingTribe,
        on: t.averagePosition,
        off: t.averagePositionWithoutTribe,
        ref: t.refAveragePosition,
      })),
    })),
  };
}

const byMmr = (placements, picks) => {
  const out = {};
  for (const p of placements ?? []) out[p.mmr] = { n: p.dataPoints, avg: p.placement };
  for (const p of picks ?? []) if (out[p.mmr]) out[p.mmr].pick = p.pickRate;
  return out;
};

function slimTrinkets(raw) {
  return {
    updated: raw.lastUpdateDate,
    games: raw.dataPoints,
    trinkets: raw.trinketStats.map(t => ({
      id: t.trinketCardId,
      byMmr: byMmr(t.averagePlacementAtMmr, t.pickRateAtMmr),
    })),
  };
}

const CORE_BOARD_SIZE = 12;
const MIN_COMP_GAMES = 30;
const MIN_HERO_COMP_GAMES = 8;
const EXAMPLE_BOARDS = 3;
const MIN_EXAMPLE_MINIONS = 6;

/**
 * Picks finished boards worth copying: from the highest-rated players on this comp, then the ones whose
 * minions are most typical of it, so a one-off oddity is never held up as the example.
 */
export function exampleBoards(comp, seen, boards, base) {
  const candidates = [];
  for (const hero of comp.heroStats) {
    for (const finished of hero.finalBoards ?? []) {
      const board = finished.finalComp?.board ?? [];
      if (board.length < MIN_EXAMPLE_MINIONS) continue;
      const ids = [...new Set(board.map(m => base(m.cardID)))];
      const typical = ids.reduce((sum, id) => sum + (seen.get(id) ?? 0) / (boards || 1), 0);
      candidates.push({ hero: hero.heroCardId, mmr: finished.mmr ?? 0, turn: finished.finalComp?.turn ?? null, board, ids, typical });
    }
  }
  candidates.sort((a, b) => b.mmr - a.mmr);
  const strongest = candidates.slice(0, Math.max(EXAMPLE_BOARDS * 10, Math.ceil(candidates.length / 4)));
  strongest.sort((a, b) => b.typical - a.typical);

  const picked = [];
  const used = new Set();
  for (const candidate of strongest) {
    const signature = [...candidate.ids].sort().join();
    if (used.has(signature)) continue;
    used.add(signature);
    picked.push({
      hero: candidate.hero,
      mmr: candidate.mmr,
      turn: candidate.turn,
      board: candidate.board.map(m => ({ id: base(m.cardID), atk: m.tags?.ATK ?? 0, health: m.tags?.HEALTH ?? 0, golden: m.tags?.PREMIUM === 1 || base(m.cardID) !== m.cardID })),
    });
    if (picked.length === EXAMPLE_BOARDS) break;
  }
  return picked;
}

function slimComps(raw, ctx) {
  const base = id => ctx.goldToBase?.[id] ?? id.replace(/_G$/, '');
  return {
    updated: raw.lastUpdateDate,
    games: raw.dataPoints,
    comps: raw.compStats.filter(c => c.dataPoints >= MIN_COMP_GAMES).map(c => {
      // The file ships ~15k full end-of-game boards (60 MB). All we keep is how often each minion made the final board.
      const seen = new Map();
      let boards = 0;
      for (const hero of c.heroStats) {
        for (const fb of hero.finalBoards ?? []) {
          boards++;
          for (const id of new Set((fb.finalComp?.board ?? []).map(m => base(m.cardID)))) seen.set(id, (seen.get(id) ?? 0) + 1);
        }
      }
      const places = {};
      for (const p of c.placementDistributionAtMmr ?? []) {
        const total = p.placementDistribution.reduce((s, r) => s + r.totalMatches, 0) || 1;
        const row = new Array(8).fill(0);
        for (const r of p.placementDistribution) if (r.rank >= 1 && r.rank <= 8) row[r.rank - 1] = (100 * r.totalMatches) / total;
        places[p.mmr] = row;
      }
      return {
        id: c.archetype,
        byMmr: byMmr(c.averagePlacementAtMmr),
        places,
        core: [...seen.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, CORE_BOARD_SIZE)
          .map(([id, count]) => ({ id, share: boards ? count / boards : 0 })),
        examples: exampleBoards(c, seen, boards, base),
        heroes: c.heroStats
          .filter(h => h.dataPoints >= MIN_HERO_COMP_GAMES)
          .map(h => ({ id: h.heroCardId, n: h.dataPoints, avg: h.averagePlacement })),
      };
    }),
  };
}

export function slimMinions(raw) {
  // Late-game cards are only ever played by players still alive, so a plain average flatters them. Each turn's plays
  // are compared with every other card played on that same turn instead. The file's own per-turn "other" figure
  // cannot stand in for that: from turn 4 on it rests on a handful of plays (a median of 22 per card on turn 4, falling
  // to 2 by turn 12, at top 10% in November 2026), so it mostly measured noise.
  const turns = new Map();
  for (const c of raw.cardStats) {
    for (const t of c.turnStats ?? []) {
      if (t.turn == null || !(t.totalPlayed > 0) || t.averagePlacement == null) continue;
      const all = turns.get(t.turn) ?? { plays: 0, places: 0 };
      all.plays += t.totalPlayed;
      all.places += t.totalPlayed * t.averagePlacement;
      turns.set(t.turn, all);
    }
  }
  return {
    updated: raw.lastUpdateDate,
    games: raw.dataPoints,
    minions: raw.cardStats.filter(c => c.totalPlayed > 0).map(c => {
      let weighted = 0;
      let plays = 0;
      for (const t of c.turnStats ?? []) {
        const all = t.turn == null ? null : turns.get(t.turn);
        if (!all || !(t.totalPlayed > 0) || t.averagePlacement == null || all.plays <= t.totalPlayed) continue;
        const others = (all.places - t.totalPlayed * t.averagePlacement) / (all.plays - t.totalPlayed);
        weighted += t.totalPlayed * (t.averagePlacement - others);
        plays += t.totalPlayed;
      }
      return { id: c.cardId, played: c.totalPlayed, avg: c.averagePlacement, impact: plays ? weighted / plays : null };
    }),
  };
}

const slimTips = list =>
  (list ?? [])
    .filter(t => (t.language ?? 'enUS') === 'enUS' && (t.summary || t.tip))
    .map(t => ({ text: cleanTip(t.summary ?? t.tip), when: cleanTip(t.whenToCommit) || null, date: (t.date ?? '').slice(0, 10), author: t.author ?? null }));

const slimHeroGuides = raw => Object.fromEntries(raw.heroes.map(h => [h.cardId, slimTips(h.tips)]).filter(([, tips]) => tips.length));
const slimTrinketGuides = raw => Object.fromEntries(raw.map(t => [t.cardId, slimTips(t.tips)]).filter(([, tips]) => tips.length));
// Firestone's guides are exported from a spreadsheet, so a broken lookup there arrives as "#N/A" (or "#REF!" and the like).
const SHEET_ERROR = /^#(N\/A|REF!|VALUE!|NAME\?|DIV\/0!|NUM!|NULL!|ERROR!)/i;
const sheetValue = value => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && !SHEET_ERROR.test(text) ? text : null;
};

/**
 * The guide writers' comp names, grades and cards, with their tips. A comp the writers have retired keeps its row
 * but loses its name to "#N/A": at Season 15's launch (2 Dec 2026) that marked all 25 Season 14 comps, most of
 * whose key cards had left the game, while Firestone's stats still listed them. Such a comp is marked retired.
 */
/** When Firestone's "last patch" stats begin: the release of the patch it currently counts from. */
export function slimPatches(raw) {
  const current = (raw.patches ?? []).find(p => p.number === raw.currentBattlegroundsMetaPatch);
  return { updated: null, statsSince: current?.date ?? null, version: current?.version ?? null };
}

export function slimCompGuides(raw) {
  return Object.fromEntries(
    raw.filter(c => c.compId?.trim()).map(c => {
      const name = sheetValue(c.name);
      return [
        c.compId,
        {
          name: name?.replace(/_/g, ' ') ?? null,
          retired: !name,
          difficulty: sheetValue(c.difficulty),
          power: sheetValue(c.powerLevel),
          cards: (c.cards ?? []).filter(x => sheetValue(x.cardId)).map(x => ({ id: x.cardId, name: x.name, status: x.status })),
          tips: slimTips(c.tips),
        },
      ];
    }),
  );
}

// --- Arena -------------------------------------------------------------------------------------------------

const NOT_ARENA_SET = /^(BATTLEGROUNDS|LETTUCE|PLACEHOLDER|TB$|CREDITS|MISSIONS|TUTORIAL)/;

/** Every card that can sit in an Arena deck or hand: id to [dbf, name, cost, class, rarity, type]. */
export function slimArenaCardDb(raw) {
  const cards = {};
  for (const c of raw) {
    if (!['MINION', 'SPELL', 'WEAPON', 'LOCATION', 'HERO'].includes(c.type)) continue;
    if (NOT_ARENA_SET.test(c.set ?? '') || /^(BG|TB|LT|BGS)/.test(c.id)) continue;
    cards[c.id] = [c.dbfId, c.name, c.cost ?? 0, (c.cardClass ?? 'NEUTRAL').toLowerCase(), c.rarity ?? null, c.type];
  }
  return { updated: null, cards };
}

/**
 * Each class's win rate, overall and against each other class. The source also lists a class playing another
 * class's hero power, a handful of games each; only the class's own row, by far the biggest, is kept.
 */
export function slimArenaClasses(raw) {
  const classes = {};
  for (const s of raw.stats ?? []) {
    if (classes[s.playerClass] && classes[s.playerClass].games >= s.totalGames) continue;
    classes[s.playerClass] = {
      games: s.totalGames,
      wins: s.totalsWins,
      vs: Object.fromEntries((s.matchups ?? []).map(m => [m.opponentClass, [m.totalGames, m.totalsWins]])),
    };
  }
  return { updated: raw.lastUpdated, games: raw.dataPoints, classes };
}

/** The mana curve of recent winning decks, per class. Deck codes name cards by dbf id, hence the card database. */
export function slimArenaCurves(raw, ctx) {
  return { updated: raw.lastUpdated, curves: targetCurves(raw.runs ?? [], ctx.arenaCost ?? new Map()) };
}

const pair = (games, wins) => [games ?? 0, wins ?? 0];

/**
 * One class's card stats, cut to what the picker and the mulligan use. The source repeats every number for each
 * opponent class; only the mulligan needs those, so only its numbers are kept per opponent.
 */
export function slimArenaCardStats(raw) {
  const cards = {};
  for (const c of raw.stats ?? []) {
    const s = c.stats ?? {};
    cards[c.cardId] = {
      n: s.inStartingDeck ?? 0,
      w: s.wins ?? 0,
      dk: pair(s.decksWithCard, s.decksWithCardThenWin),
      dr: pair(s.drawn, s.drawnThenWin),
      mh: pair(s.inHandAfterMulligan, s.inHandAfterMulliganThenWin),
      kp: pair(s.drawnBeforeMulligan, s.keptInMulligan),
      vs: Object.fromEntries((c.matchups ?? [])
        .filter(m => m.stats?.inHandAfterMulligan > 0)
        .map(m => [m.opponentClass, { n: m.stats.inStartingDeck, w: m.stats.wins, mh: pair(m.stats.inHandAfterMulligan, m.stats.inHandAfterMulliganThenWin) }])),
    };
  }
  return { updated: raw.lastUpdated, context: raw.context, cards };
}

export const arenaCardStatsUrl = (mode, context) => `${ARENA_STATS}/cards/${mode}/last-patch/${context}.gz.json`;

export function buildTargets() {
  const out = [
    { key: 'cards', url: CARD_DB, maxAgeHours: DAILY, slim: slimCards, first: true },
    { key: 'arena-cards', url: CARD_DB, maxAgeHours: DAILY, slim: slimArenaCardDb, first: true },
  ];
  for (const mode of ARENA_MODES) {
    out.push({ key: `arena-classes-${mode}`, url: `${ARENA_STATS}/classes/${mode}/last-patch/overview.gz.json`, maxAgeHours: DAILY, slim: slimArenaClasses });
  }
  out.push({ key: 'arena-curves', url: `${ARENA_STATS}/decks/last-patch/overview.gz.json`, maxAgeHours: DAILY, slim: slimArenaCurves });
  for (const period of PERIODS) {
    for (const mmr of BRACKETS) {
      for (const mode of MODES) {
        const prefix = mode === 'duo' ? 'duo/' : '';
        out.push({
          key: `heroes-${mode}-${mmr}-${period}`,
          url: `${STATS}/${prefix}hero-stats/mmr-${mmr}/${period}/overview-from-hourly.gz.json`,
          maxAgeHours: STATS_MAX_AGE_HOURS,
          slim: slimHeroes,
        });
      }
    }
    out.push({ key: `trinkets-${period}`, url: `${STATS}/trinket-stats/${period}/overview-from-hourly.gz.json`, maxAgeHours: STATS_MAX_AGE_HOURS, slim: slimTrinkets });
  }
  // Every period, so the app can read only this season's games once a period holds nothing older (Store.seasonPeriod).
  for (const period of PERIODS) {
    out.push({ key: `comps-${period}`, url: `${STATS}/comp-stats/${period}/overview-from-hourly.gz.json`, maxAgeHours: STATS_MAX_AGE_HOURS, slim: slimComps });
    for (const mmr of BRACKETS) {
      out.push({ key: `minions-${mmr}-${period}`, url: `${STATS}/card-stats/mmr-${mmr}/${period}/overview-from-hourly.gz.json`, maxAgeHours: STATS_MAX_AGE_HOURS, slim: slimMinions });
    }
  }
  out.push({ key: 'guides-heroes', url: `${GUIDES}/bgs-hero-strategies.gz.json`, maxAgeHours: DAILY, slim: slimHeroGuides });
  out.push({ key: 'guides-trinkets', url: `${GUIDES}/bgs-trinket-strategies.gz.json`, maxAgeHours: DAILY, slim: slimTrinketGuides });
  out.push({ key: 'patches', url: PATCHES, maxAgeHours: STATS_MAX_AGE_HOURS, slim: slimPatches });
  out.push({ key: 'guides-comps', url: `${GUIDES}/bgs-comps-strategies.gz.json`, maxAgeHours: DAILY, slim: slimCompGuides });
  return out;
}

export const fileFor = key => path.join(SNAPSHOT_DIR, `${key}.json`);

export async function writeAtomic(file, text) {
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, text);
  await fs.rename(tmp, file);
}

export async function readJson(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

export async function fetchJson(url, etag) {
  const headers = { 'user-agent': USER_AGENT };
  if (etag) headers['if-none-match'] = etag;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
  if (res.status === 304) return { notModified: true };
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let body = Buffer.from(await res.arrayBuffer());
  if (body[0] === 0x1f && body[1] === 0x8b) body = zlib.gunzipSync(body);
  return { json: JSON.parse(body.toString('utf8')), etag: res.headers.get('etag') };
}

export async function readManifest() {
  return (await readJson(MANIFEST)) ?? { syncedAt: null, files: {} };
}

/** True when the snapshot is missing or the stats files have outlived their cache lifetime. */
export async function isStale() {
  const manifest = await readManifest();
  if (!manifest.syncedAt || manifest.format !== SNAPSHOT_FORMAT) return true;
  // A newer version of the app may need files the last sync never fetched.
  if (buildTargets().some(t => !manifest.files[t.key])) return true;
  return Date.now() - Date.parse(manifest.syncedAt) > STATS_MAX_AGE_HOURS * 3_600_000;
}

/**
 * Adds every minion in today's shop pool to the list of all that have ever been in it, so a minion that leaves at a
 * season change can be told apart from a token, which was never in the pool. Season 14's pool was added by hand.
 */
export async function recordPoolHistory(cardsFile, historyFile) {
  const cards = (await readJson(cardsFile))?.cards;
  if (!cards) return;
  const known = new Set((await readJson(historyFile))?.ids ?? []);
  const before = known.size;
  for (const card of Object.values(cards)) if (card.pool && card.type === 'MINION') known.add(card.id);
  if (known.size !== before) await writeAtomic(historyFile, JSON.stringify({ ids: [...known].sort() }));
}

export async function runSync({ force = false, onProgress = () => {} } = {}) {
  await fs.mkdir(SNAPSHOT_DIR, { recursive: true });
  const manifest = await readManifest();
  const targets = buildTargets();
  const result = { updated: 0, unchanged: 0, skipped: 0, failed: [] };
  const ctx = {};
  let done = 0;

  const syncOne = async target => {
    // After a format change the trimmed copies must be rebuilt even if the source files have not changed.
    const entry = manifest.format === SNAPSHOT_FORMAT ? manifest.files[target.key] : undefined;
    const age = entry?.fetchedAt ? Date.now() - Date.parse(entry.fetchedAt) : Infinity;
    try {
      if (!force && age < target.maxAgeHours * 3_600_000) {
        result.skipped++;
      } else {
        const got = await fetchJson(target.url, entry?.etag);
        if (got.notModified) {
          manifest.files[target.key] = { ...entry, fetchedAt: new Date().toISOString() };
          result.unchanged++;
        } else {
          const slim = target.slim(got.json, ctx);
          await writeAtomic(fileFor(target.key), JSON.stringify(slim));
          manifest.files[target.key] = { etag: got.etag, fetchedAt: new Date().toISOString(), sourceUpdated: slim.updated ?? null };
          result.updated++;
        }
      }
    } catch (err) {
      // A failed file keeps its previous copy, so one bad download never costs you the data you already have.
      result.failed.push({ key: target.key, error: err.message });
    }
    onProgress({ done: ++done, total: targets.length, key: target.key });
  };

  // The card databases go first: comps need the golden-to-normal minion map, and Arena curves need card costs.
  for (const target of targets.filter(t => t.first)) await syncOne(target);
  ctx.goldToBase = (await readJson(fileFor('cards')))?.goldToBase ?? {};
  ctx.arenaCost = new Map(Object.values((await readJson(fileFor('arena-cards')))?.cards ?? {}).map(([dbf, , cost]) => [dbf, cost]));
  // The Timewarped Tavern's pool comes from HDT's copy of the game's card tags, not from a download.
  await syncTimewarpPool(findHdtDir(), fileFor('timewarp-pool'), writeAtomic).catch(err => result.failed.push({ key: 'timewarp-pool', error: err.message }));
  await recordPoolHistory(fileFor('cards'), fileFor('pool-history'));

  const queue = targets.filter(t => !t.first);
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) await syncOne(queue.shift());
  }));

  // Only a run with no failures counts as fresh; otherwise the next launch tries again.
  if (!result.failed.length) {
    manifest.syncedAt = new Date().toISOString();
    manifest.format = SNAPSHOT_FORMAT;
  }
  manifest.lastAttempt = new Date().toISOString();
  manifest.lastFailures = result.failed;
  await writeAtomic(MANIFEST, JSON.stringify(manifest, null, 1));
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const force = process.argv.includes('--force');
  const started = Date.now();
  const r = await runSync({
    force,
    onProgress: ({ done, total }) => process.stdout.write(`\rDownloading stats ${done}/${total}`),
  });
  console.log(`\nDone in ${((Date.now() - started) / 1000).toFixed(1)}s: ${r.updated} updated, ${r.unchanged} unchanged, ${r.skipped} still fresh, ${r.failed.length} failed`);
  for (const f of r.failed) console.log(`  ${f.key}: ${f.error}`);
  process.exitCode = r.failed.length ? 1 : 0;
}
