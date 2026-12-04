// Follows the newest Power.log as Hearthstone writes it. Replay mode feeds an old log through
// the same path, which is how the live view can be tried without being in a game.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import { PowerLogParser, isScreenTurn, liveState, sessionDateFromPath } from './powerlog.js';

const CHUNK_BYTES = 4 * 1024 * 1024;
const SESSION_CHECK_MS = 2000;
const ACTIVE_WINDOW_MS = 5 * 60_000; // no log activity for this long means the game is no longer running

export class LogWatcher extends EventEmitter {
  constructor({ logsDir, pollMs = 400 }) {
    super();
    this.logsDir = logsDir;
    this.pollMs = pollMs;
    this.file = null;
    this.offset = 0;
    this.partial = '';
    this.decoder = new StringDecoder('utf8');
    this.parser = null;
    this.lastGrowth = 0;
    this.lastSessionCheck = 0;
    this.seenVersion = -1;
    this.running = false;
  }

  start() {
    if (this.running || !this.logsDir) return;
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

  async latestLog() {
    const names = (await fsp.readdir(this.logsDir)).filter(n => n.startsWith('Hearthstone_')).sort();
    for (const name of names.reverse()) {
      const file = path.join(this.logsDir, name, 'Power.log');
      if (fs.existsSync(file)) return file;
    }
    return null;
  }

  _open(file) {
    this.file = file;
    this.offset = 0;
    this.partial = '';
    this.decoder = new StringDecoder('utf8');
    this.parser = new PowerLogParser({ sessionDate: sessionDateFromPath(file) });
    this.parser.on('gameEnd', record => this.emit('gameEnd', record));
    this.seenVersion = -1;
    this.emit('session', file);
  }

  async _tick() {
    if (Date.now() - this.lastSessionCheck > SESSION_CHECK_MS || !this.file) {
      this.lastSessionCheck = Date.now();
      const latest = await this.latestLog();
      if (latest && latest !== this.file) this._open(latest);
    }
    if (!this.file) return;

    const stat = await fsp.stat(this.file);
    if (stat.size < this.offset) {
      const file = this.file;
      this.file = null;
      this._open(file);
    }
    this.lastGrowth = stat.mtimeMs;
    if (stat.size > this.offset) {
      const handle = await fsp.open(this.file, 'r');
      try {
        const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
        while (this.offset < stat.size) {
          const { bytesRead } = await handle.read(buffer, 0, CHUNK_BYTES, this.offset);
          if (!bytesRead) break;
          this.offset += bytesRead;
          const text = this.partial + this.decoder.write(buffer.subarray(0, bytesRead));
          const lines = text.split('\n');
          this.partial = lines.pop();
          for (const line of lines) this.parser.feed(line.endsWith('\r') ? line.slice(0, -1) : line);
        }
      } finally {
        await handle.close();
      }
      this.parser.flush();
    }
    this._announce();
  }

  _announce() {
    if (this.parser && this.parser.version !== this.seenVersion) {
      this.seenVersion = this.parser.version;
      this.emit('change');
    }
  }

  snapshot() {
    const state = liveState(this.parser?.game ?? null);
    if (state.status === 'finished') return state;
    return Date.now() - this.lastGrowth > ACTIVE_WINDOW_MS ? { status: 'idle' } : state;
  }
}

/** Plays a recorded Power.log at speed, for trying the live view outside a game. */
export class LogReplay extends EventEmitter {
  /** @param {{ holdMs?: number }} options pause this long on each hero or trinket offer, so it can be read */
  constructor({ file, speed = 60, game = 1, maxGapMs = 1200, holdMs = 0 }) {
    super();
    Object.assign(this, { file, speed, startGame: game, maxGapMs, holdMs });
    this.parser = new PowerLogParser({ sessionDate: sessionDateFromPath(file) });
    this.parser.on('gameEnd', record => this.emit('gameEnd', record));
    this.seenVersion = -1;
  }

  async start() {
    const lines = [];
    let games = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(this.file, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.includes('GameState.') && !isScreenTurn(line)) continue;
      if (line.includes('CREATE_GAME')) games++;
      if (games === this.startGame) lines.push(line);
      else if (games > this.startGame) break;
    }
    const seconds = line => {
      const m = line.match(/^\w (\d\d):(\d\d):(\d\d)/);
      return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null;
    };
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    let last = null;
    let heldOffer = null;
    for (const line of lines) {
      const now = seconds(line);
      if (last != null && now != null && now > last) await sleep(Math.min(((now - last) * 1000) / this.speed, this.maxGapMs));
      if (now != null) last = now;
      this.parser.feed(line);
      if (this.parser.version !== this.seenVersion) {
        this.parser.flush();
        this.seenVersion = this.parser.version;
        this.emit('change');
        const state = this.snapshot();
        const offer = state.heroOffer ?? state.openTrinket?.options ?? state.powerOffer ?? state.timewarpOffer?.options ?? null;
        const key = offer ? offer.map(o => o.cardId).join() : null;
        if (this.holdMs && key && key !== heldOffer) {
          heldOffer = key;
          await sleep(this.holdMs);
        }
      }
    }
    this.parser.flush();
    this.emit('change');
  }

  stop() {}

  snapshot() {
    return liveState(this.parser.game);
  }
}
