// 🏰 Routes of the side projects (solana/side.mjs), mounted by server.mjs under /api/solana in the live and the demo handler:
//
//   GET  /side                    the sides this server knows: slug, admin wallet, whether the coin exists
//   GET  /side/<slug>             everything the side's site shows, in one call: the terms, where the fee goes, the coin's market row, its
//                                 DLMM Pro card (the wall's bids, the bedrock's bands, the farm's day) and its rows of the ledger
//   POST /side/<slug>/launch      { action: 'prepare', creatorWallet, name, symbol, uri, image, description, links, graduateUsd }
//                                 { action: 'submit', launchId, signedTransaction }
//
// A launch is prepared for the side's admin wallet and for no other, once, in the side's shape (3% fee, Citadel, paired with SOL): whatever
// else the request carries is not read. The transaction it returns names that wallet as the payer and the creator, so only that wallet's
// signature makes it valid, and submit checks that signature itself before it does anything else; the record written when it lands carries
// the side's name, and that record is the side's coin from then on.
//
// The demo answers the same routes from the fixtures (its Citadel coin stands in for the side's; `?pre=1` shows the side before its launch)
// and signs nothing. A cross-origin site reads all of it when its origin is in SOLANA_CORS_ORIGINS (solana/cors.mjs).
import * as S from './side.mjs';

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
/** An error in words a visitor may read: never an address of this server's RPC (a provider's URL carries its key). Pure. */
const publicError = e => String(e?.message || e).replace(/\b(?:https?|wss?):\/\/[^\s'"<>)]+/gi, '(an address of this server)').slice(0, 300);

/** The sides this process serves: SOLANA_SIDES, or the demo's own side when the demo names none. */
export function sidesNow({ demo = false, env = process.env } = {}) { return S.parseSides(env.SOLANA_SIDES || (demo ? S.DEMO_SIDES : '')); }
/** One line per side when the server starts, and every entry of SOLANA_SIDES that could not be read. */
export function announceSides({ demo = false, log = console.log, env = process.env } = {}) {
  const { sides, problems } = sidesNow({ demo, env }); for (const s of sides.values()) log(`[side] ${s.slug}: admin ${s.admin}${s.pin ? `, coin pinned to ${s.pin}` : ''}${demo && !env.SOLANA_SIDES ? ' (the demo side)' : ''}`);
  for (const p of problems) log(`[side] SOLANA_SIDES: ${p}`); return { sides: sides.size, problems: problems.length };
}

/* ---- where the parts of a side's answer come from on a live server (a test hands in its own through ctx.deps) -------------------------------- */
/** A coin's DLMM Pro card exactly as GET /api/solana/pro/<mint> answers it, asked in process: one definition of the card, live and demo. */
async function proCard(l, ctx) {
  const PH = await import('./pro-http.mjs'); let out = null;
  await PH.handlePro({ method: 'GET', headers: {} }, null, `/pro/${l.mint}`, new URL('http://side.local/'), { json: (_res, code, body) => { out = code === 200 ? body : null; }, readJson: async () => ({}), rate: () => {}, demo: ctx.demo, configured: ctx.configured, readOnly: ctx.readOnly, launches: ctx.launches });
  return out;
}
function liveDeps(ctx) {
  return {
    market: async l => { if (ctx.demo) return l; const m = await import('./dbc.mjs'); return m.marketOne(l.mint); },
    pro: l => proCard(l, ctx),
    /* the coin's rows of the ledger: the latest for the site's table, and all of them (the archives too) folded into days for its charts. The
       whole ledger is walked for that, so the answer is kept for a minute per coin */
    ledger: async (l, card) => { if (ctx.demo) { const all = demoLedger(l, card, Math.floor(Date.now() / 1000)); return { rows: all.slice(0, LEDGER_ROWS), days: S.sideDays(all) }; }
      const hit = ledgers.get(l.pool); if (hit && Date.now() - hit.at < LEDGER_MS) return hit.v; const { payoutsForPool } = await import('./ledger.mjs');
      const all = payoutsForPool(l.pool, { limit: 50_000, kinds: ['pro', 'burn', 'holders'] }); const v = { rows: all.slice(0, LEDGER_ROWS), days: S.sideDays(all) }; if (ledgers.size > 50) ledgers.clear(); ledgers.set(l.pool, { at: Date.now(), v }); return v; },
    economics: async l => {
      const P = await import('./policy.mjs'); const D = await import('./dbc.mjs'); const C = await import('./pro-core.mjs'); const PH = await import('./pro-http.mjs');
      const policy = await PH.proStatus({ demo: ctx.demo }); const row = l || { mode: S.SIDE_SHAPE.mode };
      const open = ctx.demo ? { ok: false, why: 'This is the demo: it shows the pages and signs nothing.' } : !ctx.configured ? { ok: false, why: 'Solana is not configured on this server.' } : ctx.readOnly ? { ok: false, why: 'This server is read-only.' } : policy.live ? { ok: true, why: '' } : { ok: false, why: policy.why || 'The DLMM Pro modules are switched off on this server.' };
      return { split: S.sideSplit({ feeBps: S.SIDE_SHAPE.feeBps, meteoraPct: P.METEORA_TAX_PCT, modulePct: P.sharePctFor(row), citadel: C.PRO_POLICY.citadel }), policy, open,
        launchInfo: { graduateOptions: D.GRADUATE_OPTIONS, graduateDefault: D.SOLANA_ECON.graduateUsd, openUsd: D.SOLANA_ECON.openUsd, migrationFeePct: D.MIGRATION_FEE_PCT, supply: D.SOLANA_ECON.totalSupply, decimals: D.SOLANA_ECON.baseDecimals, costSol: 0.03 } };
    },
    prepare: async body => (await import('./dbc.mjs')).prepareLaunch(body),
    submit: async args => (await import('./dbc.mjs')).submitLaunch(args),
  };
}

const ledgers = new Map(); const LEDGER_MS = 60_000; const LEDGER_ROWS = 200;
/** The demo's history of the side's coin: three weeks of rounds, the same for the same coin every time, sized to end near what the coin's
 *  card says (the SOL locked, the coins burned, the farm's days). Fixture only: a live server reads the ledger. */
export function demoLedger(l, card, now) {
  const base = { pool: l.pool, symbol: l.symbol, quoteMint: l.quoteMint, quoteTicker: l.quoteTicker, quoteDecimals: l.quoteDecimals, mode: l.mode, amount: 0, claimed: 0, signature: '' };
  const locked = Number(card?.bedrock?.lockedSol) || 10, burnedAll = Number(card?.wall?.burned) || 5e6, spent = Number(card?.wall?.spentSol) || 8, funded = Number(card?.farm?.fundedSol) || 8, standing = Number(card?.wall?.standingSol) || 4, rungs = Number(card?.wall?.rungs) || 12;
  let seed = [...String(l.pool || 'side')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 11); const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32; const r6 = v => Number(v.toFixed(6));
  const DAYS = 21; const weight = Array.from({ length: DAYS }, (_, i) => 0.4 + i / DAYS + rnd() * 0.8); const total = weight.reduce((a, b) => a + b, 0); const rows = [];
  for (let i = 0; i < DAYS; i++) { const start = (Math.floor(now / 86_400) - (DAYS - 1 - i)) * 86_400; const share = weight[i] / total; const rounds = 3 + Math.floor(rnd() * 4); const burns = Math.ceil(rounds / 2);
    for (let k = 0; k < rounds; k++) { const at = start + Math.floor((k + 0.5) / rounds * 86_400) + Math.floor(rnd() * 900); const part = share / rounds; const grown = (i + (k + 1) / rounds) / DAYS;
      rows.push({ ...base, kind: 'pro', step: 'in', at, sol: r6(locked / 0.3 * part), note: `${r6(locked / 0.3 * part)} SOL of fees joined the wall, the bedrock and the farm` });
      rows.push({ ...base, kind: 'pro', step: 'wall', at: at + 20, sol: r6(standing * (0.35 + 0.65 * grown)), rungs: Math.max(1, Math.round(rungs * (0.5 + 0.5 * grown))), note: `${Math.max(1, Math.round(rungs * (0.5 + 0.5 * grown)))} bids under the price` });
      if (k % 2 === 0) rows.push({ ...base, kind: 'burn', at: at + 40, sol: r6(spent * share / burns), burned: Math.round(burnedAll * share / burns), note: 'bought by the wall at its bids, burned' });
      rows.push({ ...base, kind: 'pro', step: 'bedrock', at: at + 60, sol: r6(locked * part), note: 'locked under the price' }); }
    rows.push({ ...base, kind: 'pro', step: 'farm', at: start + 6 * 3600, sol: r6(funded * share), note: 'streams for 24 hours to liquidity in range' }); }
  return rows.filter(r => r.at <= now).sort((a, b) => b.at - a.at);
}

/* A side's page asks every few seconds from every open tab. The answer is put together at most once in a few seconds per side (and per
   variant), whoever asks; a launch that lands empties it. */
const shown = new Map(); const SHOW_MS = 4000;
const submitting = new Set(); /* one launch of a side is on its way to the chain at a time */
/** For the tests. */
export const _resetSideCaches = () => { shown.clear(); submitting.clear(); ledgers.clear(); };

/** Any part of the answer that cannot be read arrives as null: the site draws what there is. */
const soft = async (fn, fallback = null) => { try { const v = await fn(); return v === undefined ? fallback : v; } catch { return fallback; } };

/** Returns true when the request was one of this file's. `ctx`: { json, readJson, rate, demo, configured, readOnly, site, launches(), deps? }. */
export async function handleSide(req, res, p, url, ctx) {
  if (p !== '/side' && !p.startsWith('/side/')) return false; const { json, readJson, rate, demo } = ctx; const get = req.method === 'GET', post = req.method === 'POST';
  try {
    const { sides } = sidesNow({ demo, env: ctx.env || process.env }); const deps = { ...liveDeps(ctx), ...(ctx.deps || {}) }; const now = () => Math.floor((ctx.now ? ctx.now() : Date.now()) / 1000);
    if (p === '/side' || p === '/side/') { if (!get) { json(res, 405, { error: 'method not allowed' }); return true; } rate(req, 'side', 240); const rows = ctx.launches(); json(res, 200, { sides: [...sides.values()].map(s => ({ slug: s.slug, admin: s.admin, pinned: Boolean(s.pin), deployed: Boolean(S.coinOf(s, rows)) || Boolean(demo && !s.pin) /* the demo's Citadel coin stands in */ })), demo: Boolean(demo) }, { 'cache-control': 'no-store' }); return true; }
    const [, , slugRaw, a, b] = p.split('/'); const side = sides.get(String(slugRaw || '').toLowerCase()); if (!side) { json(res, 404, { error: 'unknown side' }); return true; }
    if (!a && get) { rate(req, 'side', 240);
      const pre = Boolean(demo && url.searchParams.get('pre')); const key = `${side.slug}:${side.admin}:${side.pin}:${pre ? 1 : 0}`; const hit = shown.get(key); const t = ctx.now ? ctx.now() : Date.now();
      if (hit && t - hit.at < SHOW_MS) { json(res, 200, hit.body, { 'cache-control': 'no-store' }); return true; }
      /* the demo has no launch of its own to find: its Citadel coin stands in for the side's coin */
      const launch = pre ? null : demo ? (S.coinOf(side, ctx.launches()) || ctx.launches().find(l => l?.mode === S.SIDE_SHAPE.mode) || null) : S.coinOf(side, ctx.launches());
      const [market, pro, eco] = await Promise.all([launch ? soft(() => deps.market(launch)) : null, launch ? soft(() => deps.pro(launch)) : null, soft(() => deps.economics(launch), {})]);
      const led = launch ? await soft(() => deps.ledger(launch, pro), null) : null;
      const body = S.sideShow({ side, launch, market, pro, ledger: led?.rows, days: led?.days, split: eco?.split, policy: eco?.policy || null, launchInfo: eco?.launchInfo || null, open: eco?.open, site: ctx.site || '', demo, now: now() });
      if (shown.size > 200) shown.clear(); shown.set(key, { at: t, body }); json(res, 200, body, { 'cache-control': 'no-store' }); return true; }
    if (a === 'launch' && !b) {
      if (!post) { json(res, 405, { error: 'method not allowed' }); return true; } rate(req, 'launch', 10); const body = await readJson(req);
      if (body?.action === 'prepare') {
        S.assertMayLaunch(side, { wallet: String(body.creatorWallet || ''), launches: ctx.launches() }); const clean = S.launchBody(side, body);
        if (demo) throw fail('This is the demo: it shows the pages and signs nothing. A live server builds the launch here.', 503);
        if (!ctx.configured) throw fail('Solana is not configured on this server', 503); if (ctx.readOnly) throw fail('This server is read-only: launch on the production server.', 503);
        const r = await deps.prepare(clean); json(res, 200, { ...r, side: side.slug, transactions: [{ versioned: Boolean(r.versioned), transaction: r.transaction }] }, { 'cache-control': 'no-store' }); return true; }
      if (body?.action === 'submit') {
        if (demo) throw fail('This is the demo: it shows the pages and signs nothing.', 503); if (!ctx.configured) throw fail('Solana is not configured on this server', 503); if (ctx.readOnly) throw fail('This server is read-only.', 503);
        const launchId = String(body.launchId || ''), signedTransaction = String(body.signedTransaction || (Array.isArray(body.signedTransactions) ? body.signedTransactions[0] : '') || ''); if (!launchId || !signedTransaction) throw fail('launchId and signedTransaction are required');
        if (side.pin) throw fail(`the coin of ${side.slug} is pinned by the operator: there is nothing to launch`, 409); const have = S.coinOf(side, ctx.launches()); if (have) throw fail(`${side.slug} already has its coin (${have.symbol || have.mint})`, 409);
        /* the admin's address is public, so anybody can have a launch prepared in its name; only the admin wallet can sign one. A transaction it has not really signed is refused here, before it can take the side's turn or reach the chain */
        let bytes; try { bytes = Buffer.from(signedTransaction, 'base64'); } catch { bytes = null; } if (!bytes || S.signedPayer(bytes) !== side.admin) throw fail(`this transaction is not signed by the admin wallet of ${side.slug}`, 403);
        if (submitting.has(side.slug)) throw fail(`a launch of ${side.slug} is on its way to the chain: wait for it`, 409);
        submitting.add(side.slug); try { const r = await deps.submit({ launchId, signedTransaction }); shown.clear(); json(res, 200, { ...r, side: side.slug }, { 'cache-control': 'no-store' }); } finally { submitting.delete(side.slug); } return true; }
      throw fail('action must be prepare|submit'); }
    json(res, 404, { error: 'unknown route' }); return true;
  } catch (e) { const code = Number(e?.statusCode) || 500; json(res, code >= 400 && code < 600 ? code : 500, { error: publicError(e) }, { 'cache-control': 'no-store' }); return true; }
}
