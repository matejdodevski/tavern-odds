// Checks board reading against an independent source: HDT records your last board in every game.
// Compares the minions and the total stats it saw with what the log parser saw.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { PowerLogParser, sessionDateFromPath } from '../src/powerlog.js';
import { findLogsDir, findHdtDir } from '../src/config.js';

const ATK = '47';
const HEALTH = '45';
const logsDir = findLogsDir();
const xml = fs.readFileSync(path.join(findHdtDir(), 'BgsLastGames.xml'), 'utf8');

const hdtGames = [...xml.matchAll(/<Game ([^>]*)>([\s\S]*?)<\/Game>/g)].map(game => {
  const start = Date.parse(game[1].match(/StartTime="([^"]*)"/)[1]);
  const end = Date.parse(game[1].match(/EndTime="([^"]*)"/)[1]);
  const board = [...game[2].matchAll(/<Minion>([\s\S]*?)<\/Minion>/g)].map(minion => {
    const tag = id => +(minion[1].match(new RegExp(`<Tags Tag="${id}" Value="(\\d+)"`))?.[1] ?? 0);
    return { cardId: minion[1].match(/<CardId>(.*?)<\/CardId>/)[1], atk: tag(ATK), health: tag(HEALTH) };
  });
  return { start, end, board };
});

const logs = fs.readdirSync(logsDir).map(d => path.join(logsDir, d, 'Power.log')).filter(f => fs.existsSync(f));
const near = (a, b) => Math.abs(a - b) <= 4 * 60_000;
const total = board => board.reduce((sum, m) => sum + m.atk + m.health, 0);
let compared = 0;
let sameMinions = 0;
let sameStats = 0;

for (const file of logs) {
  const parser = new PowerLogParser({ sessionDate: sessionDateFromPath(file) });
  parser.on('gameEnd', record => {
    const hdt = hdtGames.find(h => near(h.end, Date.parse(record.end)) || near(h.start, Date.parse(record.start)));
    if (!hdt || !hdt.board.length) return;
    compared++;
    const mine = parser.game.board;
    const a = mine.map(m => m.cardId).sort().join();
    const b = hdt.board.map(m => m.cardId).sort().join();
    const minionsMatch = a === b;
    const statsMatch = total(mine) === total(hdt.board);
    if (minionsMatch) sameMinions++;
    if (statsMatch) sameStats++;
    if (!minionsMatch || !statsMatch) {
      console.log(`DIFF ${record.start} turn ${record.turns}: parser ${mine.length} minions, ${total(mine)} stats; HDT ${hdt.board.length} minions, ${total(hdt.board)} stats`);
      if (!minionsMatch) console.log(`  only parser: ${mine.map(m => m.cardId).filter(id => !hdt.board.some(h => h.cardId === id)).join(' ')}\n  only HDT:    ${hdt.board.map(m => m.cardId).filter(id => !mine.some(h => h.cardId === id)).join(' ')}`);
    }
  });
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) parser.feed(line);
  parser.flush();
}

console.log(`games compared ${compared}, same minions ${sameMinions}, same total stats ${sameStats}`);
process.exitCode = compared && sameMinions === compared ? 0 : 1;
