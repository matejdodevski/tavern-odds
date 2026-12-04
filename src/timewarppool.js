import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * The cards this season's Timewarped Tavern can offer. HearthstoneJSON leaves Battlegrounds pool tags out, but HDT's
 * card definitions carry the game's own tags. Tag 4408 (unnamed there) sits on every card the Tavern offered in the
 * first Season 15 games (39 of 39, 2-3 Dec 2026), on none of the regular shop minions, and on only some of Season 12's
 * Timewarped cards: those that came back. Golden copies are left out.
 */
export const TIMEWARP_POOL_TAG = 4408;

export function timewarpPoolFrom(xml) {
  const ids = [];
  const pooled = new RegExp(`<Tag enumID="${TIMEWARP_POOL_TAG}" name="[^"]*" type="Int" value="1"/>`);
  for (const entity of xml.split('<Entity ').slice(1)) {
    const id = /^CardID="([^"]+)"/.exec(entity)?.[1];
    if (id && !id.endsWith('_G') && pooled.test(entity)) ids.push(id);
  }
  return ids;
}

/**
 * Rewrites the pool file when HDT's card definitions have changed since it was last read. An empty list is written
 * too, so a season without the Tavern does not keep the last one's pool.
 * @returns the number of cards in the pool, or null when HDT's file is missing or unchanged
 */
export async function syncTimewarpPool(hdtDir, outFile, writeAtomic) {
  if (!hdtDir) return null;
  const source = path.join(hdtDir, 'CardDefs', 'CardDefs.base.xml');
  const stat = await fs.stat(source).catch(() => null);
  if (!stat) return null;
  const previous = await fs.readFile(outFile, 'utf8').then(JSON.parse).catch(() => null);
  if (previous?.sourceModified === stat.mtimeMs) return null;
  const ids = timewarpPoolFrom(await fs.readFile(source, 'utf8'));
  await writeAtomic(outFile, JSON.stringify({ sourceModified: stat.mtimeMs, ids }));
  return ids.length;
}
