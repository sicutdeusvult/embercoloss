// Crash-safe JSON persistence. Every state file is written to a temp file and renamed into place (atomic on POSIX), a
// rotating .bak is kept, and reads retry briefly so a reader can never observe a half-written file as "empty".
import fs from 'node:fs';
import path from 'node:path';

export function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`; fs.writeFileSync(tmp, text);
  try { if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`); } catch {}
  fs.renameSync(tmp, file);
}
export function readJsonSafe(file, fallback, { tries = 4 } = {}) {
  for (let i = 0; i < tries; i++) {
    try { if (!fs.existsSync(file)) return fallback; return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (i === tries - 1) { try { const bak = JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')); console.warn(`[fs] ${path.basename(file)} unreadable (${String(e?.message || e).slice(0, 60)}), using .bak`); return bak; } catch { return fallback; } } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); }
  }
  return fallback;
}
