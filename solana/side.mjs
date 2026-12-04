// 🏰 Side projects: a site on its own domain that owns exactly one coin on Ember (Holdfast is the first).
//
// The operator names a side in SOLANA_SIDES, a comma list of `slug=adminWallet` (holdfast=7xKX...), or `slug=adminWallet:mint` to pin a coin
// that already exists. From then on the side's site reads everything it shows in one call, and its admin wallet, and no other, may launch
// its coin, once.
//
// The coin's shape is not the caller's to choose. A side coin is a Citadel coin (the whole module side goes to the coin's own Meteora DLMM Pro
// pool as The Wall, Bedrock and the Farm; the creator gets nothing) on the 3% fee, paired with SOL so that a round's pot needs no swap. The
// caller picks the name, the ticker, the artwork, the words and the graduation cap, and nothing else: no add-on, no first buy inside the
// launch, no knob of another module.
//
// Everything here is pure (no chain, no file, no clock of its own) so the tests cover it; solana/side-http.mjs mounts the routes, live and in
// the demo. See docs/side-projects.md.
import nacl from 'tweetnacl';
import bs58 from 'bs58';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
/** What every side coin is launched as. */
export const SIDE_SHAPE = Object.freeze({ feeBps: 300, mode: 'citadel', label: 'Citadel', venue: 'Meteora DLMM Pro', quoteMint: SOL_MINT, quoteTicker: 'SOL' });
/** The demo's side, when SOLANA_SIDES names none: the admin page can be looked at, and nothing is signed there anyway. */
export const DEMO_SIDES = 'holdfast=HoLdFastDemoAdminWa11et11111111111111111111';

const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/; const SLUG = /^[a-z][a-z0-9-]{0,30}[a-z0-9]$/;
export const isWallet = v => typeof v === 'string' && WALLET.test(v);

/** SOLANA_SIDES as `{ sides: Map<slug, { slug, admin, pin }>, problems: string[] }`. An entry that cannot be read is left out and named in
 *  `problems` (the server prints them when it starts): a side that is misspelt must end up closed, never open to anyone. */
export function parseSides(raw) {
  const sides = new Map(); const problems = [];
  for (const part of String(raw || '').split(/[,\s]+/).map(s => s.trim()).filter(Boolean)) {
    const eq = part.indexOf('='); if (eq < 1) { problems.push(`"${part.slice(0, 60)}" is not slug=adminWallet`); continue; }
    const slug = part.slice(0, eq).toLowerCase(); const [admin = '', pin = '', ...rest] = part.slice(eq + 1).split(':');
    if (!SLUG.test(slug)) { problems.push(`"${slug.slice(0, 40)}" is not a side name (lowercase letters, digits and dashes, 2 to 32 characters)`); continue; }
    if (!isWallet(admin)) { problems.push(`${slug}: the admin wallet is not a Solana address`); continue; }
    if (rest.length || (pin && !isWallet(pin))) { problems.push(`${slug}: the pinned coin is not a mint address`); continue; }
    if (sides.has(slug)) { problems.push(`${slug} is named twice: the first one counts`); continue; }
    sides.set(slug, { slug, admin, pin });
  }
  return { sides, problems };
}

/** The side's coin among the launch records, or null. A pinned mint is the coin, whoever launched it. Otherwise it is the OLDEST record that
 *  the side's own route tagged and its admin wallet created: should a second one ever exist, the site's coin never changes under its visitors. */
export function coinOf(side, launches) {
  const rows = Array.isArray(launches) ? launches : []; if (!side) return null;
  if (side.pin) return rows.find(l => l && l.mint === side.pin) || null;
  let first = null;
  for (const l of rows) { if (!l || l.side !== side.slug || l.creatorWallet !== side.admin) continue; if (!first || Number(l.createdAt || 0) < Number(first.createdAt || 0)) first = l; }
  return first;
}

const fail = (message, statusCode) => Object.assign(new Error(message), { statusCode });
/** Throws (with the HTTP status) when `wallet` may not launch the side's coin now. */
export function assertMayLaunch(side, { wallet, launches }) {
  if (!isWallet(wallet)) throw fail('creatorWallet must be a Solana address', 400);
  if (wallet !== side.admin) throw fail(`only the admin wallet of ${side.slug} can launch its coin`, 403);
  if (side.pin) throw fail(`the coin of ${side.slug} is pinned by the operator (SOLANA_SIDES): there is nothing to launch`, 409);
  const have = coinOf(side, launches); if (have) throw fail(`${side.slug} already has its coin (${have.symbol || have.mint}): a side launches one coin, once`, 409);
}

/** Solana's compact-u16 at `at`: [value, bytes read], or null. */
function shortVec(bytes, at) { let value = 0, size = 0; for (;;) { const b = bytes[at + size]; if (b === undefined || size >= 3) return null; value |= (b & 0x7f) << (7 * size); size++; if (!(b & 0x80)) return [value, size]; } }
/** The wallet that pays for a serialized transaction (legacy or versioned), when that wallet's signature on it is good; '' for anything else:
 *  bytes that are no transaction, a payer who has not signed, a signature that does not match the message. The submit route sends nothing
 *  to the chain, and holds nothing up, for a transaction the side's admin wallet has not really signed: its address is public, so anybody
 *  can ask for a launch to be prepared in its name, and nobody else can make this function answer with it. Pure. */
export function signedPayer(bytes) {
  try {
    const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes || []); const head = shortVec(b, 0); if (!head) return ''; const [count, used] = head; if (count < 1 || count > 16 || b.length < used + 64 * count + 36) return '';
    const signature = b.subarray(used, used + 64); const message = b.subarray(used + 64 * count); let at = message[0] & 0x80 ? 1 : 0; /* a versioned message starts with its version */
    if (message[at] !== count) return ''; at += 3; const keys = shortVec(message, at); if (!keys || keys[0] < count) return ''; at += keys[1];
    const payer = message.subarray(at, at + 32); if (payer.length !== 32) return '';
    return nacl.sign.detached.verify(message, signature, payer) ? bs58.encode(payer) : '';
  } catch { return ''; }
}

const text = (v, max) => String(v ?? '').trim().slice(0, max);
/** The body prepareLaunch gets for a side launch: the caller's words and artwork, the side's shape, and nothing else. Throws on what a coin
 *  cannot be launched without. Whatever else the request carried (a fee, a module, add-ons, a first buy, another creator) is not read. */
export function launchBody(side, body) {
  const b = body && typeof body === 'object' ? body : {}; const links = b.links && typeof b.links === 'object' ? b.links : {};
  const name = text(b.name, 200), symbol = text(b.symbol, 200), uri = text(b.uri, 400);
  if (!name || name.length > 32) throw fail('name is required, up to 32 characters', 400);
  if (!/^[A-Za-z0-9]{1,10}$/.test(symbol)) throw fail('symbol is required: 1 to 10 letters or digits', 400);
  if (!/^(ipfs:\/\/|https:\/\/|http:\/\/localhost[:/])\S+$/.test(uri)) throw fail('uri is required: the metadata address from /api/upload/metadata', 400);
  const cap = Number(b.graduateUsd);
  return { creatorWallet: side.admin, name, symbol, uri, image: text(b.image, 300), description: text(b.description, 1000),
    links: { website: text(links.website, 300), x: text(links.x, 300), telegram: text(links.telegram, 300), discord: text(links.discord, 300) },
    ...(Number.isFinite(cap) && cap > 0 ? { graduateUsd: cap } : {}), quoteMint: SIDE_SHAPE.quoteMint, feeBps: SIDE_SHAPE.feeBps, mode: SIDE_SHAPE.mode, holdersBps: 10_000, payInQuote: true, splits: [], side: side.slug };
}

const pct = v => { const n = Number(v); return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0; }; const r4 = v => Math.round(v * 1e4) / 1e4;
/** Where the fee of a trade goes on a side coin. `meteoraPct` and `modulePct` are percentages of the FEE (policy.mjs: Meteora's share on chain,
 *  the module side as sharePctFor answers it); the platform keeps the rest; the module side is divided as Citadel divides a pot. Each row carries
 *  its share of the fee and of the trade itself (at 3%, a quarter of the fee is 0.75% of the trade). */
export function sideSplit({ feeBps = SIDE_SHAPE.feeBps, meteoraPct = 20, modulePct = 48, citadel = { wallBps: 5000, bedrockBps: 3000, farmBps: 2000 } } = {}) {
  const fee = Math.max(0, Number(feeBps) || 0); const met = pct(meteoraPct); const mod = Math.min(pct(modulePct), 100 - met); const plat = r4(100 - met - mod);
  const c = { wallBps: Number(citadel?.wallBps) || 0, bedrockBps: Number(citadel?.bedrockBps) || 0, farmBps: Number(citadel?.farmBps) || 0 };
  const row = (key, ofFee) => ({ key, pctOfFee: r4(ofFee), pctOfTrade: r4(fee / 100 * ofFee / 100) });
  return { feeBps: fee, meteoraPct: met, modulePct: r4(mod), platformPct: plat, citadel: c,
    rows: [row('wall', mod * c.wallBps / 10_000), row('bedrock', mod * c.bedrockBps / 10_000), row('farm', mod * c.farmBps / 10_000), row('platform', plat), row('meteora', met)] };
}

const amount = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }; const r6 = v => Math.round(v * 1e6) / 1e6;
/** A coin's ledger rows folded into days (UTC), oldest first, for the site's charts. Per day: the SOL of fees that joined the pot (`inSol`), the
 *  SOL locked into the bedrock (`bedrockSol`), the SOL a farm day was funded with (`farmSol`), the coins the wall bought and burned (`burned`)
 *  and the SOL it paid for them (`burnSol`): these are flows and add up. `wallSol` is a level, not a flow: a wall step writes down everything
 *  that stands after it, so the day carries the standing of its LAST wall step (null on a day without one). Rows it does not know are skipped. */
export function sideDays(rows, { maxDays = 180 } = {}) {
  const by = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const at = Number(r?.at); if (!r || !Number.isFinite(at) || at <= 0) continue; const start = Math.floor(at / 86_400) * 86_400; const sol = amount(r.sol);
    const flow = r.kind === 'pro' && ['in', 'wall', 'bedrock', 'farm'].includes(r.step) ? r.step : r.kind === 'burn' ? 'burn' : ''; if (!flow) continue;
    const d = by.get(start) || { day: new Date(start * 1000).toISOString().slice(0, 10), at: start, inSol: 0, wallSol: null, wallAt: 0, bedrockSol: 0, farmSol: 0, burned: 0, burnSol: 0, steps: 0 }; by.set(start, d); d.steps++;
    if (flow === 'in') d.inSol += sol; else if (flow === 'bedrock') d.bedrockSol += sol; else if (flow === 'farm') d.farmSol += sol; else if (flow === 'burn') { d.burned += amount(r.burned); d.burnSol += sol; } else if (at >= d.wallAt) { d.wallAt = at; d.wallSol = sol; }
  }
  return [...by.values()].sort((a, b) => a.at - b.at).slice(-Math.max(1, maxDays)).map(({ wallAt, ...d }) => ({ ...d, inSol: r6(d.inSol), bedrockSol: r6(d.bedrockSol), farmSol: r6(d.farmSol), burnSol: r6(d.burnSol), burned: Math.round(d.burned), wallSol: d.wallSol === null ? null : r6(d.wallSol) }));
}

/** The answer of GET /api/solana/side/<slug>: everything the side's site shows, in one call. `launch` is the coin's launch record (null before the
 *  launch), `market` its market row, `pro` its DLMM Pro card, `ledger` its latest rows of the ledger, newest first, `days` the whole ledger
 *  folded into days (sideDays). Pure assembly: nothing is computed
 *  here that the callers did not hand in, and a part that could not be read arrives as null and is passed on as null. */
export function sideShow({ side, launch = null, market = null, pro = null, ledger = [], days = [], split, policy = null, launchInfo = null, open = { ok: false, why: '' }, site = '', demo = false, now = 0 }) {
  const base = String(site || '').replace(/\/+$/, ''); const deployed = Boolean(launch);
  const coin = deployed ? { ...(market && typeof market === 'object' ? market : { pool: launch.pool, mint: launch.mint, name: launch.name, symbol: launch.symbol, image: launch.image || '', description: launch.description || '', links: launch.links || {}, createdAt: launch.createdAt || 0, feeBps: launch.feeBps, graduateUsd: launch.graduateUsd, mode: launch.mode, quoteMint: launch.quoteMint, quoteTicker: launch.quoteTicker, warming: true }), creator: launch.creatorWallet || market?.creator || '', signature: launch.signature || '', createdAt: Number(launch.createdAt || market?.createdAt || 0) } : null;
  return { v: 1, slug: side.slug, demo: Boolean(demo), at: Number(now) || 0, admin: side.admin, pinned: Boolean(side.pin), deployed,
    ember: { site: base, coin: deployed && base ? `${base}/t/${launch.mint}` : '' },
    terms: { feeBps: SIDE_SHAPE.feeBps, mode: SIDE_SHAPE.mode, label: SIDE_SHAPE.label, venue: SIDE_SHAPE.venue, pair: { mint: SIDE_SHAPE.quoteMint, ticker: SIDE_SHAPE.quoteTicker }, creatorPct: 0 },
    open: { ok: Boolean(open?.ok), why: String(open?.why || '') }, launch: launchInfo, split: split || sideSplit(), policy, coin, pro: deployed ? pro : null, ledger: deployed && Array.isArray(ledger) ? ledger : [], days: deployed && Array.isArray(days) ? days : [] };
}
