import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.TAVERN_ODDS_DATA ? path.resolve(process.env.TAVERN_ODDS_DATA) : path.join(ROOT, 'data');
export const SNAPSHOT_DIR = path.join(DATA_DIR, 'snapshot');
export const ART_DIR = path.join(DATA_DIR, 'art');
/** Whole card pictures, shown when you rest the cursor on a card in the Arena deck list. */
export const RENDER_DIR = path.join(DATA_DIR, 'renders');
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const PORT = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7) || process.env.PORT || 4873);

// A bracket means "the top N% of players by MMR". 100 is everyone.
export const BRACKETS = [100, 50, 25, 10, 1];
export const PERIODS = ['last-patch', 'past-seven', 'past-three'];
export const MODES = ['solo', 'duo'];

export const TRIBES = {
  11: 'Undead', 14: 'Murloc', 15: 'Demon', 17: 'Mech', 18: 'Elemental',
  20: 'Beast', 23: 'Pirate', 24: 'Dragon', 43: 'Quilboar', 92: 'Naga', 126: 'Aberration',
};

const REG_KEY = 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Hearthstone';

function installDirFromRegistry() {
  try {
    const out = execFileSync('reg', ['query', REG_KEY, '/v', 'InstallLocation'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.match(/InstallLocation\s+REG_SZ\s+(.+)/)?.[1]?.trim() ?? null;
  } catch {
    return null;
  }
}

export function findLogsDir() {
  const candidates = [
    process.env.HS_DIR,
    installDirFromRegistry(),
    'C:\\Program Files (x86)\\Hearthstone',
    'C:\\Program Files\\Hearthstone',
  ].filter(Boolean);
  for (const dir of candidates) {
    const logs = path.join(dir, 'Logs');
    if (fs.existsSync(logs)) return logs;
  }
  return null;
}

export function findHdtDir() {
  const dir = path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'HearthstoneDeckTracker');
  return fs.existsSync(dir) ? dir : null;
}

/** Hearthstone only writes Power.log when log.config asks for it; HDT normally sets this up. */
export function powerLogEnabled() {
  const cfg = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Blizzard', 'Hearthstone', 'log.config');
  try {
    const section = fs.readFileSync(cfg, 'utf8').match(/\[Power\][^[]*/)?.[0] ?? '';
    return /FilePrinting\s*=\s*true/i.test(section) && /LogLevel\s*=\s*1/.test(section);
  } catch {
    return false;
  }
}
