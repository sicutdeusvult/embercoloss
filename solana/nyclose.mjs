// ui.257 · The New York closing bell as a clock: 16:00 America/New_York, Monday to Friday (EST or EDT, whichever the date is in). The IPO Bell
// module pays once per close: `lastClose(ts)` is the most recent close at or before ts (the round's slot), `nextClose(ts)` the first one after.
// Pure; uses the runtime's time zone database through Intl (every Node that ships ICU, every browser). Exchange holidays are ignored on purpose:
// a holiday's "close" is a day the fees simply carry to the next one, like a weekend.
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
/** The New York wall-clock parts of a unix second. */
export function nyParts(ts) { const p = Object.fromEntries(fmt.formatToParts(new Date(ts * 1000)).filter(x => x.type !== 'literal').map(x => [x.type, x.value])); return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute), wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) }; }
/** The unix second of a New York wall-clock time (y, m, d at h:00). */
export function nyWallToTs(y, m, d, h = 16) { const target = Date.UTC(y, m - 1, d, h, 0, 0) / 1000; let guess = target; for (let i = 0; i < 3; i++) { const p = nyParts(guess); const wall = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, 0) / 1000; const diff = wall - target; if (!diff) break; guess -= diff; } return guess; }
const isWeekday = wd => wd >= 1 && wd <= 5;
const dayBefore = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d) - 86400_000); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };
const dayAfter = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d) + 86400_000); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };
/** The most recent weekday 16:00 New York at or before ts (unix seconds). */
export function lastClose(ts) {
  let { y, m, d } = nyParts(ts); let c = nyWallToTs(y, m, d); if (c > ts) [y, m, d] = dayBefore(y, m, d);
  for (let i = 0; i < 8; i++) { c = nyWallToTs(y, m, d); if (isWeekday(nyParts(c).wd) && c <= ts) return c; [y, m, d] = dayBefore(y, m, d); }
  return c;
}
/** The first weekday 16:00 New York strictly after ts. */
export function nextClose(ts) {
  let { y, m, d } = nyParts(ts); let c = nyWallToTs(y, m, d); if (c <= ts) [y, m, d] = dayAfter(y, m, d);
  for (let i = 0; i < 8; i++) { c = nyWallToTs(y, m, d); if (isWeekday(nyParts(c).wd) && c > ts) return c; [y, m, d] = dayAfter(y, m, d); }
  return c;
}
/** True while New York's regular session is open (09:30 to 16:00, weekdays). */
export function nyOpen(ts) { const p = nyParts(ts); return isWeekday(p.wd) && (p.h > 9 || (p.h === 9 && p.min >= 30)) && p.h < 16; }
