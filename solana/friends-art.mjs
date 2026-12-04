// 👾 ui.314 · The Friends art: pixel collections designed by the agent, stored on chain, drawn by anyone.
//
// A collection is an ATLAS: a square canvas (16, 24 or 32), one palette (index 0 is transparent), and up to 8 TRAIT layers painted back to
// front (background first), each with 2 to 16 variants and a rarity weight. A Friend is 8 trait indices; its image is the atlas composed
// with those indices, which is why the whole collection fits on chain: the atlas once (`encodeAtlas`, a few KB to a few tens of KB in the
// run-length encoding below, written to ["atlas", config] by the module and sealed), the 8 bytes per Friend in its slot. `renderSvg` and
// `renderPng` redraw any Friend from those two things alone; the URL on the Core asset is a mirror, never the source.
//
// The agent (Anthropic Messages API: FRIENDS_AGENT_KEY, or POLY_AGENT_KEY / METSUMI_API_KEY / ANTHROPIC_API_KEY; FRIENDS_AGENT_MODEL,
// default claude-sonnet-5-5) designs from the creator's description in two steps: the PLAN (palette, layers, variant names and weights, the
// anchor box every layer draws around) and then one call per layer that paints its variants as rows of palette characters. Every row is
// validated and repaired where a repair is honest (a short row is padded, a long one cut, an unknown character is transparent); a layer
// that comes back unusable is asked once more, then the design fails in words. FRIENDS_AGENT_MOCK=1 (or no key) draws a procedural
// collection from the description instead, for the suite, the smoke and a studio without a key: never for a launch in production.
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

const env = k => String(process.env[k] || '').trim(); const on = v => /^(1|true|yes|on)$/i.test(String(v || ''));
export const ART = {
  sizes: [16, 24, 32], defaultSize: 24,
  traitsMin: 2, traitsMax: 8, defaultTraits: 5,
  variantsMin: 2, variantsMax: 16,
  paletteMax: 62, nameMax: 24, descriptionMax: 600,
  supplyMin: 10, supplyMax: 2000, defaultSupply: 666,
  weightMax: 1000,
  key: () => env('FRIENDS_AGENT_KEY') || env('POLY_AGENT_KEY') || env('METSUMI_API_KEY') || env('ANTHROPIC_API_KEY'),
  model: () => env('FRIENDS_AGENT_MODEL') || 'claude-sonnet-5-5',
  apiUrl: () => env('FRIENDS_AGENT_URL') || 'https://api.anthropic.com/v1/messages',
  mock: () => on(env('FRIENDS_AGENT_MOCK')) || on(env('SOLANA_DEMO')), /* the demo server draws with the mock whatever key it holds */
};
/** Palette characters: '.' is transparent (index 0); the 62 others are palette indices 1..62. */
export const PALETTE_CHARS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const charOf = idx => (idx === 0 ? '.' : PALETTE_CHARS[idx - 1] || '.');
export const indexOf = ch => (ch === '.' ? 0 : PALETTE_CHARS.indexOf(ch) + 1 || 0);
export const _deps = { fetch: (...a) => globalThis.fetch(...a) };
const clip = (s, n = 160) => String(s?.message || s).slice(0, n);

// ------------------------------------------------------------------------------------------------ the atlas: validation
const HEX = /^#[0-9a-f]{6}$/i;
/** A trait name or a variant name as the chain keeps it: letters, digits, spaces and a few marks, trimmed, at most nameMax. Pure. */
export const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} '&+\-_.!?]/gu, '').replace(/\s+/g, ' ').trim().slice(0, ART.nameMax);
/** Rows of one variant, repaired where honest. Returns { rows, repaired, pixels }; pixels = painted cells. Pure. */
export function normalizeRows(rows, size, paletteN) {
  const out = []; let repaired = 0; let pixels = 0;
  const src = Array.isArray(rows) ? rows.map(r => String(r ?? '')) : [];
  for (let y = 0; y < size; y++) {
    let row = src[y]; if (row === undefined) { row = ''; repaired++; }
    if (row.length !== size) { repaired++; row = row.length > size ? row.slice(0, size) : row.padEnd(size, '.'); }
    let fixed = '';
    for (const ch of row) { const i = indexOf(ch); if (ch !== '.' && (i === 0 || i > paletteN)) { repaired++; fixed += '.'; } else { fixed += ch; if (i) pixels++; } }
    out.push(fixed);
  }
  return { rows: out, repaired, pixels };
}
/** A whole atlas, checked and normalised: throws with the first thing wrong (the studio shows the message), returns the clean atlas. Pure. */
export function normalizeAtlas(input) {
  const a = input || {}; const size = Number(a.size); if (!ART.sizes.includes(size)) throw new Error(`the canvas must be ${ART.sizes.join(', ')} pixels square`);
  const palette = Array.isArray(a.palette) ? a.palette.map(c => String(c || '').trim().toLowerCase()) : [];
  if (palette.length < 2 || palette.length > ART.paletteMax) throw new Error(`the palette needs 2 to ${ART.paletteMax} colors`);
  for (const c of palette) if (!HEX.test(c)) throw new Error(`palette color ${c} is not #rrggbb`);
  const traits = Array.isArray(a.traits) ? a.traits : [];
  if (traits.length < ART.traitsMin || traits.length > ART.traitsMax) throw new Error(`${ART.traitsMin} to ${ART.traitsMax} trait layers`);
  const names = new Set(); const outTraits = []; let repaired = 0;
  for (const t of traits) {
    const name = cleanName(t?.name); if (!name) throw new Error('a trait layer has no name'); if (names.has(name.toLowerCase())) throw new Error(`two trait layers are called ${name}`); names.add(name.toLowerCase());
    const vs = Array.isArray(t.variants) ? t.variants : []; if (vs.length < ART.variantsMin || vs.length > ART.variantsMax) throw new Error(`${name}: ${ART.variantsMin} to ${ART.variantsMax} variants`);
    const vnames = new Set(); const variants = [];
    for (const v of vs) {
      const vn = cleanName(v?.name) || `${name} ${variants.length + 1}`; if (vnames.has(vn.toLowerCase())) throw new Error(`${name}: two variants are called ${vn}`); vnames.add(vn.toLowerCase());
      const weight = Math.max(1, Math.min(ART.weightMax, Math.round(Number(v?.weight) || 1)));
      const n = normalizeRows(v?.rows, size, palette.length); repaired += n.repaired;
      variants.push({ name: vn, weight, rows: n.rows, pixels: n.pixels });
    }
    outTraits.push({ name, variants });
  }
  return { v: 1, size, palette, traits: outTraits, repaired };
}

// ------------------------------------------------------------------------------------------------ the atlas: bytes (what the chain holds)
const MAGIC = Buffer.from('PXA1');
/** Row-major palette indices of one variant. Pure. */
export const pixelsOf = (rows, size) => { const px = new Uint8Array(size * size); for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) px[y * size + x] = indexOf(rows[y]?.[x] ?? '.'); return px; };
export const rowsOf = (px, size) => { const rows = []; for (let y = 0; y < size; y++) { let r = ''; for (let x = 0; x < size; x++) r += charOf(px[y * size + x]); rows.push(r); } return rows; };
/** Run-length bytes of a pixel array: (value, run <= 255) pairs. Pure. */
export function rle(px) { const out = []; let i = 0; while (i < px.length) { const v = px[i]; let n = 1; while (i + n < px.length && px[i + n] === v && n < 255) n++; out.push(v, n); i += n; } return Buffer.from(out); }
export function unrle(buf, count) { const px = new Uint8Array(count); let o = 0; for (let i = 0; i + 1 < buf.length && o < count; i += 2) { const v = buf[i], n = buf[i + 1]; for (let k = 0; k < n && o < count; k++) px[o++] = v; } return px; }
const str = s => { const b = Buffer.from(String(s), 'utf8').subarray(0, 255); return Buffer.concat([Buffer.from([b.length]), b]); };
/** The atlas as the chain keeps it: [PXA1][size][paletteN][palette rgb*N][traitN]{[name][variantN]{[name][weight u16][len u16][rle]}}. Pure. */
export function encodeAtlas(atlas) {
  const a = normalizeAtlas(atlas); const parts = [MAGIC, Buffer.from([a.size, a.palette.length])];
  for (const c of a.palette) parts.push(Buffer.from(c.slice(1), 'hex'));
  parts.push(Buffer.from([a.traits.length]));
  for (const t of a.traits) {
    parts.push(str(t.name), Buffer.from([t.variants.length]));
    for (const v of t.variants) { const r = rle(pixelsOf(v.rows, a.size)); const w = Buffer.alloc(4); w.writeUInt16LE(v.weight, 0); w.writeUInt16LE(r.length, 2); parts.push(str(v.name), w, r); }
  }
  return Buffer.concat(parts);
}
export function decodeAtlas(bytes) {
  const b = Buffer.from(bytes); if (b.length < 7 || !b.subarray(0, 4).equals(MAGIC)) throw new Error('not a Friends atlas');
  let o = 4; const size = b[o++]; const pn = b[o++]; const palette = []; for (let i = 0; i < pn; i++) { palette.push('#' + b.subarray(o, o + 3).toString('hex')); o += 3; }
  const rd = () => { const n = b[o++]; const s = b.subarray(o, o + n).toString('utf8'); o += n; return s; };
  const tn = b[o++]; const traits = [];
  for (let t = 0; t < tn; t++) {
    const name = rd(); const vn = b[o++]; const variants = [];
    for (let v = 0; v < vn; v++) { const vname = rd(); const weight = b.readUInt16LE(o); const len = b.readUInt16LE(o + 2); o += 4; const px = unrle(b.subarray(o, o + len), size * size); o += len; variants.push({ name: vname, weight, rows: rowsOf(px, size), pixels: px.reduce((n, x) => n + (x ? 1 : 0), 0) }); }
    traits.push({ name, variants });
  }
  return { v: 1, size, palette, traits, bytes: b.length };
}
/** The atlas's content hash: what the studio shows next to the on-chain bytes so anyone can compare. Pure. */
export const atlasHash = atlas => createHash('sha256').update(encodeAtlas(atlas)).digest('hex');

// ------------------------------------------------------------------------------------------------ drawing
/** The composed pixels of one Friend: layers back to front, a painted cell overwrites. `traits[i]` is the variant index of layer i (null / 255 = none). Pure. */
export function compose(atlas, traits) {
  const { size } = atlas; const px = new Uint8Array(size * size);
  atlas.traits.forEach((t, i) => { const vi = traits?.[i]; if (vi === null || vi === undefined || vi === 255 || !t.variants[vi]) return; const layer = pixelsOf(t.variants[vi].rows, size); for (let k = 0; k < px.length; k++) if (layer[k]) px[k] = layer[k]; });
  return px;
}
/** One Friend as SVG: one <path> per color made of its horizontal runs, crisp at any size. Pure. */
export function renderSvg(atlas, traits, { scale = 1, background = '' } = {}) {
  const { size, palette } = atlas; const px = compose(atlas, traits); const paths = new Map();
  for (let y = 0; y < size; y++) { let x = 0; while (x < size) { const v = px[y * size + x]; if (!v) { x++; continue; } let n = 1; while (x + n < size && px[y * size + x + n] === v) n++; const d = paths.get(v) || []; d.push(`M${x} ${y}h${n}v1h-${n}z`); paths.set(v, d); x += n; } }
  const body = [...paths.entries()].map(([v, d]) => `<path fill="${palette[v - 1]}" d="${d.join('')}"/>`).join('');
  const bg = background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * scale}" height="${size * scale}" shape-rendering="crispEdges">${bg}${body}</svg>`;
}
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const pngChunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
/** One Friend as a PNG (RGBA, each pixel `scale` wide), for wallets and marketplaces that want a raster. Pure. */
export function renderPng(atlas, traits, { scale = 16, background = '' } = {}) {
  const { size, palette } = atlas; const px = compose(atlas, traits); const W = size * scale; const rgb = palette.map(c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]);
  const bgc = background && HEX.test(background) ? [parseInt(background.slice(1, 3), 16), parseInt(background.slice(3, 5), 16), parseInt(background.slice(5, 7), 16), 255] : [0, 0, 0, 0];
  const raw = Buffer.alloc((W * 4 + 1) * W);
  for (let y = 0; y < W; y++) { const ro = y * (W * 4 + 1); raw[ro] = 0; for (let x = 0; x < W; x++) { const v = px[Math.floor(y / scale) * size + Math.floor(x / scale)]; const c = v ? [...rgb[v - 1], 255] : bgc; const o = ro + 1 + x * 4; raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; raw[o + 3] = c[3]; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
}
/** The attributes block of a Friend's metadata: one { trait_type, value } per layer that has a variant. Pure. */
export const attributesOf = (atlas, traits) => atlas.traits.map((t, i) => { const vi = traits?.[i]; return vi === null || vi === undefined || vi === 255 || !t.variants[vi] ? null : { trait_type: t.name, value: t.variants[vi].name }; }).filter(Boolean);

// ------------------------------------------------------------------------------------------------ the assignment (deterministic)
/** A small deterministic generator from a seed string (sha256, then xorshift128+ over its words). */
export function rng(seed) {
  const h = createHash('sha256').update(String(seed)).digest(); let s0 = h.readBigUInt64LE(0) || 1n, s1 = h.readBigUInt64LE(8) || 2n; const M = (1n << 64n) - 1n;
  return () => { let x = s0; const y = s1; s0 = y; x ^= (x << 23n) & M; x ^= x >> 17n; x ^= y ^ (y >> 26n); s1 = x; return Number(((x + y) & M) >> 11n) / 2 ** 53; };
}
/** Every Friend's 8 trait indices for a collection of `supply`, from the atlas weights and a seed (the coin mint): the same seed gives the
 *  same collection anywhere. Combinations are kept unique while the layer space allows it (at least 1.1x the supply), else repeats are
 *  allowed and counted. Returns { assignments, counts, duplicates, space }. Pure. */
export function assignTraits(atlas, supply, seed) {
  const next = rng(`friends:${seed}`); const n = Math.max(0, Math.min(ART.supplyMax, Math.floor(Number(supply) || 0)));
  const space = atlas.traits.reduce((a, t) => a * t.variants.length, 1); const unique = space >= Math.ceil(n * 1.1);
  const pick = t => { const tot = t.variants.reduce((a, v) => a + v.weight, 0); let r = next() * tot; for (let i = 0; i < t.variants.length; i++) { r -= t.variants[i].weight; if (r < 0) return i; } return t.variants.length - 1; };
  const seen = new Set(); const assignments = []; let duplicates = 0; const counts = atlas.traits.map(t => t.variants.map(() => 0));
  for (let i = 0; i < n; i++) {
    let combo = null; for (let tries = 0; tries < 60; tries++) { const c = atlas.traits.map(pick); const k = c.join(','); if (!unique || !seen.has(k)) { combo = c; seen.add(k); break; } if (tries === 59) { combo = c; duplicates++; } }
    const full = Array.from({ length: 8 }, (_, k) => (k < combo.length ? combo[k] : 255)); assignments.push(full); combo.forEach((v, t) => { counts[t][v]++; });
  }
  return { assignments, counts, duplicates, space, unique };
}
/** What the studio prints under the design: each layer's variants with their weight share and their count in this collection. Pure. */
export const rarityTable = (atlas, counts) => atlas.traits.map((t, i) => { const tot = t.variants.reduce((a, v) => a + v.weight, 0); return { name: t.name, variants: t.variants.map((v, j) => ({ name: v.name, weight: v.weight, pct: Math.round(v.weight / tot * 1000) / 10, count: counts?.[i]?.[j] ?? null })) }; });
/** The deposit/unit math of a collection: `unit` whole coins per Friend from the coin's supply (rounded down to 3 significant digits so the number reads), the atlas bytes, the rent. Pure. */
export function collectionNumbers({ supply, totalSupply = 1_000_000_000, decimals = 6, tollBps = 400, atlasBytes = 0, lamportsPerFriend = 5_500_000, atlasLamportsPerByte = 6_960, atlasBaseLamports = 900_000 }) {
  const n = Math.floor(Number(supply) || 0); if (n <= 0) return null;
  const raw = Math.floor(totalSupply / n); const mag = 10 ** Math.max(0, Math.floor(Math.log10(raw)) - 2); const unitCoins = Math.floor(raw / mag) * mag;
  const unit = BigInt(unitCoins) * 10n ** BigInt(decimals); const b = BigInt(tollBps); let deposit = unit * 10_000n / (10_000n - b); while (deposit - (deposit * b + 9_999n) / 10_000n < unit) deposit += 1n;
  const mintLamports = n * lamportsPerFriend + atlasBaseLamports + Math.ceil(atlasBytes * atlasLamportsPerByte);
  return { supply: n, unitCoins, unit, deposit, depositCoins: Number(deposit) / 10 ** decimals, lockedPct: Math.round(unitCoins * n / totalSupply * 10_000) / 100, mintLamports, mintSol: mintLamports / 1e9 };
}

// ------------------------------------------------------------------------------------------------ the procedural collection (the mock)
const hsl = (h, s, l) => { h = ((h % 360) + 360) % 360; s /= 100; l /= 100; const k = n => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l); const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); const c = v => Math.round(v * 255).toString(16).padStart(2, '0'); return `#${c(f(0))}${c(f(8))}${c(f(4))}`; };
/** A collection drawn from the description alone, deterministic: a body, eyes, a mouth, a hat, an accessory and a background in a palette the
 *  description's hash picks. Not art, a stand-in with the right shape, every limit respected. Pure. */
/** The mock listens for a color word (lava, ocean, forest, gold, violet, rose, ash) so a rehearsal looks like its description; otherwise the hue comes from the hash. Pure. */
const HUE_WORDS = [[/\b(lava|fire|flame|volcan|ember|magma|red|crimson)/i, 12], [/\b(orange|sunset|amber|fox)/i, 30], [/\b(gold|yellow|honey|sun\b|lemon)/i, 46], [/\b(forest|green|leaf|moss|frog|jungle)/i, 125], [/\b(ocean|sea\b|blue|ice|frost|water|aqua)/i, 205], [/\b(violet|purple|grape|cosmic|galaxy|night)/i, 275], [/\b(pink|rose|candy|blossom)/i, 335], [/\b(ash|grey|gray|stone|smoke|basalt)/i, 220]];
export function hueOf(description) { const d = String(description || ''); for (const [re, hue] of HUE_WORDS) if (re.test(d)) return hue; return null; }
export function mockAtlas(description, { size = ART.defaultSize, traits = ART.defaultTraits } = {}) {
  const next = rng(`mock:${description}`); const hue = hueOf(description) ?? Math.floor(next() * 360); const S = size; const c = Math.floor(S / 2);
  const palette = [hsl(hue, 70, 30), hsl(hue, 65, 55), hsl(hue, 60, 75), hsl(hue + 150, 60, 45), hsl(hue + 150, 70, 65), '#f7f3e8', '#1b1b24', hsl(hue + 40, 80, 60), hsl(hue + 200, 50, 20), hsl(hue + 200, 45, 35), '#ffd166', '#ef476f', '#06d6a0', '#8d99ae'];
  const P = { dark: 1, body: 2, light: 3, acc: 4, acc2: 5, white: 6, ink: 7, warm: 8, bgDark: 9, bg: 10, gold: 11, red: 12, green: 13, grey: 14 };
  const blank = () => new Uint8Array(S * S); const put = (px, x, y, v) => { if (x >= 0 && y >= 0 && x < S && y < S) px[y * S + x] = v; };
  const rect = (px, x0, y0, w, h, v) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) put(px, x, y, v); };
  const ellipse = (px, cx, cy, rx, ry, v) => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry; if (dx * dx + dy * dy <= 1) put(px, x, y, v); } };
  const outline = (px, v) => { const o = new Uint8Array(px); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { if (px[y * S + x]) continue; const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const X = x + dx, Y = y + dy; return X >= 0 && Y >= 0 && X < S && Y < S && px[Y * S + X]; }); if (near) o[y * S + x] = v; } return o; };
  const variant = (name, weight, px) => ({ name, weight, rows: rowsOf(px, S) });
  const bodyBox = { x0: Math.round(S * 0.2), y0: Math.round(S * 0.3), x1: Math.round(S * 0.8), y1: Math.round(S * 0.92) }; const bw = bodyBox.x1 - bodyBox.x0, bh = bodyBox.y1 - bodyBox.y0; const bcx = (bodyBox.x0 + bodyBox.x1) / 2, bcy = (bodyBox.y0 + bodyBox.y1) / 2;
  const background = { name: 'Background', variants: [
    variant('Plain', 40, (() => { const px = blank(); rect(px, 0, 0, S, S, P.bg); return px; })()),
    variant('Dusk', 25, (() => { const px = blank(); rect(px, 0, 0, S, S, P.bgDark); rect(px, 0, Math.floor(S * 0.6), S, S, P.bg); return px; })()),
    variant('Stars', 20, (() => { const px = blank(); rect(px, 0, 0, S, S, P.bgDark); const r = rng(`stars:${description}`); for (let i = 0; i < S; i++) put(px, Math.floor(r() * S), Math.floor(r() * S * 0.7), P.white); return px; })()),
    variant('Stripes', 10, (() => { const px = blank(); for (let y = 0; y < S; y++) rect(px, 0, y, S, 1, y % 4 < 2 ? P.bg : P.bgDark); return px; })()),
    variant('Gold', 5, (() => { const px = blank(); rect(px, 0, 0, S, S, P.gold); return px; })()),
  ] };
  const bodies = [['Round', 40, 0.5, 0.5], ['Tall', 25, 0.38, 0.55], ['Wide', 20, 0.55, 0.42], ['Tiny', 10, 0.3, 0.3], ['Giant', 5, 0.58, 0.58]];
  const body = { name: 'Body', variants: bodies.map(([n, w, rx, ry]) => { let px = blank(); ellipse(px, bcx, bcy, bw * rx, bh * ry, P.body); ellipse(px, bcx - bw * rx * 0.3, bcy - bh * ry * 0.35, bw * rx * 0.35, bh * ry * 0.25, P.light); px = outline(px, P.dark); return variant(n, w, px); }) };
  const ey = Math.round(bcy - bh * 0.12), ex = Math.round(bw * 0.18);
  const eyes = { name: 'Eyes', variants: [
    variant('Dots', 35, (() => { const px = blank(); put(px, Math.round(bcx - ex), ey, P.ink); put(px, Math.round(bcx + ex), ey, P.ink); return px; })()),
    variant('Round', 30, (() => { const px = blank(); for (const sx of [-1, 1]) { rect(px, Math.round(bcx + sx * ex) - 1, ey - 1, 3, 3, P.white); put(px, Math.round(bcx + sx * ex), ey, P.ink); } return px; })()),
    variant('Sleepy', 15, (() => { const px = blank(); for (const sx of [-1, 1]) rect(px, Math.round(bcx + sx * ex) - 1, ey, 3, 1, P.ink); return px; })()),
    variant('Angry', 12, (() => { const px = blank(); for (const sx of [-1, 1]) { rect(px, Math.round(bcx + sx * ex) - 1, ey, 3, 2, P.white); put(px, Math.round(bcx + sx * ex), ey + 1, P.ink); put(px, Math.round(bcx + sx * ex) - sx, ey - 1, P.ink); } return px; })()),
    variant('Cyclops', 8, (() => { const px = blank(); rect(px, Math.round(bcx) - 2, ey - 1, 5, 4, P.white); rect(px, Math.round(bcx) - 1, ey, 2, 2, P.ink); return px; })()),
  ] };
  const my = Math.round(bcy + bh * 0.12);
  const mouth = { name: 'Mouth', variants: [
    variant('Smile', 40, (() => { const px = blank(); rect(px, Math.round(bcx) - 2, my, 5, 1, P.ink); put(px, Math.round(bcx) - 3, my - 1, P.ink); put(px, Math.round(bcx) + 3, my - 1, P.ink); return px; })()),
    variant('Flat', 25, (() => { const px = blank(); rect(px, Math.round(bcx) - 2, my, 5, 1, P.ink); return px; })()),
    variant('Open', 20, (() => { const px = blank(); rect(px, Math.round(bcx) - 2, my - 1, 5, 3, P.ink); rect(px, Math.round(bcx) - 1, my + 1, 3, 1, P.red); return px; })()),
    variant('Fangs', 10, (() => { const px = blank(); rect(px, Math.round(bcx) - 3, my, 7, 1, P.ink); put(px, Math.round(bcx) - 2, my + 1, P.white); put(px, Math.round(bcx) + 2, my + 1, P.white); return px; })()),
    variant('Frown', 5, (() => { const px = blank(); rect(px, Math.round(bcx) - 2, my, 5, 1, P.ink); put(px, Math.round(bcx) - 3, my + 1, P.ink); put(px, Math.round(bcx) + 3, my + 1, P.ink); return px; })()),
  ] };
  const hy = Math.round(bcy - bh * 0.5);
  const hat = { name: 'Hat', variants: [
    variant('None', 35, blank()),
    variant('Cap', 25, (() => { const px = blank(); rect(px, Math.round(bcx) - Math.round(bw * 0.3), hy - 1, Math.round(bw * 0.6), 3, P.acc); rect(px, Math.round(bcx), hy + 1, Math.round(bw * 0.45), 1, P.acc); return px; })()),
    variant('Crown', 15, (() => { const px = blank(); const w = Math.round(bw * 0.4); const x0 = Math.round(bcx) - Math.floor(w / 2); rect(px, x0, hy - 1, w, 2, P.gold); for (let x = x0; x < x0 + w; x += 2) put(px, x, hy - 2, P.gold); put(px, Math.round(bcx), hy - 1, P.red); return px; })()),
    variant('Top hat', 15, (() => { const px = blank(); const w = Math.round(bw * 0.5); rect(px, Math.round(bcx) - Math.floor(w / 2), hy, w, 1, P.ink); rect(px, Math.round(bcx) - Math.floor(w / 3), hy - Math.round(S * 0.18), Math.round(w * 0.66), Math.round(S * 0.18), P.ink); return px; })()),
    variant('Halo', 10, (() => { const px = blank(); const w = Math.round(bw * 0.5); rect(px, Math.round(bcx) - Math.floor(w / 2), hy - 3, w, 1, P.gold); return px; })()),
  ] };
  const accessory = { name: 'Accessory', variants: [
    variant('None', 45, blank()),
    variant('Glasses', 20, (() => { const px = blank(); for (const sx of [-1, 1]) { rect(px, Math.round(bcx + sx * ex) - 2, ey - 1, 5, 3, P.ink); rect(px, Math.round(bcx + sx * ex) - 1, ey, 3, 1, P.grey); } rect(px, Math.round(bcx) - 1, ey, 3, 1, P.ink); return px; })()),
    variant('Scarf', 15, (() => { const px = blank(); rect(px, Math.round(bcx) - Math.round(bw * 0.3), Math.round(bcy + bh * 0.3), Math.round(bw * 0.6), 2, P.red); return px; })()),
    variant('Star', 12, (() => { const px = blank(); const x = Math.round(bcx + bw * 0.45), y = Math.round(bcy - bh * 0.4); put(px, x, y, P.gold); put(px, x - 1, y, P.gold); put(px, x + 1, y, P.gold); put(px, x, y - 1, P.gold); put(px, x, y + 1, P.gold); return px; })()),
    variant('Earring', 8, (() => { const px = blank(); put(px, Math.round(bcx + bw * 0.42), Math.round(bcy), P.gold); return px; })()),
  ] };
  const aura = { name: 'Aura', variants: [variant('None', 60, blank()), variant('Glow', 25, (() => { let px = blank(); ellipse(px, bcx, bcy, bw * 0.6, bh * 0.6, P.acc2); const inner = blank(); ellipse(inner, bcx, bcy, bw * 0.5, bh * 0.5, 1); for (let k = 0; k < px.length; k++) if (inner[k]) px[k] = 0; return px; })()), variant('Sparks', 15, (() => { const px = blank(); const r = rng(`sparks:${description}`); for (let i = 0; i < 6; i++) put(px, Math.floor(r() * S), Math.floor(r() * S), P.warm); return px; })())] };
  const item = { name: 'Item', variants: [variant('None', 50, blank()), variant('Wand', 25, (() => { const px = blank(); const x = Math.round(bcx + bw * 0.5); for (let y = Math.round(bcy); y < Math.round(bcy + bh * 0.35); y++) put(px, x, y, P.warm); put(px, x, Math.round(bcy) - 1, P.gold); return px; })()), variant('Flag', 15, (() => { const px = blank(); const x = Math.round(bcx - bw * 0.52); for (let y = Math.round(bcy - bh * 0.2); y < Math.round(bcy + bh * 0.4); y++) put(px, x, y, P.grey); rect(px, x + 1, Math.round(bcy - bh * 0.2), 3, 2, P.green); return px; })()), variant('Balloon', 10, (() => { const px = blank(); const x = Math.round(bcx - bw * 0.5), y = Math.round(bcy - bh * 0.55); rect(px, x - 1, y - 1, 3, 3, P.red); for (let k = 2; k < 6; k++) put(px, x, y + k, P.grey); return px; })())] };
  const all = [background, body, eyes, mouth, hat, accessory, aura, item];
  return normalizeAtlas({ v: 1, size: S, palette, traits: all.slice(0, Math.max(ART.traitsMin, Math.min(ART.traitsMax, traits))) });
}

// ------------------------------------------------------------------------------------------------ the agent
const planPrompt = ({ description, traits, size }) => `You design a pixel-art NFT collection for a Solana coin. Canvas: ${size}x${size} pixels. Exactly ${traits} trait layers, painted back to front (the first layer is the background and fills the canvas; the second is the body/character; the rest are features: eyes, mouth, headwear, accessory, aura, item...). Every layer has 3 to ${Math.min(ART.variantsMax, 8)} variants with rarity weights (common 30-45, uncommon 15-25, rare 5-10, one or two legendary 1-3). A feature layer may have a "None" variant.
Return ONLY JSON, no prose: {"palette":["#rrggbb",...],"anchor":{"x0":int,"y0":int,"x1":int,"y1":int},"notes":"one line of style notes","traits":[{"name":"Background","note":"what this layer paints and where","variants":[{"name":"...","weight":int}]}]}
Rules: 8 to ${Math.min(ART.paletteMax, 24)} palette colors, index 0 of your list is the darkest outline color; the anchor is the body's bounding box on the canvas (leave room above it for headwear); names are at most ${ART.nameMax} characters; the collection is: ${description}`;
const layerPrompt = ({ plan, trait, size, paletteChars }) => `Paint the variants of the trait layer "${trait.name}" (${trait.note || 'a feature of the character'}) of this ${size}x${size} pixel-art collection: ${plan.notes || ''}. The body sits in the box x ${plan.anchor.x0}-${plan.anchor.x1}, y ${plan.anchor.y0}-${plan.anchor.y1} (0,0 is the top left). Palette (one character per color; '.' is transparent): ${paletteChars}.
Answer in plain text, exactly this form, for these variants in this order: ${trait.variants.map(v => v.name).join(', ')}.

# <variant name, exactly as given>
<row 1: ${size} characters>
<row 2>
... ${size} rows in all

# <next variant>
...

Rules: a line starting with # names the variant; then exactly ${size} rows of exactly ${size} characters, each a palette character or '.'; nothing else (no JSON, no fences, no comments, no blank rows inside a variant). Paint only this layer's feature (the background layer fills the whole canvas; every other layer leaves the rest transparent); keep it where it belongs on the body; a "None" variant is ${size} rows of '.'; crisp readable pixel art, 1-pixel dark outlines on shapes, no anti-aliasing, no text.`;
/** JSON as a model writes it: fences stripped, missing commas between adjacent strings put back, trailing commas dropped. Pure. */
export const repairJson = text => String(text || '').replace(/```[a-z]*\n?/gi, '').replace(/"\s+"/g, '","').replace(/,\s*([\]}])/g, '$1');
/** A layer answer in the sheet form (# name, then the rows), or in JSON, or in broken JSON, or rows without headers: the variants with their rows. Pure.
 *  Throws only when no row at all can be found. */
export function parseLayer(text, size, names = []) {
  const raw = String(text || '').replace(/```[a-z]*\n?/gi, '');
  const i = raw.indexOf('{'), j = raw.lastIndexOf('}');
  if (i >= 0 && j > i) { try { const jj = JSON.parse(repairJson(raw.slice(i, j + 1))); if (Array.isArray(jj?.variants) && jj.variants.length) return { variants: jj.variants, via: 'json' }; } catch { /* the sheet reader below takes it */ } }
  const lines = raw.replace(/^\s*\[([^\]"]+)\]\s*$/gm, '# $1').replace(/"\s*,\s*"/g, '"\n"').replace(/[[\]{}]/g, '\n').split(/\r?\n/); const least = Math.max(Math.ceil(size / 2), size - 4);
  const wanted = new Set(names.map(n => String(n).toLowerCase()));
  const out = []; let cur = null; const open = name => { const nm = cleanName(String(name || '').replace(/["'`]/g, '')) || `Variant ${out.length + 1}`; cur = out.find(v => v.name.toLowerCase() === nm.toLowerCase()) || null; if (!cur) { cur = { name: nm, rows: [] }; out.push(cur); } };
  for (const l0 of lines) {
    const l = l0.trim(); if (!l) continue;
    const row = l.replace(/^["'`]+/, '').replace(/["'`]*,?$/, '').trim(); const isRow = row.length >= least && /^[A-Za-z0-9.\-_]+$/.test(row) && !wanted.has(row.toLowerCase());
    const h = !isRow && (/^#+\s*(.+?)\s*:?\s*$/.exec(l) || /"name"\s*:\s*"([^"]+)"/.exec(l) || /^(?:variant|name)\s*[:=]\s*(.+)$/i.exec(l) || (wanted.has(row.replace(/:$/, '').toLowerCase()) ? [l, row.replace(/:$/, '')] : null));
    if (h) { open(h[1]); continue; }
    if (!isRow) continue;
    if (!cur || (cur.rows.length >= size && names.length)) open(names[out.length]);
    cur.rows.push(row.replace(/[\-_]/g, '.'));
  }
  if (!out.length) throw new Error('no rows in the answer');
  return { variants: out, via: 'text' };
}
const parseJson = text => { const s = String(text || ''); const i = s.indexOf('{'); const j = s.lastIndexOf('}'); if (i < 0 || j <= i) throw new Error('no JSON in the answer'); return JSON.parse(repairJson(s.slice(i, j + 1))); };
/** One Messages API call; a budget spent on thinking alone is retried once with three times the room. Returns the text. */
export async function askArtModel({ system, user, maxTokens = 8000, model = ART.model() }) {
  const key = ART.key(); if (!key) throw new Error('no agent key (FRIENDS_AGENT_KEY)');
  let max = maxTokens; const usage = { input_tokens: 0, output_tokens: 0 }; const add = u => { usage.input_tokens += Number(u?.input_tokens || 0); usage.output_tokens += Number(u?.output_tokens || 0); };
  for (let round = 0; round < 2; round++) {
    const r = await _deps.fetch(ART.apiUrl(), { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: max, system, messages: [{ role: 'user', content: user }] }), signal: AbortSignal.timeout(180_000) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw Object.assign(new Error(`the model answered ${r.status}: ${clip(j?.error?.message, 160)}`), { status: r.status });
    add(j.usage); const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('').trim();
    if (text) return { text, model: j.model || model, usage };
    if (j.stop_reason === 'max_tokens' && round === 0) { max *= 3; continue; } /* the budget went to thinking: once more with three times the room */
    throw new Error(`the model answered empty (${j.stop_reason || 'no stop reason'})`);
  }
  throw new Error('the model answered empty');
}
const SYSTEM = 'You are a pixel artist and the art director of an on-chain NFT collection. You answer exactly in the form asked (JSON when JSON is asked, the plain sheet form when that is asked), never with prose, explanations or markdown fences.';
/** The whole design: plan, then one call per layer; validation and one retry per layer. Returns { atlas, meta }. Mock when ART.mock() or no key. */
export async function designCollection({ description, traits = ART.defaultTraits, size = ART.defaultSize, log = () => {} } = {}) {
  const desc = String(description || '').trim().slice(0, ART.descriptionMax); if (desc.length < 8) throw new Error('describe the collection in a sentence or two');
  const T = Math.max(ART.traitsMin, Math.min(ART.traitsMax, Math.floor(Number(traits) || ART.defaultTraits))); const S = ART.sizes.includes(Number(size)) ? Number(size) : ART.defaultSize;
  if (ART.mock() || !ART.key()) { const atlas = mockAtlas(desc, { size: S, traits: T }); return { atlas, meta: { model: 'mock', mock: true, usage: { input_tokens: 0, output_tokens: 0 }, repaired: 0, retries: 0 } }; }
  const usage = { input_tokens: 0, output_tokens: 0 }; const add = u => { usage.input_tokens += Number(u?.input_tokens || 0); usage.output_tokens += Number(u?.output_tokens || 0); };
  const p = await askArtModel({ system: SYSTEM, user: planPrompt({ description: desc, traits: T, size: S }), maxTokens: 3000 }); add(p.usage);
  const plan = parseJson(p.text); if (!Array.isArray(plan.traits) || !plan.traits.length) throw new Error('the plan had no trait layers');
  plan.traits = plan.traits.slice(0, T).map(t => ({ name: cleanName(t?.name) || 'Layer', note: String(t?.note || '').slice(0, 200), variants: (Array.isArray(t?.variants) ? t.variants : []).slice(0, ART.variantsMax).map(v => ({ name: cleanName(v?.name) || 'Variant', weight: Math.max(1, Math.min(ART.weightMax, Math.round(Number(v?.weight) || 1))) })) }));
  const palette = (Array.isArray(plan.palette) ? plan.palette : []).map(c => String(c || '').trim().toLowerCase()).filter(c => HEX.test(c)).slice(0, ART.paletteMax); if (palette.length < 2) throw new Error('the plan had no usable palette');
  plan.anchor = { x0: Math.max(0, Math.min(S - 1, Number(plan.anchor?.x0) || Math.round(S * 0.2))), y0: Math.max(0, Math.min(S - 1, Number(plan.anchor?.y0) || Math.round(S * 0.3))), x1: Math.max(0, Math.min(S - 1, Number(plan.anchor?.x1) || Math.round(S * 0.8))), y1: Math.max(0, Math.min(S - 1, Number(plan.anchor?.y1) || Math.round(S * 0.9))) };
  const paletteChars = palette.map((c, i) => `${charOf(i + 1)}=${c}`).join(' ');
  const outTraits = []; let repaired = 0, retries = 0;
  for (const t of plan.traits) {
    if (t.variants.length < ART.variantsMin) throw new Error(`${t.name}: the plan gave it fewer than ${ART.variantsMin} variants`);
    let variants = null; let lastErr = '';
    for (let attempt = 0; attempt < 2 && !variants; attempt++) {
      if (attempt) retries++;
      try {
        const a = await askArtModel({ system: SYSTEM, user: layerPrompt({ plan, trait: t, size: S, paletteChars }) + (lastErr ? `\nYour previous answer was unusable: ${lastErr}. Answer again, all variants.` : ''), maxTokens: Math.min(32_000, 1_500 + t.variants.length * (S * S + S * 4)) }); add(a.usage);
        const j = parseLayer(a.text, S, t.variants.map(v => v.name)); const got = j.variants;
        const byName = new Map(got.map(v => [cleanName(v?.name).toLowerCase(), v]));
        const vs = t.variants.map(v => { const g = byName.get(v.name.toLowerCase()) || got[t.variants.indexOf(v)]; if (!g) return null; const n = normalizeRows(g.rows, S, palette.length); repaired += n.repaired; return { name: v.name, weight: v.weight, rows: n.rows, pixels: n.pixels }; }).filter(Boolean);
        const painted = vs.filter(v => v.pixels > 0 || /^none$/i.test(v.name));
        if (painted.length < ART.variantsMin) { lastErr = `${vs.length} of ${t.variants.length} variants came back and only ${painted.length} had pixels`; continue; }
        variants = painted;
      } catch (e) { lastErr = clip(e, 120); log(`  👾 ${t.name}: ${lastErr}`); }
    }
    if (!variants) throw new Error(`the agent could not paint the layer "${t.name}" (${lastErr}); try again or describe it differently`);
    outTraits.push({ name: t.name, variants });
  }
  const atlas = normalizeAtlas({ v: 1, size: S, palette, traits: outTraits });
  return { atlas, meta: { model: p.model, mock: false, usage, repaired: repaired + atlas.repaired, retries, notes: String(plan.notes || '').slice(0, 200) } };
}
