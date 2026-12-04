// Arena data that is only worth fetching once you play Arena: each class's card stats, and a fingerprint of each
// card's portrait for recognising the cards on offer. Both are fetched the first time a draft needs them and kept
// on disk, so nobody who never drafts downloads any of it.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, SNAPSHOT_DIR } from './config.js';
import { arenaCardStatsUrl, fetchJson, readJson, slimArenaCardStats, writeAtomic } from './sync.js';
import { decodePng } from './png.js';
import { GRID, HERO_PORTRAIT, PORTRAIT, renderSignature } from './cardmatch.js';

const STATS_MAX_AGE_MS = 12 * 3_600_000;
const RETRY_AFTER_MS = 5 * 60_000;
const RENDER = id => `https://art.hearthstonejson.com/v1/render/latest/enUS/128x/${id}.png`;
const RENDER_CONCURRENCY = 6;
const PORTRAITS_FILE = path.join(DATA_DIR, 'arena-portraits.json');
const SIGNATURE_LENGTH = GRID.cols * GRID.rows * 3;

/** Signatures are stored as signed bytes: plenty of precision for a correlation, a quarter of the size. */
const keyOf = (id, kind) => (kind === 'hero' ? `hero:${id}` : id);
const PACK_SCALE = 127 * 4; // signature values rarely pass ±0.25
export const pack = signature => Buffer.from(Int8Array.from(signature, v => Math.max(-127, Math.min(127, Math.round(v * PACK_SCALE)))).buffer).toString('base64');
export const unpack = text => {
  const raw = Buffer.from(text, 'base64');
  return Float32Array.from(new Int8Array(raw.buffer, raw.byteOffset, raw.length), v => v / PACK_SCALE);
};

export class ArenaData {
  constructor({ snapshotDir = SNAPSHOT_DIR, portraitsFile = PORTRAITS_FILE, fetchStats = fetchJson, fetchRender = defaultFetchRender } = {}) {
    Object.assign(this, { snapshotDir, portraitsFile, fetchStats, fetchRender });
    this.stats = new Map(); // "mode/context" -> slim stats
    this.loading = new Map();
    this.failedAt = new Map();
    this.signatures = null; // id -> Float32Array
    this.missingRenders = new Set();
    this.queue = [];
    this.queued = new Set();
    this.active = 0;
    this.dirty = false;
    this.saveTimer = null;
  }

  _file(mode, context) {
    return path.join(this.snapshotDir, `arena-stats-${mode}-${context}.json`);
  }

  /** A class's card stats if they are on hand; fetches or refreshes them in the background otherwise. */
  cardStats(mode, context) {
    const key = `${mode}/${context}`;
    const held = this.stats.get(key);
    if (!held || Date.now() - held.fetchedAt > STATS_MAX_AGE_MS) this._load(mode, context);
    return held?.data ?? null;
  }

  /** Resolves once a class's stats are loaded, or failed to load. */
  async ensureStats(mode, context) {
    this.cardStats(mode, context);
    await this.loading.get(`${mode}/${context}`);
    return this.stats.get(`${mode}/${context}`)?.data ?? null;
  }

  _load(mode, context) {
    const key = `${mode}/${context}`;
    if (this.loading.has(key)) return;
    if (Date.now() - (this.failedAt.get(key) ?? 0) < RETRY_AFTER_MS) return;
    const file = this._file(mode, context);
    const job = (async () => {
      const onDisk = await readJson(file);
      if (onDisk?.fetchedAt && !this.stats.has(key)) this.stats.set(key, { data: onDisk, fetchedAt: Date.parse(onDisk.fetchedAt) });
      if (onDisk?.fetchedAt && Date.now() - Date.parse(onDisk.fetchedAt) < STATS_MAX_AGE_MS) return;
      try {
        const got = await this.fetchStats(arenaCardStatsUrl(mode, context));
        const data = { ...slimArenaCardStats(got.json), fetchedAt: new Date().toISOString() };
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await writeAtomic(file, JSON.stringify(data));
        this.stats.set(key, { data, fetchedAt: Date.now() });
      } catch {
        // Keep whatever copy is on disk; try again a little later.
        this.failedAt.set(key, Date.now());
      }
    })().finally(() => this.loading.delete(key));
    this.loading.set(key, job);
  }

  _loadSignatures() {
    if (this.signatures) return;
    this.signatures = new Map();
    try {
      const saved = JSON.parse(fs.readFileSync(this.portraitsFile, 'utf8'));
      for (const [id, text] of Object.entries(saved.cards ?? {})) {
        const signature = unpack(text);
        if (signature.length === SIGNATURE_LENGTH) this.signatures.set(id, signature);
      }
    } catch {
      // first draft: nothing saved yet
    }
  }

  /**
   * Portrait fingerprints for these cards, as far as they are ready. The rest are fetched in the background,
   * `first` ones first. A hero's fingerprint covers the art in its arch, so heroes are kept apart from cards.
   * @param {'card' | 'hero'} kind
   */
  portraits(ids, first = [], kind = 'card') {
    this._loadSignatures();
    const ready = new Map();
    for (const id of new Set([...first, ...ids])) {
      const key = keyOf(id, kind);
      const signature = this.signatures.get(key);
      if (signature) ready.set(id, signature);
      else if (!this.missingRenders.has(id) && !this.queued.has(key)) {
        this.queued.add(key);
        const job = { key, id, kind };
        if (first.includes(id)) this.queue.unshift(job);
        else this.queue.push(job);
      }
    }
    this._pump();
    return ready;
  }

  /** How many of these cards still lack a fingerprint. */
  pendingPortraits(ids, kind = 'card') {
    this._loadSignatures();
    return ids.filter(id => !this.signatures.has(keyOf(id, kind)) && !this.missingRenders.has(id)).length;
  }

  _pump() {
    while (this.active < RENDER_CONCURRENCY && this.queue.length) {
      const { key, id, kind } = this.queue.shift();
      this.active++;
      this.fetchRender(id)
        .then(png => {
          this.signatures.set(key, renderSignature(decodePng(png), kind === 'hero' ? HERO_PORTRAIT : PORTRAIT));
          this.dirty = true;
          this._scheduleSave();
        })
        .catch(() => this.missingRenders.add(id))
        .finally(() => {
          this.active--;
          this.queued.delete(key);
          this._pump();
        });
    }
  }

  _scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.savePortraits().catch(() => {});
    }, 3000);
    this.saveTimer.unref?.();
  }

  async savePortraits() {
    if (!this.dirty || !this.signatures) return;
    this.dirty = false;
    const cards = Object.fromEntries([...this.signatures].map(([id, signature]) => [id, pack(signature)]));
    await fsp.mkdir(path.dirname(this.portraitsFile), { recursive: true });
    await writeAtomic(this.portraitsFile, JSON.stringify({ grid: GRID, cards }));
  }
}

async function defaultFetchRender(id) {
  const res = await fetch(RENDER(id), { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'tavern-odds/1.0 (personal stats companion)' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
