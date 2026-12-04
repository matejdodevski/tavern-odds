// Checks the log parser against an independent source: runs every Power.log through it and
// compares hero and placement with what Hearthstone Deck Tracker recorded for the same games.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { PowerLogParser, sessionDateFromPath } from '../src/powerlog.js';
import { findLogsDir, findHdtDir } from '../src/config.js';

const logsDir = findLogsDir();
const hdtDir = findHdtDir();
if (!logsDir || !hdtDir) {
  console.log('Needs both the Hearthstone Logs folder and HDT data.');
  process.exit(1);
}

const stripSkin = id => (id ?? '').replace(/_SKIN_.*$/, '');
const xml = fs.readFileSync(path.join(hdtDir, 'BgsLastGames.xml'), 'utf8');
const hdtGames = [...xml.matchAll(/<Game ([^>]*)>/g)].map(m => {
  const a = Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map(x => [x[1], x[2]]));
  return { start: Date.parse(a.StartTime), end: Date.parse(a.EndTime), hero: stripSkin(a.Hero), placement: +a.Placemenent };
});

const parsed = [];
const logs = fs.readdirSync(logsDir).map(d => path.join(logsDir, d, 'Power.log')).filter(f => fs.existsSync(f));
for (const file of logs) {
  const parser = new PowerLogParser({ sessionDate: sessionDateFromPath(file) });
  parser.on('gameEnd', record => parsed.push(record));
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) parser.feed(line);
  parser.flush();
}

const near = (a, b) => Math.abs(a - b) <= 4 * 60_000;
let matched = 0;
let heroOk = 0;
let placeOk = 0;
for (const game of parsed) {
  const start = Date.parse(game.start);
  const end = Date.parse(game.end);
  const hdt = hdtGames.find(h => near(h.end, end) || near(h.start, start));
  if (!hdt) {
    console.log(`no HDT record for game at ${game.start}`);
    continue;
  }
  matched++;
  const sameHero = stripSkin(game.hero) === hdt.hero;
  const samePlace = game.placement === hdt.placement;
  if (sameHero) heroOk++;
  if (samePlace) placeOk++;
  if (!sameHero || !samePlace) console.log(`MISMATCH ${game.start}: parser ${game.hero} #${game.placement}, HDT ${hdt.hero} #${hdt.placement}`);
}

const offers = parsed.filter(g => g.offered.length).length;
const trinkets = parsed.flatMap(g => g.trinkets);
console.log(`logs ${logs.length}, finished games parsed ${parsed.length}, matched to HDT ${matched}`);
console.log(`hero correct ${heroOk}/${matched}, placement correct ${placeOk}/${matched}`);
console.log(`games with hero offers ${offers}, trinket offers ${trinkets.length}, trinket picks captured ${trinkets.filter(t => t.chosen).length}`);
console.log(`trinket kinds`, trinkets.reduce((a, t) => ((a[t.kind] = (a[t.kind] ?? 0) + 1), a), {}));
process.exitCode = matched && heroOk === matched && placeOk === matched ? 0 : 1;
