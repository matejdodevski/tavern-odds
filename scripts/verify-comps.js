// Measures comp recognition against real end-of-game boards that the stats source has already labelled.
import zlib from 'node:zlib';
import { Store } from '../src/store.js';

const URL = 'https://static.zerotoheroes.com/api/bgs/comp-stats/last-patch/overview-from-hourly.gz.json';
let body = Buffer.from(await (await fetch(URL)).arrayBuffer());
if (body[0] === 0x1f && body[1] === 0x8b) body = zlib.gunzipSync(body);
const { compStats } = JSON.parse(body.toString('utf8'));

const store = new Store();
const perComp = new Map();
let total = 0;
let right = 0;
let unnamed = 0;
for (const comp of compStats) {
  if (comp.dataPoints < 30) continue;
  const tally = { total: 0, right: 0, unnamed: 0, wrong: new Map() };
  perComp.set(comp.archetype, tally);
  for (const hero of comp.heroStats) {
    for (const finished of hero.finalBoards ?? []) {
      const board = (finished.finalComp?.board ?? []).map(m => ({ cardId: m.cardID }));
      if (!board.length) continue;
      const guess = store.identifyComp(board, 100);
      total++;
      tally.total++;
      if (!guess) {
        unnamed++;
        tally.unnamed++;
      } else if (guess.id === comp.archetype) {
        right++;
        tally.right++;
      } else {
        tally.wrong.set(guess.id, (tally.wrong.get(guess.id) ?? 0) + 1);
      }
    }
  }
}

const named = total - unnamed;
console.log(`boards ${total}: named a comp for ${((100 * named) / total).toFixed(1)}%, right on ${((100 * right) / named).toFixed(1)}% of those`);
for (const [id, t] of [...perComp].sort((a, b) => a[1].right / a[1].total - b[1].right / b[1].total).slice(0, 8)) {
  const often = [...t.wrong].sort((a, b) => b[1] - a[1])[0];
  console.log(`  ${id.padEnd(26)} ${t.right}/${t.total} right, ${t.unnamed} unnamed${often ? `, most often mistaken for ${often[0]} (${often[1]})` : ''}`);
}
