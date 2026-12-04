// Local server for the dashboard and the live panel. It listens on this machine only.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ART_DIR, BRACKETS, DATA_DIR, MODES, PERIODS, PORT, PUBLIC_DIR, RENDER_DIR, ROOT, findHdtDir, findLogsDir, powerLogEnabled } from './config.js';
import { Store, boardStats, paceOf } from './store.js';
import { History } from './history.js';
import { LogReplay, LogWatcher } from './watcher.js';
import { isStale, readManifest, runSync } from './sync.js';
import { lobbySize } from './estimate.js';
import { planNextFight } from './nextfight.js';
import { gameServerFor } from './gameserver.js';
import { HdtOdds, oddsFromFile } from './hdtodds.js';
import { earlyFights } from './early.js';
import { ArenaWatcher } from './arenalog.js';
import { ArenaData } from './arenadata.js';
import { ArenaAdvisor } from './arenaview.js';
import { ARENA_MODES } from './arena.js';

const argument = name => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=') ?? null;
const flag = name => process.argv.includes(`--${name}`);

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const HDT_CHECK_MS = 20_000;
const STALE_CHECK_MS = 30 * 60_000;
const HEARTBEAT_MS = 20_000;
/** In a replay the log's own clock is "now". HDT simulates a fight as it starts on screen, a moment after the server has run it. */
const REPLAY_ODDS_SLACK_MS = 5_000;
const ART_HOSTS = [
  id => `https://static.zerotoheroes.com/hearthstone/cardart/256x/${id}.jpg`,
  id => `https://art.hearthstonejson.com/v1/256x/${id}.jpg`,
];
const CONTENT_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

const store = new Store();
const history = new History();
// Every table reads only this season's games once Firestone has a period that holds nothing older (Store.seasonPeriod).
store.seasonStartOf = () => history.seasonStart('solo');
const logsDir = findLogsDir();
const hdtDir = findHdtDir();
const replayFile = argument('replay');
const watcher = replayFile
  ? new LogReplay({ file: replayFile, speed: Number(argument('speed') ?? 60), game: Number(argument('game') ?? 1), holdMs: Number(argument('hold') ?? 0) })
  : new LogWatcher({ logsDir });
// A replay reads Bob's Buddy's odds from a saved HDT log, if one is given, so the live view can be tried outside a game.
const hdtOdds = replayFile ? (argument('hdt-log') ? oddsFromFile(argument('hdt-log')) : null) : new HdtOdds({ dir: hdtDir });
// Arena drafts are read from Arena.log. A replay can point this at a folder holding a saved session (--arena-logs).
const arenaLogsDir = argument('arena-logs') ?? (replayFile ? null : logsDir);
const arenaWatcher = arenaLogsDir ? new ArenaWatcher({ logsDir: arenaLogsDir }) : null;
const arenaData = new ArenaData();
const arena = new ArenaAdvisor({ store, data: arenaData, dumpDir: DATA_DIR });

// arenaMode follows the last Arena game you played: normal Arena and Underground Arena have separate stats.
// Every table shows everyone's stats unless you pick a bracket in the dashboard: narrow brackets hold far fewer games.
let settings = { mmr: 100, period: 'last-patch', arenaMode: 'arena' };
try {
  settings = { ...settings, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) };
} catch {
  // first run: defaults are fine
}

const sync = { running: false, done: 0, total: 0, lastResult: null };
// Tells the overlay when the guides it holds are out of date. It starts from the clock, so a restarted server
// never repeats an earlier run's value to an overlay that kept running through the restart.
let dataGeneration = Date.now();
let lobby = new Set();
let lobbyGame = null;
const streams = new Set();
let lastPayload = '';

const activeBracket = () => (settings.mmr === 'auto' ? history.bracketFor(store) : settings.mmr);

function filtersFrom(params) {
  const mmr = Number(params.get('mmr'));
  const mode = params.get('mode');
  return {
    mmr: BRACKETS.includes(mmr) ? mmr : activeBracket(),
    period: store.period,
    mode: MODES.includes(mode) ? mode : 'solo',
    season: params.get('season') === 'all' ? 'all' : 'current',
  };
}

/** Tribes Bob has offered are facts about this lobby; anything marked by hand is added to them. */
function currentLobby(raw) {
  return new Set([...lobby, ...(store.ready ? store.lobbyFromShop(raw.shopSeen) : [])]);
}

function saveSettings() {
  fsp.mkdir(DATA_DIR, { recursive: true })
    .then(() => fsp.writeFile(SETTINGS_FILE, JSON.stringify(settings)))
    .catch(err => console.warn('Settings:', err.message));
}

/** The Arena draft or mulligan, when Hearthstone is showing one. Battlegrounds never reaches here during either. */
function arenaLiveView(raw) {
  if (raw.arena && ARENA_MODES.includes(raw.arenaMode) && raw.arenaMode !== settings.arenaMode) {
    settings.arenaMode = raw.arenaMode;
    saveSettings();
  }
  if (!store.read('arena-cards')) return null;
  return arena.view(arenaWatcher?.snapshot() ?? null, raw, ARENA_MODES.includes(settings.arenaMode) ? settings.arenaMode : 'arena');
}

function liveView() {
  const raw = watcher.snapshot();
  const arenaView = arenaLiveView(raw);
  if (arenaView) return { ...arenaView, replay: !!replayFile, compsKey: null, lobbySize: 5 };
  if (raw.arena) return { status: 'other-mode', replay: !!replayFile };
  if (raw.startedAt !== lobbyGame && raw.startedAt) {
    lobbyGame = raw.startedAt;
    lobby = new Set();
  }
  const bracket = activeBracket();
  const heroesFile = store.read(`heroes-solo-100-${store.period}`);
  const lobbyNow = currentLobby(raw);
  const view = {
    ...raw,
    replay: !!replayFile,
    bracket,
    period: store.period,
    rating: history.currentRating(raw.duos ? 'duo' : 'solo'),
    lobby: [...lobbyNow],
    compsKey: `${bracket}:${store.period}:${[...lobbyNow].sort((a, b) => a - b).join()}:${dataGeneration}`,
    lobbySize: heroesFile ? lobbySize(heroesFile.heroes) : 5,
    tribes: store.tribesInData(),
  };
  if (!store.ready) return { ...view, status: 'no-data' };

  const opts = { mmr: bracket, period: store.period, mode: raw.duos ? 'duo' : 'solo' };
  const withMine = row => ({ ...row, mine: history.recordFor(row.id, store, opts.mode) });

  if (raw.heroOffer) {
    // A locked hero is on screen but cannot be chosen, so it must never be the one the odds recommend.
    const offers = new Map(raw.heroOffer.map(o => [store.baseHero(o.cardId), o]));
    const pickable = raw.heroOffer.filter(o => !o.locked).map(o => o.cardId);
    const locked = raw.heroOffer.filter(o => o.locked).map(o => ({ ...store.heroOption(o.cardId, opts, lobbyNow), verdict: 'locked', gap: null }));
    view.heroes = [...store.rankHeroes(pickable, opts, lobbyNow), ...locked].map(row => ({
      ...withMine(row),
      slot: offers.get(row.id).slot,
      tips: store.tipsFor(row.id, 'hero').slice(0, 2),
      comps: store.compsForHero(row.id, bracket, lobbyNow).slice(0, 3),
    }));
  }
  if (raw.openTrinket) {
    const slots = new Map(raw.openTrinket.options.map(o => [o.cardId, o.slot]));
    view.trinket = {
      kind: raw.openTrinket.kind,
      options: store.rankTrinkets(raw.openTrinket.options, opts).map(row => ({
        ...row,
        slot: slots.get(row.id),
        tips: store.tipsFor(row.id, 'trinket').slice(0, 2),
        comps: store.compsForTrinket(row.id, bracket, lobbyNow),
      })),
    };
  }
  if (raw.powerOffer) {
    const slots = new Map(raw.powerOffer.map(o => [o.cardId, o.slot]));
    view.powers = store.rankPowers(raw.powerOffer.map(o => o.cardId), opts, lobbyNow).map(row => ({
      ...row,
      slot: slots.get(row.id),
      tips: row.heroId ? store.tipsFor(row.heroId, 'hero').slice(0, 2) : [],
      comps: row.heroId ? store.compsForHero(row.heroId, bracket, lobbyNow).slice(0, 3) : [],
    }));
  }
  if (raw.timewarpOffer) {
    const slots = new Map(raw.timewarpOffer.options.map(o => [o.cardId, o.slot]));
    view.timewarp = {
      turn: raw.timewarpOffer.turn,
      size: raw.timewarpOffer.size,
      options: store.rankTimewarped(raw.timewarpOffer.options, opts).map(row => ({ ...row, slot: slots.get(row.id) })),
    };
  }
  if (raw.hero && !raw.heroOffer) {
    const detail = store.heroDetail(raw.hero, opts);
    const id = store.baseHero(raw.hero);
    const stat = (series, turn) => series?.find(([t]) => t === turn)?.[1] ?? null;
    // A verdict based on the half-built board at the start of a shop turn would always say "behind",
    // so your pace compares the board you last fought with against the average for that same turn.
    const yourBoard = raw.lastFightBoard?.length ? boardStats(raw.lastFightBoard) : null;
    const averageThen = stat(detail?.warband, raw.inCombat ? raw.turn : raw.turn - 1);
    const heroComps = store.compsForHero(id, bracket, lobbyNow);
    const current = store.identifyComp(raw.board, bracket, lobbyNow);
    view.ownedCards = (raw.board ?? []).map(m => store.baseMinion(m.cardId));
    view.shopCards = (raw.shop ?? []).map(card => store.baseMinion(card));
    view.tavern = store.tavernRow(raw.shopRow, raw.board, current, heroComps, bracket, lobbyNow);
    const now = replayFile ? Date.parse(raw.logTime) : Date.now();
    view.shopClock = raw.shopEndsAt ? { left: Math.round((Date.parse(raw.shopEndsAt) - now) / 1000), gold: raw.nextFight?.gold ?? null } : null;
    if (hdtOdds && !raw.duos) {
      const fights = hdtOdds.fightsBetween(raw.startedAt, replayFile ? new Date(now + REPLAY_ODDS_SLACK_MS).toISOString() : null);
      view.early = earlyFights(fights, { turn: raw.turn, health: raw.nextFight?.health ?? null, cap: raw.nextFight?.damageCap ?? null });
    }
    view.heroInfo = {
      id,
      name: store.name(id),
      avg: detail?.avg ?? null,
      tier: detail?.tier ?? null,
      comps: heroComps,
      current,
      shopPicks: store.shopPicks(raw.shop, raw.board, current, heroComps, bracket),
      yourBoard,
      yourBoardAverage: averageThen,
      pace: paceOf(yourBoard, averageThen),
      tribesSeen: store.lobbyFromShop(raw.shopSeen).size,
      tips: store.tipsFor(id, 'hero').slice(0, 2),
      trinkets: (raw.trinketsPicked ?? []).filter(t => t.cardId).map(t => ({
        name: store.name(t.cardId),
        tips: store.tipsFor(t.cardId, 'trinket').slice(0, 1),
        comps: store.compsForTrinket(t.cardId, bracket, lobbyNow).slice(0, 2),
      })),
      boardNow: stat(detail?.warband, raw.turn),
      boardNext: stat(detail?.warband, raw.turn + 1),
      combatNow: stat(detail?.combat, raw.turn),
      tip: detail?.tips?.[0] ?? null,
      mine: history.recordFor(id, store, opts.mode),
    };
    view.trinketsPicked = (raw.trinketsPicked ?? []).map(t => ({ ...t, name: store.name(t.cardId) }));
    if (raw.nextFight) {
      const opponent = store.baseHero(raw.nextFight.opponent);
      view.nextFight = planNextFight(raw.nextFight, {
        turn: raw.turn,
        board: raw.board,
        opponent: { id: opponent, name: store.name(opponent) },
        average: store.boardAverage(opponent, opts, raw.turn),
        baseCard: card => store.baseMinion(card),
      });
    }
  }
  return view;
}

function broadcast() {
  const payload = JSON.stringify(liveView());
  if (payload === lastPayload) return;
  lastPayload = payload;
  for (const res of streams) res.write(`data: ${payload}\n\n`);
}

async function startSync(force = false) {
  if (sync.running) return;
  sync.running = true;
  sync.done = 0;
  try {
    sync.lastResult = await runSync({
      force,
      onProgress: ({ done, total }) => {
        sync.done = done;
        sync.total = total;
      },
    });
  } catch (err) {
    sync.lastResult = { updated: 0, unchanged: 0, skipped: 0, failed: [{ key: 'all', error: err.message }] };
  } finally {
    sync.running = false;
    dataGeneration++;
    store.reset();
    broadcast();
  }
}

async function metaView() {
  const manifest = await readManifest();
  // Each source file is rebuilt on its own schedule; report the newest.
  const statsUpdated = Object.values(manifest.files).map(f => f.sourceUpdated).filter(Boolean).sort().at(-1) ?? null;
  return {
    ready: store.ready,
    sync: { running: sync.running, done: sync.done, total: sync.total },
    syncedAt: manifest.syncedAt,
    statsUpdated,
    failures: manifest.lastFailures ?? [],
    cutoffs: store.cutoffs(),
    settings,
    bracket: activeBracket(),
    // Your bracket by rating, for the "My bracket" button.
    myBracket: history.bracketFor(store),
    rating: history.currentRating(),
    // The rating your bracket is picked by: last season's final one until this season's rating passes it.
    bracketRating: history.bracketRating('solo'),
    // Which of Firestone's periods the tables read, and whether it holds only this season's games yet.
    season: store.seasonPeriod(),
    logs: { found: !!logsDir, enabled: powerLogEnabled() },
    hdt: !!hdtDir,
    games: history.completed().length,
  };
}

function json(res, value, status = 200) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

async function readBody(req, limit = 10_000) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > limit) throw new Error('body too large');
  }
  return text ? JSON.parse(text) : {};
}

/** Three small captures of the draft cards, as RGBA in base64: well under this. */
const CAPTURE_LIMIT = 1_000_000;

const artRequests = new Map();
const missingArt = new Set();

/** Card art cut from the middle of a card, for the round portraits, and whole cards, for the Arena deck list. */
const IMAGE_KINDS = {
  art: { dir: ART_DIR, ext: 'jpg', type: 'image/jpeg', hosts: ART_HOSTS },
  render: { dir: RENDER_DIR, ext: 'png', type: 'image/png', hosts: [id => `https://art.hearthstonejson.com/v1/render/latest/enUS/512x/${id}.png`] },
  // Battlegrounds cards are drawn in their own frame, at their own address: 256 px for lists, 512 px to read up close.
  bg: { dir: path.join(DATA_DIR, 'bg-cards'), ext: 'png', type: 'image/png', hosts: [id => `https://art.hearthstonejson.com/v1/bgs/latest/enUS/256x/${id}.png`] },
  bgLarge: { dir: path.join(DATA_DIR, 'bg-cards-512'), ext: 'png', type: 'image/png', hosts: [id => `https://art.hearthstonejson.com/v1/bgs/latest/enUS/512x/${id}.png`] },
};

async function ensureArt(id, kind = IMAGE_KINDS.art) {
  const file = path.join(kind.dir, `${id}.${kind.ext}`);
  const key = `${kind.ext}:${id}`;
  if (fs.existsSync(file)) return file;
  if (missingArt.has(key)) return null;
  if (!artRequests.has(key)) {
    artRequests.set(key, (async () => {
      for (const host of kind.hosts) {
        try {
          const res = await fetch(host(id), { signal: AbortSignal.timeout(15_000) });
          if (!res.ok) continue;
          await fsp.mkdir(kind.dir, { recursive: true });
          const tmp = `${file}.tmp`;
          await fsp.writeFile(tmp, Buffer.from(await res.arrayBuffer()));
          await fsp.rename(tmp, file);
          return file;
        } catch {
          // try the next host
        }
      }
      missingArt.add(key);
      return null;
    })().finally(() => artRequests.delete(key)));
  }
  return artRequests.get(key);
}

async function serveArt(res, id, kind = IMAGE_KINDS.art) {
  const file = /^[A-Za-z0-9_]{1,80}$/.test(id) ? await ensureArt(id, kind) : null;
  if (!file) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': kind.type, 'cache-control': 'max-age=604800' });
  fs.createReadStream(file).pipe(res);
}

async function serveStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, relative);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    const body = await fsp.readFile(file);
    res.writeHead(200, {
      'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
    });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

const table = (res, value) => (value ? json(res, value) : json(res, { error: 'Stats have not finished downloading yet.' }, 503));

async function route(req, res) {
  // Refuse requests addressed to any other hostname, so a web page cannot reach this server by DNS trickery.
  if (!ALLOWED_HOSTS.has(req.headers.host)) {
    res.writeHead(403);
    res.end();
    return;
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  const { pathname, searchParams } = url;

  if (req.method === 'POST') {
    const origin = req.headers.origin;
    if (origin && !ALLOWED_HOSTS.has(new URL(origin).host)) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (pathname === '/api/arena/capture') {
      // The overlay's view of the draft cards. Only ever read here; never saved.
      const read = arena.capture(await readBody(req, CAPTURE_LIMIT));
      if (read) broadcast();
      return json(res, { read });
    }
    const body = await readBody(req);
    if (pathname === '/api/settings') {
      if (body.mmr === 'auto' || BRACKETS.includes(body.mmr)) settings.mmr = body.mmr;
      if (PERIODS.includes(body.period)) settings.period = body.period;
      await fsp.mkdir(DATA_DIR, { recursive: true });
      await fsp.writeFile(SETTINGS_FILE, JSON.stringify(settings));
      broadcast();
      return json(res, await metaView());
    }
    if (pathname === '/api/live/tribes') {
      const known = new Set(store.tribesInData().map(t => t.id));
      lobby = new Set((body.tribes ?? []).filter(t => known.has(t)));
      broadcast();
      return json(res, { lobby: [...lobby] });
    }
    if (pathname === '/api/sync') {
      startSync(!!body.force);
      return json(res, { started: true });
    }
    return json(res, { error: 'Unknown action' }, 404);
  }

  if (pathname === '/api/meta') return json(res, await metaView());
  if (pathname === '/api/live') return json(res, liveView());
  // For F9. A replay names a server from the past, so it never gets one.
  if (pathname === '/api/game-server') return json(res, { address: replayFile ? null : await gameServerFor(watcher.file) });
  if (pathname === '/api/overlay/comps') return json(res, store.ready ? store.compGuides(activeBracket(), currentLobby(watcher.snapshot())) : []);
  if (pathname === '/api/live/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(liveView())}\n\n`);
    streams.add(res);
    req.on('close', () => streams.delete(res));
    return;
  }
  const filters = filtersFrom(searchParams);
  if (pathname === '/api/heroes') return table(res, store.heroes(filters));
  if (pathname === '/api/trinkets') return table(res, store.trinkets(filters));
  if (pathname === '/api/comps') return table(res, store.comps(filters));
  if (pathname === '/api/minions') return table(res, store.minions(filters));
  if (pathname === '/api/timewarped') return table(res, store.timewarped(filters));
  if (pathname === '/api/me') return store.ready ? json(res, history.summary(store, filters)) : table(res, null);
  if (pathname.startsWith('/api/hero/')) {
    const detail = store.heroDetail(decodeURIComponent(pathname.slice('/api/hero/'.length)), filters);
    return detail ? json(res, { ...detail, mine: history.recordFor(detail.id, store, filters.mode) }) : json(res, { error: 'No stats for this hero in this bracket.' }, 404);
  }
  if (pathname.startsWith('/art/')) return serveArt(res, pathname.slice('/art/'.length).replace(/\.jpg$/, ''));
  if (pathname.startsWith('/render/')) return serveArt(res, pathname.slice('/render/'.length).replace(/\.png$/, ''), IMAGE_KINDS.render);
  if (pathname.startsWith('/card/')) return serveArt(res, pathname.slice('/card/'.length).replace(/\.png$/, ''), IMAGE_KINDS.bg);
  if (pathname.startsWith('/card-large/')) return serveArt(res, pathname.slice('/card-large/'.length).replace(/\.png$/, ''), IMAGE_KINDS.bgLarge);
  if (pathname.startsWith('/api/')) return json(res, { error: 'Unknown endpoint' }, 404);
  return serveStatic(res, pathname);
}

const server = http.createServer((req, res) => {
  route(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) json(res, { error: err.message }, 500);
    else res.end();
  });
});

watcher.on('change', broadcast);
arenaWatcher?.on('change', broadcast);
arenaWatcher?.on('warning', err => console.warn('Arena log:', err.message));
hdtOdds?.on('change', broadcast);
hdtOdds?.on('warning', err => console.warn('HDT log:', err.message));
watcher.on('warning', err => console.warn('Log watcher:', err.message));
watcher.on('gameEnd', record => {
  if (replayFile) return; // replays must not write to your real history
  history.upsert(record);
  history.save();
});
setInterval(() => {
  for (const res of streams) res.write(': keep-alive\n\n');
  broadcast(); // also catches a game going idle, which produces no log lines
}, HEARTBEAT_MS);

let hdtMtime = 0;
function importHdtIfChanged() {
  if (!hdtDir || replayFile) return;
  try {
    const { mtimeMs } = fs.statSync(path.join(hdtDir, 'BgsLastGames.xml'));
    if (mtimeMs !== hdtMtime) {
      hdtMtime = mtimeMs;
      history.importHdt(hdtDir);
      history.save();
      broadcast();
    }
  } catch {
    // HDT has not recorded a game yet
  }
}
setInterval(importHdtIfChanged, HDT_CHECK_MS);
importHdtIfChanged();

setInterval(async () => {
  if (await isStale()) startSync();
}, STALE_CHECK_MS);

function openBrowser(url) {
  spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
}

function openOverlay() {
  const exe = path.join(ROOT, 'overlay', 'dist', 'TavernOdds.Overlay.exe');
  if (!fs.existsSync(exe)) {
    console.log('The overlay has not been built yet. Run start.cmd, which builds it.');
    return;
  }
  spawn(exe, [`--port=${PORT}`], { detached: true, stdio: 'ignore' }).unref();
}

server.listen(PORT, '127.0.0.1', async () => {
  const url = `http://127.0.0.1:${PORT}/`;
  console.log(`Tavern Odds is running at ${url}`);
  if (!logsDir) console.log('Hearthstone Logs folder not found. Set HS_DIR to your Hearthstone install folder for live advice.');
  else if (!powerLogEnabled()) console.log('Hearthstone is not writing Power.log yet. See the README to enable it.');
  if (replayFile) console.log(`Replaying ${replayFile}`);
  watcher.start();
  arenaWatcher?.start();
  hdtOdds?.start?.();
  if (await isStale()) startSync();
  if (!replayFile) {
    const activeFile = await watcher.latestLog?.().catch(() => null);
    history.backfill(logsDir, activeFile).then(broadcast).catch(err => console.warn('History scan:', err.message));
  }
  if (flag('open')) openBrowser(url);
  if (flag('overlay')) openOverlay();
});

server.on('error', err => {
  if (err.code !== 'EADDRINUSE') throw err;
  // Double-clicking the launcher twice should just bring the app up, not fail.
  console.log(`Tavern Odds is already running at http://127.0.0.1:${PORT}/`);
  if (flag('open')) openBrowser(`http://127.0.0.1:${PORT}/`);
  if (flag('overlay')) openOverlay();
  setTimeout(() => process.exit(0), 500);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    history.save();
    await arenaData.savePortraits().catch(() => {});
    process.exit(0);
  });
}
