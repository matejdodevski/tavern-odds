// Follows Hearthstone Deck Tracker's own log for Bob's Buddy's odds on each fight. HDT runs the
// simulation as every fight starts and writes the result to its log, so this only reads a text file.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

const HALF_DAY_S = 43_200;
const KEEP_FIGHTS = 400;

const TIME = /^(\d{1,2}):(\d{2}):(\d{2})(?: ([AP]M))?\|/;
const OPPONENT_TURN = /--- Opponent turn (\d+) ---/;
const ODDS = /WinRate=([\d.]+)% \(Lethal=([\d.]+)%\), TieRate=([\d.]+)%, LossRate=([\d.]+)% \(Lethal=([\d.]+)%\)/;
const RESULT = /ValidateSimulationResultAsync >> result=(Win|Tie|Loss)/;

/** Seconds into the day. HDT writes a 12-hour or a 24-hour clock depending on the machine. */
export function timeOfDay(line) {
  const m = TIME.exec(line);
  if (!m) return null;
  let hour = +m[1];
  if (m[4]) hour = (hour % 12) + (m[4] === 'PM' ? 12 : 0);
  return hour * 3600 + +m[2] * 60 + +m[3];
}

/**
 * Reads HDT log lines into fights. The lines carry no date, so `lastDay` names the day of the file's
 * last line and earlier lines count back from it whenever the clock jumps back past midnight.
 */
export function readFights(lines, lastDay) {
  const times = lines.map(timeOfDay);
  let rollovers = 0;
  let previous = null;
  for (const t of times) {
    if (t == null) continue;
    if (previous != null && t < previous - HALF_DAY_S) rollovers++;
    previous = t;
  }
  let day = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() - rollovers);
  previous = null;
  const fights = [];
  let turn = null;
  lines.forEach((line, i) => {
    const t = times[i];
    if (t == null) return;
    if (previous != null && t < previous - HALF_DAY_S) day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    previous = t;
    if (line.includes('--- Game start ---')) {
      turn = null;
      return;
    }
    const opponentTurn = OPPONENT_TURN.exec(line);
    if (opponentTurn) {
      turn = +opponentTurn[1];
      return;
    }
    const odds = ODDS.exec(line);
    if (odds) {
      fights.push({
        at: new Date(day.getTime() + t * 1000).toISOString(),
        turn,
        win: +odds[1] / 100,
        tie: +odds[3] / 100,
        loss: +odds[4] / 100,
        lethalWin: +odds[2] / 100,
        lethalLoss: +odds[5] / 100,
        result: null,
      });
      return;
    }
    const result = RESULT.exec(line);
    if (result && fights.length) fights.at(-1).result = result[1];
  });
  return fights;
}

export class HdtOdds extends EventEmitter {
  constructor({ dir, pollMs = 1000 }) {
    super();
    this.file = dir ? path.join(dir, 'Logs', 'hdt_log.txt') : null;
    this.pollMs = pollMs;
    this.offset = 0;
    this.decoder = new StringDecoder('utf8');
    this.partial = '';
    this.lines = [];
    this.fights = [];
    this.running = false;
  }

  start() {
    if (this.running || !this.file) return;
    this.running = true;
    const loop = async () => {
      try {
        await this._tick();
      } catch (err) {
        if (err.code !== 'ENOENT') this.emit('warning', err);
      }
      if (this.running) this.timer = setTimeout(loop, this.pollMs);
    };
    loop();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
  }

  async _tick() {
    const stat = await fsp.stat(this.file);
    // HDT renames its log on every start and begins a new one.
    if (stat.size < this.offset) {
      this.offset = 0;
      this.partial = '';
      this.decoder = new StringDecoder('utf8');
      this.lines = [];
    }
    if (stat.size === this.offset) return;
    const handle = await fsp.open(this.file, 'r');
    try {
      const buffer = Buffer.allocUnsafe(stat.size - this.offset);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, this.offset);
      this.offset += bytesRead;
      const text = this.partial + this.decoder.write(buffer.subarray(0, bytesRead));
      const lines = text.split('\n');
      this.partial = lines.pop();
      // Only the lines that matter are kept, so a long session costs little memory.
      for (const line of lines) {
        if (line.includes('Game start') || line.includes('Opponent turn') || line.includes('WinRate=') || line.includes('result=')) this.lines.push(line.replace(/\r$/, ''));
      }
    } finally {
      await handle.close();
    }
    if (this.lines.length > KEEP_FIGHTS * 4) this.lines = this.lines.slice(-KEEP_FIGHTS * 4);
    const before = JSON.stringify(this.fights.at(-1) ?? null) + this.fights.length;
    this.fights = readFights(this.lines, stat.mtime);
    if (JSON.stringify(this.fights.at(-1) ?? null) + this.fights.length !== before) this.emit('change');
  }

  /** Fights simulated between two times, one per turn: a fight simulated twice keeps its latest odds. */
  fightsBetween(from, until) {
    const start = Date.parse(from);
    const end = until ? Date.parse(until) : Infinity;
    const byTurn = new Map();
    for (const fight of this.fights) {
      const at = Date.parse(fight.at);
      if (at < start || at > end || fight.turn == null) continue;
      byTurn.set(fight.turn, fight);
    }
    return [...byTurn.values()].sort((a, b) => a.turn - b.turn);
  }
}

/** For tests and replays: odds read once from a saved HDT log. */
export function oddsFromFile(file) {
  const odds = new HdtOdds({ dir: null });
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  odds.fights = readFights(lines, fs.statSync(file).mtime);
  return odds;
}
