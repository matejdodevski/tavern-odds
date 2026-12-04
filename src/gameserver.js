// Which game server Hearthstone is playing on. GameNetLogger.log sits beside Power.log, is written without
// any log.config entry, and names the server each time the client connects or reconnects to a game.
import fsp from 'node:fs/promises';
import path from 'node:path';

const ADDRESS = /Network\.GotoGameServe\w*\(\) - address=\s*(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})/g;

/** The last server named in the log text, as "ip:port", or null. */
export function lastGameServer(text) {
  let found = null;
  for (const match of String(text).matchAll(ADDRESS)) found = `${match[1]}:${match[2]}`;
  return found;
}

/** Reads the server for the session that wrote this Power.log. */
export async function gameServerFor(powerLog) {
  if (!powerLog) return null;
  try {
    return lastGameServer(await fsp.readFile(path.join(path.dirname(powerLog), 'GameNetLogger.log'), 'utf8'));
  } catch {
    return null;
  }
}
