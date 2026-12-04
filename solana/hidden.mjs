// Hidden coins: removed from every public surface (markets, cooking, feed, stats, search, coin page, OG) while the keeper
// keeps honouring their on-chain obligations (holders of a hidden coin still get paid). Managed by `npm run solana:hide`.
import fs from 'node:fs';
import path from 'node:path';
import { readJsonSafe, atomicWrite } from './fsutil.mjs';
const file = () => path.resolve(process.env.SOLANA_HIDDEN_FILE || path.join(path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')), 'hidden-mints.json'));
let cache = { at: 0, set: new Set() };
export function hiddenSet() {
  if (Date.now() - cache.at < 5000) return cache.set;
  const env = String(process.env.SOLANA_HIDDEN_MINTS || '').split(',').map(s => s.trim()).filter(Boolean); const disk = readJsonSafe(file(), []); const set = new Set([...env, ...(Array.isArray(disk) ? disk : [])]);
  cache = { at: Date.now(), set }; return set;
}
export const isHidden = (mintOrPool, launches = []) => { const s = hiddenSet(); if (!s.size) return false; if (s.has(mintOrPool)) return true; const l = launches.find(x => x.pool === mintOrPool || x.mint === mintOrPool); return Boolean(l && (s.has(l.mint) || s.has(l.pool))); };
export function setHidden(mint, hidden = true) { const disk = new Set(readJsonSafe(file(), []) || []); if (hidden) disk.add(mint); else disk.delete(mint); fs.mkdirSync(path.dirname(file()), { recursive: true }); atomicWrite(file(), JSON.stringify([...disk])); cache = { at: 0, set: new Set() }; return [...disk]; }
