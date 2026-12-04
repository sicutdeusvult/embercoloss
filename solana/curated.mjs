// Curated launches: coins the Ember Curve team has reviewed and put its mark on. Any coin can still launch; this is an editorial flag that only an admin wallet
// can set (server.mjs /admin/coin, signed). Pure functions, so the rules below are tested without a server.
export const CURATED_NOTE_MAX = 280;
const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Apply the curation fields of an admin edit to a launch record. Returns the list of fields it changed. Rules: the date is set ONCE, when the mark is first given
 *  (editing the note later does not make a coin look newly curated) · taking the mark away clears the note and the date · a hidden coin cannot carry the mark. */
export function applyCuration(l, f = {}, { wallet = '', now = Math.floor(Date.now() / 1000) } = {}) {
  const changed = []; const was = Boolean(l.curated);
  if ('curated' in f) { const want = Boolean(f.curated) && !l.hidden; if (want !== was) { if (want) { l.curated = true; l.curatedAt = now; l.curatedBy = wallet; } else { delete l.curated; delete l.curatedAt; delete l.curatedBy; delete l.curatedNote; } changed.push('curated'); } }
  if ('curatedNote' in f && l.curated) { const note = clean(f.curatedNote, CURATED_NOTE_MAX); if (note !== (l.curatedNote || '')) { if (note) l.curatedNote = note; else delete l.curatedNote; changed.push('curatedNote'); } }
  if (l.hidden && l.curated) { delete l.curated; delete l.curatedAt; delete l.curatedBy; delete l.curatedNote; if (!changed.includes('curated')) changed.push('curated'); }
  return changed;
}
/** What the public market row carries. The admin wallet that gave the mark is never exposed. */
export const curatedRow = l => (l?.curated && !l.hidden ? { curated: true, curatedNote: l.curatedNote || '', curatedAt: Number(l.curatedAt || 0) } : { curated: false });
