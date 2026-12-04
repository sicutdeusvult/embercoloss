// 🎴 Gacha status (ui.169): why each Gacha coin will or will not run on the keeper's next tick. Read-only, no RPC: it reads the launch records, the
// module state, the market snapshot and Collector Crypt's machine table (cached; --refresh re-reads it), and runs the keeper's own gate
// functions on them, so the verdict is the keeper's, not a guess.
//   npm run gacha:status                 every Gacha coin
//   npm run gacha:status -- SYM          one coin
//   npm run gacha:status -- --refresh    re-read the machine table (pack prices) from Collector Crypt first
//   npm run gacha:status -- --wallet     ui.183: also read the platform wallet's USDC (one RPC call) and compare it with everything the books say is owed in USDC
// Then: npm run coin:kick -- SYM         claim + run that coin's round now
//       npm run coin:kick -- --mode gacha   every live Gacha coin, one after the other
//       npm run gacha:set -- SYM --turbo on --max-packs 20   change a coin's Gacha settings after launch (ui.177)
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const argv = process.argv.slice(2); const refresh = argv.includes('--refresh'); const wallet = argv.includes('--wallet'); const only = argv.find(a => !a.startsWith('--')) || '';
const D = await import('../solana/dbc.mjs'); const M = await import('../solana/modes.mjs'); const G = await import('../solana/gacha.mjs'); const KS = await import('../solana/keeper-select.mjs'); const K = await import('../solana/keeper.mjs');
const now = Math.floor(Date.now() / 1000); const ago = t => (!t ? 'never' : `${Math.round((now - t) / 60)} min ago`); const at = t => new Date(t * 1000).toISOString().slice(11, 16) + ' UTC';
if (refresh) { try { await G.machines({ refresh: true }); console.log('machine table refreshed'); } catch (e) { console.log(`machine table refresh failed · ${String(e?.message || e).slice(0, 80)}`); } }
const all = D.listLaunchesAll().filter(l => l.mode === 'gacha' && (!only || l.symbol === only.toUpperCase() || l.mint === only || l.pool === only));
if (!all.length) { console.log(only ? `no Gacha coin matches ${only}` : 'no Gacha coins'); process.exit(0); }
const keeperOn = /^(1|true|yes|on)$/i.test(String(process.env.SOLANA_KEEPER_ENABLED || '')); const live = G.GACHA.live;
console.log(`keeper: ${keeperOn ? 'ON' : 'OFF (SOLANA_KEEPER_ENABLED is not 1: nothing runs by itself)'} · tick every ${Math.round(K.KEEPER_INTERVAL_MS / 60_000)} min · Gacha round every ${G.GACHA.intervalMin} min · SOLANA_GACHA_LIVE ${live ? '1' : 'NOT SET (rounds are paper: nothing is bought)'} · mcap floor $${K.KEEPER_MIN_MCAP_USD} (Gacha coins are exempt since ui.169)`);
const ms = M.readModeState(); const { marketVolumeMap } = D; const vol = marketVolumeMap ? marketVolumeMap() : new Map();
/* ui.183: the books against the wallet. Every Gacha pot, every USDC coin's pending fees, holders owed, basket stock, X money and reserves are owed out of the one platform wallet;
   when the books say more than the wallet holds, some pot is over-booked (before ui.183 a round booked the wallet's whole USDC delta to its coin). */
const booksRaw = G.gachaObligations(ms).get(D.USDC_MINT) || 0n; let walletRaw = null, owedRaw = null;
if (wallet) { try { const { getAccount, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } = await import('@solana/spl-token'); const { PublicKey } = await import('@solana/web3.js'); const owner = D.platformKeypair().publicKey;
  try { walletRaw = (await getAccount(D.solanaConnection(), getAssociatedTokenAddressSync(new PublicKey(D.USDC_MINT), owner, false, TOKEN_PROGRAM_ID), 'confirmed', TOKEN_PROGRAM_ID)).amount; } catch (e) { if (/TokenAccountNotFound|could not find/i.test(`${e?.name} ${e?.message}`)) walletRaw = 0n; else throw e; }
  owedRaw = await K.obligationsRaw(D.USDC_MINT, 6); } catch (e) { console.log(`wallet USDC unavailable · ${String(e?.message || e).slice(0, 100)}`); } }
let breakdown = []; if (wallet) { try { breakdown = (await K.obligationsBreakdown(D.USDC_MINT, 6)).sort((a, b) => (b.raw > a.raw ? 1 : b.raw < a.raw ? -1 : 0)); } catch {} } /* ui.186: what the owed figure is made of */
if (breakdown.length) { console.log(`owed in USDC, by source (${breakdown.length} row(s)):`); for (const r of breakdown.slice(0, 25)) console.log(`   $${(Number(r.raw) / 1e6).toFixed(2).padStart(10)}  ${r.source.padEnd(10)} ${r.label}`); if (breakdown.length > 25) console.log(`   … ${breakdown.length - 25} more`); }
console.log(`Gacha books: $${(Number(booksRaw) / 1e6).toFixed(2)} USDC on hand across every Gacha coin${walletRaw !== null ? ` · platform wallet holds $${(Number(walletRaw) / 1e6).toFixed(2)} USDC · owed in USDC altogether $${(Number(owedRaw) / 1e6).toFixed(2)}${owedRaw > walletRaw ? ` · ⚠️ the books say $${(Number(owedRaw - walletRaw) / 1e6).toFixed(2)} more than the wallet holds: a pot is over-booked, or money was spent that belonged to another pot: no Gacha round can spend what is owed elsewhere until the wallet is topped up or the pots start over (npm run gacha:reset -- --all --pot --go)` : ' · the wallet covers the books'}` : ' (add --wallet to compare with the platform wallet)'}`);
let stuck = 0;
for (const l of all) {
  const row = ms[l.pool] || {}; const snap = D.marketSnapshot(l.pool) || vol.get(l.pool) || null; const dec = l.quoteDecimals || 9; const quoteUsd = Number(snap?.quoteUsd || row.lastUsd || 0);
  const pending = BigInt(String(row.pendingRaw || '0')); const usdc = BigInt(String(row.gacha?.usdcRaw || '0')); const potUsd = Number(pending) / 10 ** dec * quoteUsd + Number(usdc) / 1e6;
  const pack = l.gachaPack || G.GACHA.defaultPack; const price = G.machinePriceCached(pack) || 0; const packs = price > 0 ? Math.min(G.maxPacksFor(l), Math.floor(potUsd / price)) : 0; const maxPacks = G.maxPacksFor(l);
  const intervalS = G.GACHA.intervalMin * 60; const slot = Math.floor(now / intervalS), lastSlot = Math.floor(Number(row.lastRunAt || 0) / intervalS); const nextSlotAt = (slot + 1) * intervalS;
  const why = []; const last = row.gacha?.rounds?.[0]; /* ui.183: declared before its first use (the 'wallet holds' hint read it first and threw) */
  if (l.retired) why.push('RETIRED (coins:retire --list; revive it or kick it)'); if (l.paused) why.push('PAUSED (Council or admin): coin:meta -- SYM --resume'); if (l.custody) why.push('in CUSTODY: the module side is booked to the treasury');
  const visit = KS.keeperShouldVisit(l, row, snap, K.KEEPER_MIN_MCAP_USD, now, D.FEATURED_MINTS.includes(l.mint), K.KEEPER_GRACE_SEC); if (!visit) why.push(`activity gate: mcap $${Math.round(Number(snap?.marketCapUsd || 0))} under the $${K.KEEPER_MIN_MCAP_USD} floor and nothing parked (before ui.169 this stopped Gacha coins for good)`);
  const parkedUntil = KS.keeperParked(row, now); if (parkedUntil) why.push(`parked until ${at(parkedUntil)} after ${row.errorStreak} visit(s) ending with: ${String(row.lastError || '').slice(0, 80)} (a trade or coin:kick brings it back)`);
  const quiet = KS.keeperIsQuiet(l, row, snap, null, now, G.GACHA.intervalMin, K.KEEPER_SWEEP_SEC); const dueNow = slot !== lastSlot;
  if (quiet && !dueNow) why.push(`quiet until the next slot at ${at(nextSlotAt)} (visited ${ago(row.keeperAt)}, round already ran in this slot)`);
  if (!live) why.push('SOLANA_GACHA_LIVE is not 1: the round runs on paper, no pack is bought');
  if (last?.trimmed && /wallet holds/.test(last.trimmed)) why.push(`the platform wallet held less USDC than the books at the last round (${last.trimmed}): check the wallet, the sweep and the other USDC coins' books`);
  if (price <= 0) why.push(`pack price unknown (machine table not cached: --refresh, or Collector Crypt unreachable)`); else if (packs < 1) why.push(`pot $${potUsd.toFixed(2)} is under one ${pack} ($${price}): the round waits for fees (claimed curve fees land in the pot on the keeper's visit)`);
  const verdict = why.length ? 'WILL NOT RUN' : (dueNow ? 'DUE on the next tick' : `runs in the next slot at ${at(nextSlotAt)}`); if (why.length) stuck++;
  console.log(`\n🎴 ${l.symbol} · ${pack} · ${verdict}`);
  console.log(`   pot ${Number(pending) / 10 ** dec} ${l.quoteTicker} + ${Number(usdc) / 1e6} USDC on hand = $${potUsd.toFixed(2)} · pack $${price || '?'} · ${packs} pack(s) affordable · max ${maxPacks}/round${l.gachaMaxPacks ? ' (this coin)' : ''} · turbo ${l.gachaTurbo ? 'on' : 'off'}${l.gachaShareBps ? ` · share ${l.gachaShareBps / 100}%` : ''}`);
  if (last) { const short = last.planned && last.packs < last.planned; const notBought = (last.slots || []).filter(s => s.status === 'not bought'); console.log(`   last round #${last.round}: ${last.packs} of ${last.planned || last.wanted || last.packs} pack(s) bought${short ? ` ✂ ${last.trimmed || `${notBought.length} not bought`}` : ''}${notBought.length ? ` · not bought: ${notBought.slice(0, 3).map(s => `${s.machine || '?'} (${String(s.error || '').slice(0, 60)})`).join('; ')}` : ''}`); } /* ui.177: why a round bought fewer packs than planned */
  if (last?.books) { const b = last.books; console.log(`   books after round #${last.round}: $${b.bookedUsd.toFixed(2)} on hand (sold back $${b.buybackUsd.toFixed(2)}; the wallet moved ${b.walletDeltaUsd >= 0 ? '+' : ''}$${b.walletDeltaUsd.toFixed(2)} to $${b.walletEndUsd.toFixed(2)}, $${b.owedElsewhereUsd.toFixed(2)} owed elsewhere)${b.capped ? ` · 📉 capped: ${b.capped}` : ''}`); }
  const hold = row.gacha?.walletHold; if (hold) console.log(`   ⏸ fund on hold since ${ago(hold.at)}: the wallet held $${Number(hold.walletUsd).toFixed(2)} USDC with $${Number(hold.othersUsd).toFixed(2)} owed elsewhere, so of the $${Number(hold.booksUsd).toFixed(2)} on the books only $${Number(hold.spendableUsd).toFixed(2)} could be spent · top the wallet up or reconcile (--wallet shows who claims what)`);
  console.log(`   last visit ${ago(row.keeperAt)} · last round ${row.rounds || 0} rounds, ${ago(row.lastRunAt)}${row.lastError ? ` · last note: ${String(row.lastError).slice(0, 100)}` : ''} · mcap $${Math.round(Number(snap?.marketCapUsd || 0))} · last trade ${ago(Number(snap?.lastTradeAt || 0))}`);
  for (const w of why) console.log(`   ✗ ${w}`);
}
console.log(`\n${all.length} Gacha coin(s), ${stuck} would not run on the next tick.${stuck ? ' To run one now: npm run coin:kick -- SYM · all: npm run coin:kick -- --mode gacha' : ''}`);
