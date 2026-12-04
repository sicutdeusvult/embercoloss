// HEARTH · the small print can be read.
//
// The classic sheets (styles/app.css, redesign.css, forum.css) set a great many labels in 6 to 11 px. The Hearth look keeps the classic
// sheets underneath and raises every one of those sizes into a range a person reads without leaning in: 10.5 px at the least, 12 px at
// the most, in the same order they had (what was smaller stays smaller, nothing overtakes the 12 px text beside it).
//
// This writes that layer into styles/look-hearth.css between its two markers, from the sheets as they are now. Run it again after
// changing a small size in a classic sheet:
//
//   node scripts/hearth-legible.mjs            rewrite the block
//   node scripts/hearth-legible.mjs --check    exit 1 when the block is not what the sheets ask for (nothing is written)
import fs from 'node:fs'; import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url)); const SHEETS = ['src/styles/app.css', 'src/styles/redesign.css', 'src/styles/forum.css']; const TARGET = 'src/styles/look-hearth.css';
const OPEN = '/* ---------- the small print can be read (written by scripts/hearth-legible.mjs: do not edit by hand) ---------- */'; const CLOSE = '/* ---------- end of the small print ---------- */';
const LOOK = 'html[data-look=hearth]';

/** What a size becomes. Under 5.5 px it is a mark inside a drawing, not text to read: left alone. 12 px and over is left alone too. */
export const raised = px => (px < 5.5 || px >= 12 ? null : px <= 7 ? 10.5 : px <= 8 ? 11 : px <= 9 ? 11.5 : 12);

/** `selector { body }` blocks of one nesting level, comments gone. */
function blocks(text) {
  const out = []; let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i); if (open < 0) break;
    let depth = 1, k = open + 1; while (k < text.length && depth) { if (text[k] === '{') depth++; else if (text[k] === '}') depth--; k++; }
    out.push([text.slice(i, open).trim(), text.slice(open + 1, k - 1)]); i = k;
  }
  return out;
}
/** A selector list cut at its top-level commas (a comma inside :is() or :not() stays where it is). */
function parts(list) {
  const out = []; let depth = 0, from = 0;
  for (let i = 0; i < list.length; i++) { const c = list[i]; if (c === '(' || c === '[') depth++; else if (c === ')' || c === ']') depth--; else if (c === ',' && !depth) { out.push(list.slice(from, i)); from = i + 1; } }
  out.push(list.slice(from)); return out.map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
}
/** The same selector under the look. Another look's own rules, and what is not a plain selector, are not ours to raise. */
function scoped(sel) {
  if (/data-look=|^@|^(from|to|\d+%)$/.test(sel)) return null;
  if (sel.startsWith(':root')) return LOOK + sel.slice(5);
  if (/^html(?![\w-])/.test(sel)) return LOOK + sel.slice(4);
  return `${LOOK} ${sel}`;
}
const sizeOf = body => { const m = /(?:^|;)\s*font-size:\s*([0-9.]+)px/.exec(body) || /(?:^|;)\s*font:[^;]*?\s([0-9.]+)px/.exec(body); return m ? Number(m[1]) : null; };

export function legible() {
  /** media query ('' for none) -> new size -> selectors, in the order the sheets give them */
  const layers = new Map();
  const take = (media, sel, body) => {
    const px = sizeOf(body); const to = px == null ? null : raised(px); if (to == null) return;
    for (const one of parts(sel)) { const s = scoped(one); if (!s) continue; if (!layers.has(media)) layers.set(media, new Map()); const by = layers.get(media); if (!by.has(to)) by.set(to, []); if (!by.get(to).includes(s)) by.get(to).push(s); }
  };
  for (const file of SHEETS) {
    const css = fs.readFileSync(ROOT + file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [sel, body] of blocks(css)) {
      if (sel.startsWith('@media')) { for (const [s2, b2] of blocks(body)) if (!s2.startsWith('@')) take(sel.replace(/\s+/g, ' '), s2, b2); }
      else if (!sel.startsWith('@')) take('', sel, body);
    }
  }
  const lines = [OPEN];
  /* a selector list is one rule: a selector the browser does not know would take its whole list with it, so vendor pseudo-elements stand alone and lists stay short */
  const rules = (by, pad) => { for (const [to, sels] of [...by].sort((a, b) => a[0] - b[0])) { const plain = sels.filter(s => !/::-/.test(s)); for (let i = 0; i < plain.length; i += 8) lines.push(`${pad}${plain.slice(i, i + 8).join(', ')} { font-size: ${to}px; }`); for (const s of sels.filter(x => /::-/.test(x))) lines.push(`${pad}${s} { font-size: ${to}px; }`); } };
  for (const [media, by] of layers) { if (!media) rules(by, ''); }
  for (const [media, by] of layers) { if (media) { lines.push(`${media} {`); rules(by, '  '); lines.push('}'); } }
  lines.push(CLOSE); return lines.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const sheet = fs.readFileSync(ROOT + TARGET, 'utf8'); const a = sheet.indexOf(OPEN), b = sheet.indexOf(CLOSE);
  if (a < 0 || b < a) { console.error(`${TARGET}: the markers of the small print are missing`); process.exit(1); }
  const now = sheet.slice(a, b + CLOSE.length), want = legible();
  if (process.argv.includes('--check')) { if (now !== want) { console.error('The small print in look-hearth.css is not what the classic sheets ask for. Run: node scripts/hearth-legible.mjs'); process.exit(1); } console.log('the small print is current'); }
  else { fs.writeFileSync(ROOT + TARGET, sheet.slice(0, a) + want + sheet.slice(b + CLOSE.length)); console.log(`${TARGET}: ${want.split('\n').length - 2} lines of small print written${now === want ? ' (unchanged)' : ''}`); }
}
