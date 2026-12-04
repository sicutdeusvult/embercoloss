// Sample rounds for the demo server's two sealed coins. Nothing here is invented by hand: the rounds are opened, drawn, delivered and
// unsealed by the real engine (sealed.mjs) against the in-memory Ring (rings.mjs, EMBER_RINGS_SIM), with the engine's clock set into the
// past so that the older rounds are already unsealed and can be verified in the browser. No network, no money.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Keypair } from '@solana/web3.js';
import { RINGS, simRegister } from './rings.mjs';
import { SEALED, isSealedMode, planRound, openRound, unsealDue, sealedDir, loadIndex, _setClock, _setQuiet } from './sealed.mjs';

const holder = (tag, i) => Keypair.fromSeed(createHash('sha256').update(`ember-demo:${tag}:${i}`).digest()).publicKey.toBase58();
/** Deterministic pseudo-randoms in [0, 1) so every start of the demo shows the same history. */
const prng = seed => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
let viewer = '';
/** The sample holder the demo answers "my envelopes" for (the demo has no wallet to sign with). */
export const demoViewer = () => viewer;

/** `coins`: the demo markets ([{ pool, mint, symbol, mode, sealDays, quoteUsd }]). Seeds each sealed coin once per start. */
export async function seedSealedDemo(coins, { log = () => {} } = {}) {
  if (!RINGS.sim) return { seeded: 0 }; const real = Math.floor(Date.now() / 1000); let seeded = 0; _setQuiet(true); const solUsd = Number(coins.find(c => c.quoteTicker === 'SOL')?.quoteUsd || 150);
  for (const c of coins.filter(x => isSealedMode(x.mode))) {
    try {
      fs.rmSync(path.join(sealedDir(), String(c.pool).replace(/[^A-Za-z0-9]/g, '')), { recursive: true, force: true });
      const blackout = c.mode === 'blackout'; const rnd = prng(blackout ? 77 : 13); const n = blackout ? 64 : 140; const members = blackout ? 38 : 91;
      const holders = Array.from({ length: n }, (_, i) => ({ owner: holder(c.symbol, i), amount: BigInt(Math.round(2.4e7 / (i + 1.6) ** 0.9)) * 1_000_000n })).sort((a, b) => (b.amount > a.amount ? 1 : -1));
      simRegister(holders.filter((_, i) => i % 3 !== 2).slice(0, members).map(h => h.owner)); if (!viewer) viewer = holders[4].owner;
      const stepS = (blackout ? SEALED.blackout.intervalMin : SEALED.redpacket.intervalMin * 4) * 60; const rounds = blackout ? 54 : 58; const first = real - (rounds - 1) * stepS - (blackout ? 7200 : 2100); /* the newest round sits about half a cadence back, so the page's countdown and its "went out … ago" agree */
      for (let r = 0; r < rounds; r++) {
        const at = first + r * stepS + Math.floor(rnd() * 240); _setClock(() => at);
        // balances drift a little between rounds, as they would
        const snap = holders.map(h => ({ owner: h.owner, amount: (h.amount * BigInt(900 + Math.floor(rnd() * 200)) / 1000n) })).sort((a, b) => (b.amount > a.amount ? 1 : -1));
        const plan = await planRound(c, c.mode, snap); if (!plan.ok) continue;
        const sol = blackout ? 1.1 + rnd() * 5.2 : 0.35 + rnd() * 1.9; const lamports = BigInt(Math.round(sol * 1e9));
        await openRound(c, c.mode, { lamports, snapshot: plan.snapshot, solUsd, now: at, ledger: { quoteMint: c.quoteMint, quoteTicker: c.quoteTicker, quoteDecimals: c.quoteDecimals, quoteUsd: solUsd, amount: sol } });
      }
      _setClock(null); unsealDue(c.pool, { now: real }); seeded++; const ix = loadIndex(c.pool); log(`[demo] ${c.symbol}: ${ix.totals.rounds} sealed rounds seeded, ${ix.totals.unsealed} already unsealed`);
    } catch (e) { _setClock(null); log(`[demo] ${c.symbol}: sealed sample not seeded: ${String(e?.message || e).slice(0, 120)}`); }
  }
  _setClock(null); _setQuiet(false); return { seeded };
}
