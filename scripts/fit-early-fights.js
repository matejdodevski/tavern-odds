// Refits the top-4 chance the Early fights panel shows, from your own games, and prints the table for src/early.js.
//
// Each past game with a known placement is joined to Bob's Buddy's odds on its turn 2 to 7 fights in HDT's logs.
// Placements come from data/my-games.json, HDT's own saved games and, when that plugin is installed, the BG Toolkit's
// game recaps. Then, for each number of fights counted so far, it fits the chance of a top-4 finish against the
// average win chance of those fights.
//
//   node scripts/fit-early-fights.js
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, findHdtDir } from '../src/config.js';
import { readFights } from '../src/hdtodds.js';
import { parseHdtGames } from '../src/history.js';
import { FIRST_TURN, LAST_TURN, chanceOf } from '../src/early.js';

const SAME_GAME_MS = 4 * 60_000;
const LONGEST_GAME_MS = 60 * 60_000;
/** A weak pull of each curve's slope toward flat, so a handful of games cannot make it steep. */
const RIDGE = 0.5;

const readText = file => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

function placedGames(hdtDir) {
  const games = [];
  const add = (start, end, placement, duos = false, friendly = false) => {
    if (start && placement && !friendly) games.push({ start: new Date(start).toISOString(), end: end ? new Date(end).toISOString() : null, placement: +placement, duos });
  };
  for (const g of JSON.parse(readText(path.join(DATA_DIR, 'my-games.json')) ?? '[]')) add(g.start, g.end, g.placement, !!g.duos, g.friendly);
  for (const g of parseHdtGames(readText(path.join(hdtDir, 'BgsLastGames.xml')) ?? '')) add(g.start, g.end, g.placement, g.duos, g.friendly);
  for (const [, block] of (readText(path.join(hdtDir, 'DefaultDeckStats.xml')) ?? '').matchAll(/<Game>([\s\S]*?)<\/Game>/g)) {
    if (!block.includes('<GameMode>Battlegrounds</GameMode>')) continue;
    add(block.match(/<StartTime>([^<]*)/)?.[1], block.match(/<EndTime>([^<]*)/)?.[1], block.match(/<FinalPlacement>(\d+)/)?.[1]);
  }
  const recaps = path.join(hdtDir, 'HsbgCardLookup', 'recaps');
  for (const file of fs.existsSync(recaps) ? fs.readdirSync(recaps) : []) {
    try {
      const recap = JSON.parse(fs.readFileSync(path.join(recaps, file), 'utf8'));
      add(recap.StartedAt, null, recap.Placement);
    } catch {
      // not a recap
    }
  }

  // The same game often turns up in several sources. Two that disagree on the placement are left out.
  games.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const merged = [];
  for (const game of games) {
    const same = merged.find(m => Math.abs(Date.parse(m.start) - Date.parse(game.start)) <= SAME_GAME_MS);
    if (!same) merged.push({ ...game });
    else {
      same.end ??= game.end;
      same.duos ||= game.duos;
      if (same.placement !== game.placement) same.conflict = true;
    }
  }
  return merged;
}

function allFights(hdtDir) {
  const logs = path.join(hdtDir, 'Logs');
  const fights = [];
  for (const name of fs.existsSync(logs) ? fs.readdirSync(logs) : []) {
    if (!/^hdt_log.*\.txt$/.test(name)) continue;
    const file = path.join(logs, name);
    fights.push(...readFights(fs.readFileSync(file, 'utf8').split(/\r?\n/), fs.statSync(file).mtime));
  }
  return fights.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** Logistic regression of y on x by Newton's method, with RIDGE on the slope only. */
function fitLogistic(xs, ys) {
  let a = 0;
  let b = 0;
  for (let step = 0; step < 100; step++) {
    let ga = 0;
    let gb = -RIDGE * b;
    let haa = 0;
    let hab = 0;
    let hbb = RIDGE;
    xs.forEach((x, i) => {
      const p = 1 / (1 + Math.exp(-(a + b * x)));
      const w = p * (1 - p);
      ga += ys[i] - p;
      gb += (ys[i] - p) * x;
      haa += w;
      hab += w * x;
      hbb += w * x * x;
    });
    const det = haa * hbb - hab * hab;
    const da = (hbb * ga - hab * gb) / det;
    const db = (haa * gb - hab * ga) / det;
    a += da;
    b += db;
    if (Math.abs(da) + Math.abs(db) < 1e-12) break;
  }
  return { a, b };
}

const hdtDir = findHdtDir();
if (!hdtDir) {
  console.log('Hearthstone Deck Tracker\'s folder was not found, so there are no fight odds to fit.');
  process.exit(1);
}
const games = placedGames(hdtDir);
const fights = allFights(hdtDir);
const rows = [];
games.forEach((game, i) => {
  if (game.duos || game.conflict) return;
  const start = Date.parse(game.start);
  const next = games[i + 1] ? Date.parse(games[i + 1].start) : Infinity;
  const end = Math.min(game.end ? Date.parse(game.end) + 60_000 : start + LONGEST_GAME_MS, next);
  const byTurn = new Map();
  for (const fight of fights) {
    const at = Date.parse(fight.at);
    if (at >= start && at <= end && fight.turn >= FIRST_TURN && fight.turn <= LAST_TURN) byTurn.set(fight.turn, fight);
  }
  const chances = [...byTurn.entries()].sort((x, y) => x[0] - y[0]).map(([, fight]) => chanceOf(fight));
  if (chances.length) rows.push({ start: game.start, top4: game.placement <= 4 ? 1 : 0, chances });
});

const top4 = rows.filter(r => r.top4).length;
console.log(`${rows.length} games with early-fight odds, ${rows[0]?.start.slice(0, 10)} to ${rows.at(-1)?.start.slice(0, 10)}, ${Math.round((100 * top4) / rows.length)}% top 4.\n`);
const curves = [];
for (let count = 1; count <= LAST_TURN - FIRST_TURN + 1; count++) {
  const used = rows.filter(r => r.chances.length >= count);
  const xs = used.map(r => r.chances.slice(0, count).reduce((s, c) => s + c, 0) / count - 0.5);
  const { a, b } = fitLogistic(xs, used.map(r => r.top4));
  curves.push(`  { a: ${a.toFixed(3)}, b: ${b.toFixed(3)} }, // after ${count} ${count === 1 ? 'fight' : 'fights'}, ${used.length} games`);
}
console.log(`const TOP4_CURVES = [\n${curves.join('\n')}\n];`);
