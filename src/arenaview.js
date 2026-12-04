// The Arena part of the live view: what to draft and what to keep. The draft screen's three cards are read from
// the screen by the overlay (the log never names them), matched here, then ranked by win rate and curve.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { CLASSES, CLOSE_PICK, DECK_SIZE, RUN_LIMITS, classStandouts, curveOf, decodeDeck, likelyCards, mulliganAdvice, rankPicks, redraftCuts, runShares } from './arena.js';
import { HERO_PORTRAIT, PORTRAIT, identify } from './cardmatch.js';
import { PICKING_MODES } from './arenalog.js';
import { encodePng } from './png.js';

/**
 * Where the draft cards sit, in the overlay's frame: 1080 units tall, x measured from the window's centre.
 * Measured by aligning Arena Tracker's screenshots of the draft board (one per Arena mode, the same layout) and
 * card renders onto a 1920x1080 screenshot of the user's own draft screen from 14 November 2026. `x` is the left
 * edge of the first card's render, and a 256-pixel render appears `renderScale` units per pixel.
 * overlay/ArenaStage.cs places the badges from the same numbers.
 */
export const DRAFT_LAYOUT = { x: -585.9, y: 168.4, step: 280.6, renderScale: 1.1465, slots: 3, region: PORTRAIT };
/** The hero choice before the draft, measured the same way: three hero renders aligned on that screenshot. */
export const HERO_LAYOUT = { x: -687.0, y: 99.3, step: 307.5, renderScale: 1.556, slots: 3, region: HERO_PORTRAIT };
/** The capture around each portrait, as a share of its size, so a slightly different layout is still found. */
const CAPTURE_MARGIN = { x: 0.3, y: 0.25 };
/** Pixels sent per frame unit: a portrait arrives about 54 pixels wide, plenty for the 12-cell grid. */
export const CAPTURE_SCALE = 0.5;
/** A card counts as read once two captures in a row agree on it. */
const AGREEING_READS = 2;
/** After this long without reading every card, the overlay says so. */
const UNREADABLE_AFTER_MS = 8000;

export function portraitBox(slot, layout = DRAFT_LAYOUT) {
  const s = layout.renderScale;
  const r = layout.region;
  return {
    x: layout.x + slot * layout.step + r.x * s,
    y: layout.y + r.y * s,
    width: r.width * s,
    height: r.height * s,
  };
}

export function captureBox(slot, layout = DRAFT_LAYOUT) {
  const p = portraitBox(slot, layout);
  return {
    slot,
    x: p.x - CAPTURE_MARGIN.x * p.width,
    y: p.y - CAPTURE_MARGIN.y * p.height,
    width: p.width * (1 + 2 * CAPTURE_MARGIN.x),
    height: p.height * (1 + 2 * CAPTURE_MARGIN.y),
  };
}

/** Where the portrait should be inside a capture of `width` by `height` pixels. */
export function expectedInCapture(width, height, layout = DRAFT_LAYOUT) {
  const box = captureBox(0, layout);
  const sx = width / box.width;
  const sy = height / box.height;
  const p = portraitBox(0, layout);
  return { x: (p.x - box.x) * sx, y: (p.y - box.y) * sy, width: p.width * sx, height: p.height * sy };
}

const newOffer = (base, layout, now, seq = 0) => ({ base, seq, key: `${base}:${seq}`, layout, since: now, gone: 0, slots: Array.from({ length: layout.slots }, () => ({ id: null, last: null, streak: 0 })) });

/**
 * A card already read must still score this well where it was, or the screen has moved on. Golden cards score
 * about 0.7 and a different card at most about 0.57.
 */
const STILL_THERE = 0.6;

/**
 * A card can change while in the deck (some cards transform the deck), so a card or two leaving the deck that the
 * list doesn't hold is allowed before the list is taken for another deck's.
 */
const STRANGERS_ALLOWED = 2;

/** Cards drafted after a loss in the Underground, before the deck is edited back to 30. */
export const REDRAFT_PICKS = 5;
const UNDERGROUND = 'arena-underground';

/** Copies of one card in a list of cut-advice rows become one row with a count. */
function grouped(rows) {
  const out = [];
  for (const row of rows) {
    const held = out.find(r => r.id === row.id);
    if (held) held.count++;
    else out.push({ id: row.id, name: row.name, cost: row.cost, drawnWinrate: row.drawnWinrate, quality: row.quality, curve: row.curve, value: row.value, note: row.note, games: row.games, source: row.source, count: 1 });
  }
  return out;
}

const sameCards = (a, b) => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every(id => right.has(id));
};

/**
 * The deck so far, from the cards Hearthstone lists when the Arena screen opens plus the cards clicked since.
 * The first pick is a Legendary group, and there every group you open to look at is logged as if picked. So until
 * a card that is not a Legendary is clicked, each Legendary replaces the one before, and only the last one counts.
 * @returns {{ deck: string[], grouping: boolean, tentative: string | null }}
 */
export function confirmedDeck(listed, chooses, rarityOf) {
  const deck = [...listed];
  let grouping = deck.length === 0;
  let tentative = null;
  for (const id of chooses) {
    if (grouping && rarityOf(id) === 'LEGENDARY') {
      tentative = id;
      continue;
    }
    if (grouping && tentative) deck.push(tentative);
    grouping = false;
    deck.push(id);
  }
  return { deck, grouping, tentative };
}

export class ArenaAdvisor {
  /** @param {{ dumpDir?: string }} options where to save a capture that could not be read, for checking the layout */
  constructor({ store, data, now = () => Date.now(), dumpDir = null }) {
    Object.assign(this, { store, data, now, dumpDir });
    this.offer = null;
  }

  /** id -> { dbf, name, cost, cls, rarity, type } */
  cards() {
    return this.store._memo('arena-card-map', () => {
      const raw = this.store.read('arena-cards')?.cards ?? {};
      return new Map(Object.entries(raw).map(([id, [dbf, name, cost, cls, rarity, type]]) => [id, { dbf, name, cost, cls, rarity, type }]));
    });
  }

  /** dbf id -> card id, for reading deck codes. */
  _byDbf() {
    return this.store._memo('arena-card-dbf', () => new Map([...this.cards()].map(([id, card]) => [card.dbf, id])));
  }

  /**
   * The deck with every copy. Arena.log lists each card once however many copies there are, so the deck code
   * Decks.log wrote when the deck's last game started is used, as long as it still holds the cards listed.
   * @returns {{ deck: string[], exact: boolean }}
   */
  _fullDeck(draft) {
    const listed = draft.listed?.length ? draft.listed : draft.deck ?? [];
    if (draft.deckCode) {
      try {
        const byDbf = this._byDbf();
        const ids = decodeDeck(draft.deckCode).map(dbf => byDbf.get(dbf));
        if (ids.every(Boolean) && (!listed.length || sameCards(ids, listed))) return { deck: ids, exact: true };
      } catch {
        // an unreadable code: fall back on the listing
      }
    }
    return { deck: [...new Set(listed)], exact: false };
  }

  classOf(heroCardId) {
    const cls = this.cards().get(heroCardId)?.cls ?? null;
    if (cls && CLASSES.includes(cls)) return cls;
    // Hero skins are filed under their class's base hero, HERO_01 to HERO_11, which share a prefix with them.
    const base = /^HERO_\d+/.exec(heroCardId ?? '')?.[0];
    const fromBase = base ? this.cards().get(base)?.cls : null;
    return fromBase && CLASSES.includes(fromBase) ? fromBase : null;
  }

  _classWinrate(mode, cls) {
    const entry = this.store.read(`arena-classes-${mode}`)?.classes?.[cls];
    return entry?.games ? entry.wins / entry.games : 0.5;
  }

  _target(cls) {
    const curves = this.store.read('arena-curves')?.curves ?? {};
    return curves[cls]?.curve ?? curves.all?.curve ?? null;
  }

  /** The cards this class can be offered: every card its drafters have played this patch, one id per card name. */
  _pool(classStats, globalStats, cls) {
    const cards = this.cards();
    const source = classStats?.cards ?? Object.fromEntries(Object.entries(globalStats?.cards ?? {}).filter(([id]) => {
      const owner = cards.get(id)?.cls;
      return owner === cls || owner === 'neutral';
    }));
    const byName = new Map();
    for (const [id, stat] of Object.entries(source)) {
      const name = cards.get(id)?.name ?? id;
      const held = byName.get(name);
      if (!held || stat.dr[0] > held.drawn) byName.set(name, { id, drawn: stat.dr[0] });
    }
    return [...byName.values()].map(v => v.id);
  }

  /**
   * The Arena view, or null when Hearthstone is showing neither the draft nor an Arena mulligan.
   * @param {{ scene, mode, deckId, hero, deck }} draft from Arena.log
   * @param {object} game the Power.log state, when it is an Arena game
   */
  view(draft, game, arenaMode) {
    // The redraft's new cards are in, and the deck is being edited back to 30.
    if (draft?.scene === 'DRAFT' && draft.hero && draft.redraft?.done && draft.redraft.added.length) return this._cutsView(draft);
    if (draft?.scene === 'DRAFT' && PICKING_MODES.has(draft.mode)) {
      if (draft.hero) return this._draftView(draft, arenaMode);
      if (draft.deckId) return this._heroView(draft, arenaMode);
    }
    this.offer = null;
    if (game?.arena && game.status === 'arena-game') {
      const deck = this._gameDeck(draft, game);
      const opponent = this._opponentView(game, game.arenaMode ?? arenaMode);
      const mulligan = game.mulligan ? this._mulliganView(game, arenaMode) : null;
      if (mulligan) return { ...mulligan, arena: { ...mulligan.arena, deck, opponent } };
      if (deck || opponent) return { status: 'arena-game', arena: { phase: 'game', mode: game.arenaMode ?? arenaMode, className: this.classOf(game.hero), statsReady: true, deck, opponent } };
    }
    return null;
  }

  /**
   * The cards the opponent most likely brought, from how often their class's decks hold each one, with the ones
   * they have already played marked. Their mana says which they could play next: on your turn, one more crystal
   * than they have now.
   */
  _opponentView(game, mode) {
    const cls = this.classOf(game.opponentHero);
    if (!cls) return null;
    const classStats = this.data.cardStats(mode, cls);
    const classGames = this.store.read(`arena-classes-${mode}`)?.classes?.[cls]?.games ?? 0;
    const likely = classStats
      ? this.store._memo(`arena-likely:${mode}:${cls}:${classStats.updated}:${classGames}`, () => likelyCards(cls, { cards: this.cards(), classStats, classGames }))
      : [];
    // Seen cards are matched by name, since the game may log a Core reprint under another id than the stats use.
    const seen = new Map();
    for (const [id, count] of Object.entries(game.opponentSeen ?? {})) {
      const name = this.cards().get(id)?.name;
      if (name) seen.set(name, (seen.get(name) ?? 0) + count);
    }
    const mana = game.opponentMana ?? 0;
    return {
      className: cls,
      statsReady: !!classStats,
      mana: game.opponentTurn ? mana : Math.min(10, mana + 1),
      theirTurn: !!game.opponentTurn,
      cards: likely.map(card => ({ ...card, seen: seen.get(card.name) ?? 0 })),
    };
  }

  /**
   * Your deck list during an Arena game: every card you brought, and how many of each are still in the deck. The
   * list is the deck code Decks.log wrote as the game started; Power.log says which cards have left the deck.
   */
  _gameDeck(draft, game) {
    if (!draft?.gameDeckCode || !game.deck) return null;
    let ids;
    try {
      const byDbf = this._byDbf();
      ids = decodeDeck(draft.gameDeckCode).map(dbf => byDbf.get(dbf)).filter(Boolean);
    } catch {
      return null;
    }
    const cards = this.cards();
    const rows = new Map();
    for (const id of ids) {
      const card = cards.get(id);
      const row = rows.get(id) ?? { id, name: card?.name ?? id, cost: card?.cost ?? null, rarity: card?.rarity ?? null, count: 0, left: 0 };
      row.count++;
      rows.set(id, row);
    }
    // Cards leaving the deck that the list doesn't hold mean the list is some other deck's.
    const strangers = Object.keys(game.deck.gone).filter(id => !rows.has(id));
    if (strangers.length > STRANGERS_ALLOWED) return null;
    for (const row of rows.values()) row.left = Math.max(0, row.count - (game.deck.gone[row.id] ?? 0));
    const list = [...rows.values()].sort((a, b) => (a.cost ?? 99) - (b.cost ?? 99) || a.name.localeCompare(b.name));
    return { cards: list, inDeck: game.deck.inDeck, size: ids.length };
  }

  _draftView(draft, mode) {
    const cls = this.classOf(draft.hero);
    if (!cls) return null;
    // Only the Underground redrafts, so its numbers apply whatever Arena was played last.
    const redraft = draft.redraft && !draft.redraft.done ? draft.redraft : null;
    if (redraft) mode = UNDERGROUND;
    const classStats = this.data.cardStats(mode, cls);
    const globalStats = this.data.cardStats(mode, 'global');
    const cards = this.cards();
    const rarity = id => cards.get(id)?.rarity;
    const confirmed = confirmedDeck(draft.listed ?? draft.deck ?? [], draft.listed ? draft.chooses ?? [] : [], rarity);
    // Once the screen has moved on from the Legendary groups, the last group looked at is the one taken.
    const groupTaken = confirmed.grouping && confirmed.tentative && this.groupTaken === draft.deckId;
    const full = redraft ? this._fullDeck(draft) : null;
    const deck = redraft ? [...full.deck, ...redraft.added] : groupTaken ? [confirmed.tentative] : confirmed.deck;
    const base = redraft ? `${draft.deckId}:redraft:${redraft.id}:${redraft.added.length}` : `${draft.deckId}:${draft.mode}:${deck.length}`;
    if (this.offer?.base !== base) this.offer = newOffer(base, DRAFT_LAYOUT, this.now());

    const pool = this._pool(classStats, globalStats, cls);
    // The first pick is a Legendary group, so its fingerprints are fetched first.
    const legendaries = pool.filter(id => rarity(id) === 'LEGENDARY');
    this.offer.candidates = this.data.portraits(pool, !redraft && confirmed.grouping && !groupTaken ? legendaries : []);
    const pending = this.data.pendingPortraits(pool);

    const read = this.offer.slots.every(s => s.id);
    const options = this.offer.slots.flatMap((s, slot) => (s.id ? [{ id: s.id, slot }] : []));
    if (options.length) this.readIn = draft.deckId;
    if (!redraft && confirmed.grouping && confirmed.tentative && options.length && options.every(o => rarity(o.id) !== 'LEGENDARY')) this.groupTaken = draft.deckId;
    const target = this._target(cls);
    const classWinrate = this._classWinrate(mode, cls);
    const ranked = options.length ? rankPicks(options, { cards, classStats, globalStats, classWinrate, deck, target }) : [];
    if (redraft) {
      // Whether the card would be among the best 30 of everything you could end up with.
      for (const row of ranked) {
        if (row.score == null) continue;
        const { kept } = redraftCuts(full.deck, [...redraft.added, row.id], { cards, classStats, globalStats, classWinrate, target });
        const index = full.deck.length + redraft.added.length;
        row.note = kept.some(k => k.index === index) ? 'Makes your best 30' : 'Misses your best 30';
      }
    }
    return {
      status: 'arena-draft',
      arena: {
        phase: 'draft',
        mode,
        className: cls,
        pick: redraft ? Math.min(redraft.added.length + 1, REDRAFT_PICKS) : Math.min(deck.length + 1, DECK_SIZE),
        picks: redraft ? REDRAFT_PICKS : DECK_SIZE,
        redraft: !!redraft,
        options: ranked,
        missing: this.offer.slots.map((s, slot) => (s.id ? null : slot)).filter(slot => slot != null),
        statsReady: !!(classStats || globalStats),
        loadingPortraits: pending,
        unreadable: this._unreadable(draft.deckId, options.length),
        curve: { have: curveOf(deck.map(id => cards.get(id)?.cost ?? 0)), target },
        capture: this._captureRequest(),
      },
    };
  }

  /**
   * After a loss in the Underground: the five new cards are drafted, and the deck goes back to 30. Which cards to
   * take out, which new ones to put in, and which new ones to leave out. The log does not show the edit itself.
   */
  _cutsView(draft) {
    this.offer = null;
    const mode = UNDERGROUND;
    const cls = this.classOf(draft.hero);
    if (!cls) return null;
    const classStats = this.data.cardStats(mode, cls);
    const globalStats = this.data.cardStats(mode, 'global');
    const cards = this.cards();
    const full = this._fullDeck(draft);
    const classWinrate = this._classWinrate(mode, cls);
    const target = this._target(cls);
    const { cuts, kept } = redraftCuts(full.deck, draft.redraft.added, { cards, classStats, globalStats, classWinrate, target });
    // The last card cut against the weakest card kept: the decision that could easily go the other way.
    const lastCut = cuts.at(-1);
    const weakest = kept[0];
    const close = lastCut && weakest && weakest.value - lastCut.value < CLOSE_PICK && lastCut.id !== weakest.id ? { out: lastCut.name, in: weakest.name } : null;
    return {
      status: 'arena-draft',
      arena: {
        phase: 'cuts',
        mode,
        className: cls,
        classWinrate: 100 * classWinrate,
        // A cut's curve note only when the curve argued for cutting it: too many cards of its cost.
        takeOut: grouped(cuts.filter(c => !c.isNew).map(c => ({ ...c, note: c.curve < 0 ? c.note : null }))),
        putIn: grouped(kept.filter(k => k.isNew).sort((a, b) => b.value - a.value)),
        leaveOut: grouped(cuts.filter(c => c.isNew)),
        close,
        exact: full.exact,
        statsReady: !!(classStats || globalStats),
        curve: { have: curveOf(kept.map(k => k.cost ?? 0)), target },
      },
    };
  }

  /**
   * True when a card has stayed unreadable for a while. Once this draft has been read at all, a screen with nothing
   * readable is the game between picks or showing one card up close, not a fault worth a warning.
   */
  _unreadable(deckId, readCount) {
    const offer = this.offer;
    // Counted from the first capture, not from when the pick appeared: nothing is captured while Hearthstone is behind another window.
    if (offer.slots.every(s => s.id) || offer.firstCapture == null || this.now() - offer.firstCapture <= UNREADABLE_AFTER_MS) return false;
    return readCount > 0 || this.readIn !== deckId;
  }

  /** Unread cards are read; cards already read are checked, so a new offer on screen is noticed even when the log is silent. */
  _captureRequest() {
    const offer = this.offer;
    return { key: offer.key, scale: CAPTURE_SCALE, boxes: offer.slots.map((s, slot) => captureBox(slot, offer.layout)) };
  }

  /** Every hero portrait a class can be offered with: its base hero and every skin. */
  _heroPool() {
    return this.store._memo('arena-hero-pool', () =>
      [...this.cards()].filter(([id, c]) => c.type === 'HERO' && /^HERO_\d+/.test(id) && CLASSES.includes(c.cls)).map(([id]) => id));
  }

  /**
   * The hero choice before the draft. The log names a hero only once you click it, so the three on offer are read
   * from the screen like the draft cards, and each is rated by its class's win rate in this Arena mode. Each also
   * carries its class's share of runs and its best cards, whose stats are fetched now, ready for the draft.
   */
  _heroView(draft, mode) {
    const base = `${draft.deckId}:heroes`;
    if (this.offer?.base !== base) this.offer = newOffer(base, HERO_LAYOUT, this.now());
    const pool = this._heroPool();
    // A hero you clicked is certainly on offer, so its picture is fetched first; base heroes next, as the most common.
    const first = [...(draft.heroClicks ?? []), ...pool.filter(id => /^HERO_\d+$/.test(id))];
    this.offer.candidates = this.data.portraits(pool, first, 'hero');
    const classes = this.store.read(`arena-classes-${mode}`)?.classes ?? {};
    const shares = runShares(classes, RUN_LIMITS[mode] ?? RUN_LIMITS.arena);

    const rows = this.offer.slots.flatMap((s, slot) => {
      if (!s.id) return [];
      const cls = this.classOf(s.id);
      const entry = classes[cls];
      return [{
        id: s.id,
        slot,
        className: cls,
        name: this.cards().get(s.id)?.name ?? s.id,
        winrate: entry?.games ? (100 * entry.wins) / entry.games : null,
        games: entry?.games ?? 0,
        runShare: shares[cls] ?? null,
        standouts: this._standouts(mode, cls),
      }];
    });
    const scored = rows.filter(r => r.winrate != null).sort((a, b) => b.winrate - a.winrate);
    for (const row of rows) {
      row.gap = row.winrate == null ? null : scored[0].winrate - row.winrate;
      row.verdict = row.winrate == null ? 'unknown' : row === scored[0] ? 'best' : row.gap < CLOSE_PICK ? 'close' : 'weaker';
    }
    return {
      status: 'arena-draft',
      arena: {
        phase: 'heroes',
        mode,
        className: null,
        pick: 0,
        picks: DECK_SIZE,
        options: [...scored, ...rows.filter(r => r.winrate == null)].map(r => ({ ...r, drawnWinrate: r.winrate })),
        missing: this.offer.slots.map((s, slot) => (s.id ? null : slot)).filter(slot => slot != null),
        statsReady: Object.keys(classes).length > 0,
        loadingPortraits: this.data.pendingPortraits(pool, 'hero'),
        unreadable: this._unreadable(draft.deckId, rows.length),
        capture: this._captureRequest(),
      },
    };
  }

  /** A class's best cards, or null while its card stats are still on their way. */
  _standouts(mode, cls) {
    if (!cls) return null;
    const classStats = this.data.cardStats(mode, cls);
    if (!classStats) return null;
    return this.store._memo(`arena-standouts:${mode}:${cls}:${classStats.updated}`, () =>
      classStandouts(cls, { cards: this.cards(), classStats, classWinrate: this._classWinrate(mode, cls) }));
  }

  /**
   * Reads one round of captures from the overlay. Each capture is the area around one card's portrait.
   * @returns {boolean} whether anything new was read
   */
  capture({ key, boxes }) {
    const offer = this.offer;
    if (!offer || offer.key !== key || !offer.candidates?.size) return false;
    offer.firstCapture ??= this.now();
    let changed = false;
    let checked = 0;
    let gone = 0;
    for (const box of boxes ?? []) {
      const slot = offer.slots[box.slot];
      if (!slot || !(box.width > 0) || !(box.height > 0)) continue;
      const data = Buffer.from(box.rgba ?? '', 'base64');
      if (data.length !== box.width * box.height * 4) continue;
      const image = { width: box.width, height: box.height, data };
      const expected = expectedInCapture(box.width, box.height, offer.layout);
      if (slot.id) {
        const signature = offer.candidates.get(slot.id);
        if (!signature) continue;
        checked++;
        if (identify(image, expected, new Map([[slot.id, signature]])).score < STILL_THERE) gone++;
        continue;
      }
      const heroes = offer.layout === HERO_LAYOUT;
      const result = identify(image, expected, offer.candidates, heroes ? { group: id => this.classOf(id) } : {});
      slot.streak = result.id && result.id === slot.last ? slot.streak + 1 : result.id ? 1 : 0;
      slot.last = result.id;
      slot.score = result.score;
      if (slot.streak >= AGREEING_READS) {
        slot.id = result.id;
        changed = true;
      } else if (!result.id && !slot.dumped && this.dumpDir && this.now() - offer.firstCapture > UNREADABLE_AFTER_MS && offer.candidates.size > 50) {
        // Kept once per pick, so a layout that has drifted can be measured from what the overlay actually saw.
        slot.dumped = true;
        const file = path.join(this.dumpDir, `arena-unreadable-${heroes ? 'hero-' : ''}${box.slot}.png`);
        fsp.mkdir(this.dumpDir, { recursive: true }).then(() => fsp.writeFile(file, encodePng(image))).catch(() => {});
      }
    }
    // Most of the cards read are no longer where they were, twice running: the next pick is up, or a card is shown
    // up close. Either way the badges go, and whatever is on screen is read afresh. One card alone is only hovered.
    offer.gone = checked && gone >= Math.min(2, checked) ? offer.gone + 1 : 0;
    if (offer.gone >= 2) {
      this.offer = { ...newOffer(offer.base, offer.layout, this.now(), offer.seq + 1), candidates: offer.candidates };
      return true;
    }
    return changed;
  }

  _mulliganView(game, mode) {
    const cls = this.classOf(game.hero);
    if (!cls) return null;
    const classStats = this.data.cardStats(mode, cls);
    const globalStats = this.data.cardStats(mode, 'global');
    const opponentClass = this.classOf(game.opponentHero);
    return {
      status: 'arena-mulligan',
      arena: {
        phase: 'mulligan',
        mode,
        className: cls,
        opponentClass,
        options: mulliganAdvice(game.mulligan.map(c => c.cardId), { cards: this.cards(), classStats, globalStats, opponentClass }),
        statsReady: !!(classStats || globalStats),
      },
    };
  }
}
