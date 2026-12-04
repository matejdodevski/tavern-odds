// Follows Hearthstone's Arena.log and LoadingScreen.log: which class you are drafting, every card you have taken,
// and whether the draft screen is the one in front of you. The log never names the three cards on offer; the
// overlay recognises those on screen (see cardmatch.js).
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

const NEW_DECK = /DraftManager\.OnBegin - Got new draft deck with ID: (\d+)/;
const DECK_HEADER = /DraftManager\.OnChoicesAndContents - Draft Deck ID: (\d+), Hero Card = ?(\S*)/;
const DECK_CARD = /DraftManager\.OnChoicesAndContents - Draft deck contains card (\S+)/;
// Older clients add " premium=STANDARD"; on 14 November 2026 the line ended at the hero.
const HERO_CHOSEN = /DraftManager\.OnChosen\(\): hero=(HERO_\w+)/;
const CARD_CHOSEN = /Client chooses: (.*) \(([^()\s]+)\)\s*$/;
const DRAFT_MODE = /SetDraftMode - (\w+)/;
// Underground Arena, after a loss: five new cards are drafted, then the deck is edited back to 30.
const REDRAFT_BEGIN = /DraftManager\.OnRedraftBegin - Got new redraft deck with ID: (\d+)/;
// Decks.log, at the start of every Arena game: the deck in full, as a deck code. Arena.log lists each card only once.
const ARENA_GAME_DECK = /Starting Arena Game With Deck:/;
const DECK_ID = /# Deck ID: (\d+)/;
const DECK_CODE = /\s(AAE[A-Za-z0-9+/=]+)\s*$/;
const SCENE_LOADED = /LoadingScreen\.OnSceneLoaded\(\) - prevMode=(\w+) currMode=(\w+)/;
const SCENE_LEAVING = /LoadingScreen\.OnScenePreUnload\(\) - prevMode=(\w+) nextMode=(\w+)/;

/** Draft modes in which Hearthstone is offering cards to pick. */
export const PICKING_MODES = new Set(['DRAFTING', 'REDRAFTING']);

export class ArenaLogParser {
  constructor() {
    this.version = 0;
    this.mode = null; // Hearthstone's draft mode: DRAFTING, REDRAFTING, ACTIVE_DRAFT_DECK, IN_REWARDS, NO_ACTIVE_DRAFT
    this.deckId = null;
    this.hero = null;
    this.deck = [];
    this.listed = []; // the deck as Hearthstone lists it when the Arena screen opens on a draft in progress
    this.chooses = []; // cards clicked since then, in order: a pick, or a Legendary group looked at (see confirmedDeck)
    this.heroClicks = []; // heroes clicked on the hero choice: each is one of the three on offer
    this.scene = null; // the screen Hearthstone has loaded: HUB, DRAFT, GAMEPLAY, BACON and so on
    this.redraft = null; // after a loss in the Underground: { id, added: cards drafted, done: the picks are over }
    this.deckCodes = {}; // deck id -> the deck code of its last game, from Decks.log
    this.pendingDeck = null; // Decks.log: an Arena game's deck block is being read
    this.gameDeck = null; // the deck of the newest Arena game started: { id, code }
  }

  _endRedraft() {
    this.redraft = null;
  }

  _changed() {
    this.version++;
  }

  feedArena(line) {
    let m;
    if ((m = CARD_CHOSEN.exec(line))) {
      // Clicking a hero to look at it is logged the same way as taking a card. The hero is only settled by OnChosen.
      if (/^HERO_/.test(m[2])) {
        if (!this.heroClicks.includes(m[2])) this.heroClicks.push(m[2]);
      } else if (this.redraft && !this.redraft.done) {
        this.redraft.added.push(m[2]);
      } else {
        this.deck.push(m[2]);
        this.chooses.push(m[2]);
      }
      this._changed();
    } else if ((m = DECK_CARD.exec(line))) {
      this.deck.push(m[1]);
      this.listed.push(m[1]);
      this._changed();
    } else if ((m = DECK_HEADER.exec(line))) {
      // Written each time the Arena screen opens on a draft in progress, followed by every card already in it.
      this.deckId = m[1];
      this.hero = m[2] || null;
      this.deck = [];
      this.listed = [];
      this.chooses = [];
      this.heroClicks = [];
      // The deck is listed again as a redraft starts; once its picks are over, a new listing means the edit is done.
      if (this.redraft?.done) this._endRedraft();
      this._changed();
    } else if ((m = REDRAFT_BEGIN.exec(line))) {
      if (!this.redraft || this.redraft.done) this.redraft = { id: null, added: [], done: false };
      this.redraft.id = m[1];
      this._changed();
    } else if ((m = HERO_CHOSEN.exec(line))) {
      this.hero = m[1];
      this.deck = [];
      this.listed = [];
      this.chooses = [];
      this.heroClicks = [];
      this._endRedraft();
      this._changed();
    } else if ((m = NEW_DECK.exec(line))) {
      this.deckId = m[1];
      this.hero = null;
      this.deck = [];
      this.listed = [];
      this.chooses = [];
      this.heroClicks = [];
      this._endRedraft();
      this._changed();
    } else if ((m = DRAFT_MODE.exec(line))) {
      if (m[1] !== this.mode) {
        this.mode = m[1];
        if (m[1] === 'REDRAFTING' && (!this.redraft || this.redraft.done)) this.redraft = { id: null, added: [], done: false };
        // The new cards are in: what is left is the edit, which the log does not show.
        else if (m[1] !== 'REDRAFTING' && this.redraft && !this.redraft.done) this.redraft.done = true;
        this._changed();
      }
    }
  }

  feedLoading(line) {
    const loaded = SCENE_LOADED.exec(line);
    // Leaving a screen is logged a few seconds before the next one is loaded; advice for the old one stops at once.
    const scene = loaded ? loaded[2] : SCENE_LEAVING.exec(line)?.[2];
    if (scene && scene !== this.scene) {
      this.scene = scene;
      this._changed();
    }
  }

  /** Decks.log: the full deck of each Arena game started. */
  feedDecks(line) {
    if (ARENA_GAME_DECK.test(line)) {
      this.pendingDeck = { id: null };
      return;
    }
    if (!this.pendingDeck) return;
    let m;
    if ((m = DECK_ID.exec(line))) this.pendingDeck.id = m[1];
    else if ((m = DECK_CODE.exec(line)) && this.pendingDeck.id) {
      if (this.deckCodes[this.pendingDeck.id] !== m[1] || this.gameDeck?.id !== this.pendingDeck.id) {
        this.deckCodes[this.pendingDeck.id] = m[1];
        this._changed();
      }
      // The newest one is the deck of the game being played.
      this.gameDeck = { id: this.pendingDeck.id, code: m[1] };
      this.pendingDeck = null;
    } else if (!/###/.test(line)) this.pendingDeck = null;
  }

  snapshot() {
    return {
      scene: this.scene,
      mode: this.mode,
      deckId: this.deckId,
      hero: this.hero,
      deck: [...this.deck],
      listed: [...this.listed],
      chooses: [...this.chooses],
      heroClicks: [...this.heroClicks],
      redraft: this.redraft ? { ...this.redraft, added: [...this.redraft.added] } : null,
      deckCode: (this.deckId && this.deckCodes[this.deckId]) || null,
      gameDeckCode: this.gameDeck?.code ?? null,
    };
  }
}

/** Reads what a log file has gained since the last call. */
class Tail {
  constructor(file) {
    this.file = file;
    this.offset = 0;
    this.partial = '';
    this.decoder = new StringDecoder('utf8');
  }

  async lines() {
    let stat;
    try {
      stat = await fsp.stat(this.file);
    } catch {
      return [];
    }
    if (stat.size < this.offset) {
      this.offset = 0;
      this.partial = '';
    }
    if (stat.size === this.offset) return [];
    const handle = await fsp.open(this.file, 'r');
    try {
      const length = stat.size - this.offset;
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, this.offset);
      this.offset += bytesRead;
      const text = this.partial + this.decoder.write(buffer.subarray(0, bytesRead));
      const lines = text.split('\n');
      this.partial = lines.pop();
      return lines.map(l => (l.endsWith('\r') ? l.slice(0, -1) : l));
    } finally {
      await handle.close();
    }
  }
}

/** How many earlier Hearthstone sessions are searched for the deck of a run in progress. */
const EARLIER_DECK_SESSIONS = 5;

export class ArenaWatcher extends EventEmitter {
  constructor({ logsDir, pollMs = 500 }) {
    super();
    Object.assign(this, { logsDir, pollMs });
    this.session = null;
    this.parser = new ArenaLogParser();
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

  async _sessions() {
    return (await fsp.readdir(this.logsDir)).filter(n => n.startsWith('Hearthstone_')).sort().map(n => path.join(this.logsDir, n));
  }

  async _tick() {
    const sessions = await this._sessions();
    const session = sessions.at(-1) ?? null;
    if (session && session !== this.session) {
      // A new session means Hearthstone restarted; anything known about the last one is stale.
      this.session = session;
      this.parser = new ArenaLogParser();
      this.arena = new Tail(path.join(session, 'Arena.log'));
      this.loading = new Tail(path.join(session, 'LoadingScreen.log'));
      this.decks = new Tail(path.join(session, 'Decks.log'));
      // A run's last game may have been played before Hearthstone restarted, so its deck is looked up there.
      for (const earlier of sessions.slice(-1 - EARLIER_DECK_SESSIONS, -1)) {
        const text = await fsp.readFile(path.join(earlier, 'Decks.log'), 'utf8').catch(() => '');
        for (const line of text.split(/\r?\n/)) this.parser.feedDecks(line);
      }
    }
    if (!this.session || !fs.existsSync(this.session)) return;
    for (const line of await this.decks.lines()) this.parser.feedDecks(line);
    for (const line of await this.loading.lines()) this.parser.feedLoading(line);
    for (const line of await this.arena.lines()) this.parser.feedArena(line);
    if (this.parser.version !== this.seenVersion) {
      this.seenVersion = this.parser.version;
      this.emit('change');
    }
  }

  snapshot() {
    return this.parser.snapshot();
  }
}
