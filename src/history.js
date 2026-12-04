// Your own games. HDT knows your MMR; the logs know what you were offered and picked. Records from both are
// merged and kept in data/my-games.json, because Hearthstone only keeps a few log sessions and HDT a few weeks.
// No player names are stored.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { DATA_DIR } from './config.js';
import { PowerLogParser, sessionDateFromPath } from './powerlog.js';
import { bracketForRating, rankOptions } from './estimate.js';

const SAME_GAME_MS = 4 * 60_000;
const SCAN_FORMAT = 2;
const stripSkin = id => (id ?? '').replace(/_SKIN_.*$/, '');
const near = (a, b) => a && b && Math.abs(Date.parse(a) - Date.parse(b)) <= SAME_GAME_MS;

// A new Battlegrounds season puts every rating back to 0. No single game moves a rating this far, so a bigger drop,
// within a game or between two games, marks a new season. (Season 15, 2 Dec 2026: one game read 7,623 before, 21 after.)
const SEASON_RESET = 1500;
// A patch released this close before a season's first game is that season's own launch patch.
const rated = g => !!(g.rating && g.ratingAfter);
const resetWithin = g => rated(g) && g.rating - g.ratingAfter > SEASON_RESET;

/** A game's rating change, the first game of a season counted from that season's 0. */
export const ratingChange = g => (!rated(g) ? null : resetWithin(g) ? g.ratingAfter : g.ratingAfter - g.rating);

/** Splits games, oldest first, into seasons. Each season knows the rating it started from: 0 after a reset. */
export function seasonsOf(games) {
  const seasons = [];
  let lastAfter = null;
  for (const game of games) {
    const dropBefore = lastAfter != null && game.rating != null && lastAfter - game.rating > SEASON_RESET;
    if (!seasons.length || resetWithin(game) || dropBefore) seasons.push({ games: [], reset: seasons.length > 0 });
    seasons.at(-1).games.push(game);
    if (game.ratingAfter) lastAfter = game.ratingAfter;
  }
  return seasons.map(season => {
    const first = season.games.find(rated);
    const last = season.games.filter(rated).at(-1);
    const from = season.reset ? 0 : first?.rating ?? null;
    return { ...season, from, change: last && from != null ? last.ratingAfter - from : null };
  });
}

export function parseHdtGames(xml) {
  return [...xml.matchAll(/<Game ([^>]*)>/g)].map(match => {
    const attr = Object.fromEntries([...match[1].matchAll(/(\w+)="([^"]*)"/g)].map(x => [x[1], x[2]]));
    return {
      start: new Date(attr.StartTime).toISOString(),
      end: attr.EndTime ? new Date(attr.EndTime).toISOString() : null,
      hero: attr.Hero,
      rating: +attr.Rating || null,
      ratingAfter: +attr.RatingAfter || null,
      placement: +attr.Placemenent || null, // sic: HDT's attribute really is spelled this way
      friendly: attr.FriendlyGame === 'true',
      duos: attr.Duos === 'true',
    };
  });
}

export class History {
  constructor({ file = path.join(DATA_DIR, 'my-games.json'), scannedFile = path.join(DATA_DIR, 'scanned-logs.json') } = {}) {
    this.file = file;
    this.scannedFile = scannedFile;
    this.games = [];
    this.scanned = {};
    this.dirty = false;
    try {
      this.games = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      this.games = [];
    }
    try {
      this.scanned = JSON.parse(fs.readFileSync(scannedFile, 'utf8'));
    } catch {
      this.scanned = {};
    }
  }

  upsert(record) {
    const hero = stripSkin(record.hero);
    const existing = this.games.find(g => stripSkin(g.hero) === hero && (near(g.start, record.start) || near(g.end, record.end)));
    if (!existing) {
      this.games.push({ ...record });
      this.dirty = true;
      return true;
    }
    let changed = false;
    for (const [key, value] of Object.entries(record)) {
      const empty = existing[key] == null || (Array.isArray(existing[key]) && !existing[key].length);
      const hasValue = value != null && !(Array.isArray(value) && !value.length);
      if (empty && hasValue) {
        existing[key] = value;
        changed = true;
      }
    }
    // The log is the only source of offers, so a fresh reading of it always wins over an older one.
    if (record.offered?.length && JSON.stringify(existing.offered) !== JSON.stringify(record.offered)) {
      existing.offered = record.offered;
      changed = true;
    }
    if (changed) this.dirty = true;
    return changed;
  }

  importHdt(hdtDir) {
    if (!hdtDir) return 0;
    let xml;
    try {
      xml = fs.readFileSync(path.join(hdtDir, 'BgsLastGames.xml'), 'utf8');
    } catch {
      return 0;
    }
    const before = this.games.length;
    for (const game of parseHdtGames(xml)) this.upsert(game);
    return this.games.length - before;
  }

  /** Reads finished log sessions once each. The session being played is handled live by the watcher. */
  async backfill(logsDir, activeFile) {
    if (!logsDir) return;
    const names = (await fsp.readdir(logsDir)).filter(n => n.startsWith('Hearthstone_'));
    for (const name of names) {
      const file = path.join(logsDir, name, 'Power.log');
      if (file === activeFile || !fs.existsSync(file)) continue;
      const { size } = await fsp.stat(file);
      const stamp = `${SCAN_FORMAT}:${size}`; // a new format re-reads old logs, picking up parser fixes
      if (this.scanned[name] === stamp) continue;
      const parser = new PowerLogParser({ sessionDate: sessionDateFromPath(file) });
      parser.on('gameEnd', record => this.upsert(record));
      const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
      for await (const line of rl) parser.feed(line);
      parser.flush();
      this.scanned[name] = stamp;
      this.dirty = true;
      this.save();
    }
  }

  save() {
    if (!this.dirty) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    for (const [file, value] of [[this.file, this.games], [this.scannedFile, this.scanned]]) {
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 1));
      fs.renameSync(`${file}.tmp`, file);
    }
    this.dirty = false;
  }

  completed(mode = 'solo') {
    return this.games
      .filter(g => !g.friendly && g.placement && !!g.duos === (mode === 'duo'))
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  }

  currentRating(mode = 'solo') {
    const rated = this.completed(mode).filter(g => g.ratingAfter || g.rating);
    const last = rated.at(-1);
    return last ? last.ratingAfter ?? last.rating : null;
  }

  /** When our first game of the current season began, or null when no season reset is on record. */
  seasonStart(mode = 'solo') {
    const season = seasonsOf(this.completed(mode)).at(-1);
    return season?.reset ? season.games[0].start : null;
  }

  /**
   * The rating that places you in a bracket. Ratings restart from 0 each season, but Firestone's bracket cutoffs stay
   * on last season's scale (three days into Season 15 its Top 1% still began at 7,016), and how good you are did not
   * reset. So until this season's rating passes last season's final one, that final rating places you.
   */
  bracketRating(mode = 'solo') {
    const current = this.currentRating(mode);
    const seasons = seasonsOf(this.completed(mode));
    const season = seasons.at(-1);
    if (!season?.reset || seasons.length < 2) return { rating: current, lastSeason: false };
    const first = season.games[0];
    // The reset game itself still reads last season's rating before it; otherwise take last season's last result.
    const lastFinal = resetWithin(first) ? first.rating : seasons.at(-2).games.filter(rated).at(-1)?.ratingAfter ?? null;
    return lastFinal > (current ?? 0) ? { rating: lastFinal, lastSeason: true } : { rating: current, lastSeason: false };
  }

  bracketFor(store, mode = 'solo') {
    return bracketForRating(this.bracketRating(mode).rating, store.cutoffs());
  }

  recordFor(heroId, store, mode = 'solo') {
    const games = this.completed(mode).filter(g => store.baseHero(g.hero) === heroId);
    if (!games.length) return null;
    return { games: games.length, avg: games.reduce((s, g) => s + g.placement, 0) / games.length };
  }

  /** @param season 'current' for games since the last season reset, 'all' for every game recorded */
  summary(store, { mmr, period, mode = 'solo', season = 'current' }) {
    const allSeasons = seasonsOf(this.completed(mode));
    const seasons = season === 'all' ? allSeasons : allSeasons.slice(-1);
    const games = seasons.flatMap(s => s.games);
    const table = store.heroes({ mmr, period, mode });
    const count = games.length;
    const places = games.map(g => g.placement);

    const byHero = new Map();
    for (const game of games) {
      const id = store.baseHero(game.hero);
      if (!byHero.has(id)) byHero.set(id, { id, name: store.name(id), games: 0, sum: 0, top4: 0, wins: 0, mmr: 0 });
      const row = byHero.get(id);
      row.games++;
      row.sum += game.placement;
      if (game.placement <= 4) row.top4++;
      if (game.placement === 1) row.wins++;
      row.mmr += ratingChange(game) ?? 0;
    }
    const heroes = [...byHero.values()].map(row => {
      const avg = row.sum / row.games;
      const global = table?.rows.find(r => r.id === row.id)?.avg ?? null;
      return { id: row.id, name: row.name, games: row.games, avg, top4: row.top4 / row.games, wins: row.wins, mmr: row.mmr, global, diff: global != null ? avg - global : null };
    }).sort((a, b) => b.games - a.games || a.avg - b.avg);

    // "Would the stats have agreed with you?" uses today's numbers, since old snapshots are not kept.
    const withOffers = games.filter(g => g.offered?.length >= 2);
    const followed = { games: 0, sum: 0 };
    const ignored = { games: 0, sum: 0 };
    for (const game of withOffers) {
      const ranked = rankOptions(game.offered.map(id => store.heroOption(id, { mmr, period, mode }, null)));
      const picked = store.baseHero(game.hero);
      const agreed = ranked.find(o => o.id === picked && (o.verdict === 'best' || o.verdict === 'close'));
      const bucket = agreed ? followed : ignored;
      bucket.games++;
      bucket.sum += game.placement;
    }

    return {
      mode,
      season: season === 'all' ? 'all' : 'current',
      seasonCount: allSeasons.length,
      seasonStart: allSeasons.at(-1)?.games[0]?.start ?? null,
      rating: this.currentRating(mode),
      games: count,
      avg: count ? places.reduce((a, b) => a + b, 0) / count : null,
      top4: count ? places.filter(p => p <= 4).length / count : null,
      winRate: count ? places.filter(p => p === 1).length / count : null,
      // From each season's starting rating to its last, so games the app missed still count.
      mmrChange: seasons.reduce((sum, s) => sum + (s.change ?? 0), 0),
      places: Array.from({ length: 8 }, (_, i) => places.filter(p => p === i + 1).length),
      // newSeason breaks the line, so a reset is not drawn as a lost game.
      ratingLine: seasons.flatMap((s, si) => s.games.filter(rated).map((g, i) => ({ at: g.end ?? g.start, rating: g.ratingAfter, place: g.placement, hero: store.name(store.baseHero(g.hero)), newSeason: si > 0 && i === 0 }))),
      heroes,
      decisions: {
        considered: withOffers.length,
        followed: { games: followed.games, avg: followed.games ? followed.sum / followed.games : null },
        ignored: { games: ignored.games, avg: ignored.games ? ignored.sum / ignored.games : null },
      },
      recent: [...games].reverse().slice(0, 40).map(g => ({
        start: g.start,
        hero: store.baseHero(g.hero),
        heroName: store.name(store.baseHero(g.hero)),
        placement: g.placement,
        change: ratingChange(g),
        trinkets: (g.trinkets ?? []).filter(t => t.chosen).map(t => store.name(t.chosen)),
        offered: (g.offered ?? []).map(id => store.name(store.baseHero(id))),
      })),
    };
  }
}
