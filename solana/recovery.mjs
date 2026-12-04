// RECOVERY MODE - SOLANA_RECOVERY_MODE=1. While on, EVERY fee the keeper claims on EVERY coin (creator side AND platform share,
// every pair token) is swapped half into $EMBER and half into MET and ADDED AS LIQUIDITY to the EMBER-MET DAMM v2 pool, on the
// platform wallet's own position. No module pays out, no treasury is booked; the only thing that grows is the depth of Ember's pool.
// Turn it off and every module resumes on its next round with whatever accrued after.
import { PublicKey, Transaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, getAccount, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';
import BN from 'bn.js';
import { solanaConnection, platformKeypair, listLaunches, jupiterUsdPrice, invalidateMarkets, USDC_MINT } from './dbc.mjs';
import { cpAmm, dammPool } from './damm.mjs';
import { recordPayout } from './ledger.mjs';
import { readModeState, writeModeState } from './modes.mjs';

export const RECOVERY = {
  on: () => /^(1|true|yes)$/i.test(String(process.env.SOLANA_RECOVERY_MODE || '')),
  emberMint: '5dvXTZ5qwgafnHtwu3Ls3QrWx1U4LQsFeCuJgkk4QEC6',
  metMint: 'METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL',
  minUsd: Number(process.env.SOLANA_RECOVERY_MIN_USD || 5),      // below this a claim just waits in the recovery pot
  pool: () => String(process.env.SOLANA_RECOVERY_POOL || '').trim(), // override; default = $EMBER's own DAMM v2 pool
  share: () => (/^platform$/i.test(String(process.env.SOLANA_RECOVERY_SHARE || '')) ? 'platform' : 'all'), // 'all' = every fee; 'platform' = only the platform's share (creators + holders keep getting paid)
};
const b58 = v => (v && v.toBase58 ? v.toBase58() : String(v || ''));

/** $EMBER's DAMM v2 pool + the platform's position on it (the migrated, locked one - liquidity can still be ADDED to it). */
export async function recoveryTarget() {
  const l = listLaunches().find(x => x.mint === RECOVERY.emberMint); if (!l) throw new Error('$EMBER launch record not found');
  const p = await dammPool(l); if (!p) throw new Error('$EMBER DAMM v2 pool not found');
  const poolPk = new PublicKey(RECOVERY.pool() || p.pool); const owner = platformKeypair();
  const positions = await cpAmm().getUserPositionByPool(poolPk, owner.publicKey).catch(() => []); if (!positions.length) throw new Error('the platform wallet has no position on the EMBER-MET pool');
  const st = await cpAmm().fetchPoolState(poolPk); const pos = positions[0];
  return { l, poolPk, st, pos, owner };
}

/** Add `emberRaw` + `metRaw` (whatever balances we just bought) to the pool. Uses the deposit quote so both legs fit the price. */
export async function addToPool({ emberRaw, metRaw, dry = false }) {
  const { poolPk, st, pos, owner } = await recoveryTarget(); const conn = solanaConnection();
  const aIsEmber = b58(st.tokenAMint) === RECOVERY.emberMint; const amountA = aIsEmber ? emberRaw : metRaw, amountB = aIsEmber ? metRaw : emberRaw;
  // quote from the smaller leg so nothing is left stranded; liquidityDelta then fixes both amounts
  const qA = cpAmm().getDepositQuote({ inAmount: new BN(amountA.toString()), isTokenA: true, minSqrtPrice: st.sqrtMinPrice, maxSqrtPrice: st.sqrtMaxPrice, sqrtPrice: st.sqrtPrice });
  const needB = BigInt(qA.outputAmount.toString()); let liq = qA.liquidityDelta, useA = amountA, useB = needB;
  if (needB > amountB) { const qB = cpAmm().getDepositQuote({ inAmount: new BN(amountB.toString()), isTokenA: false, minSqrtPrice: st.sqrtMinPrice, maxSqrtPrice: st.sqrtMaxPrice, sqrtPrice: st.sqrtPrice }); liq = qB.liquidityDelta; useB = amountB; useA = BigInt(qB.outputAmount.toString()); }
  if (liq.isZero()) return { skipped: 'nothing to add' };
  const infoA = await conn.getAccountInfo(st.tokenAMint), infoB = await conn.getAccountInfo(st.tokenBMint);
  const tokenAProgram = infoA?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID, tokenBProgram = infoB?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const tx = await cpAmm().addLiquidity({ owner: owner.publicKey, position: pos.position, pool: poolPk, positionNftAccount: pos.positionNftAccount, liquidityDelta: liq, maxAmountTokenA: new BN(useA.toString()), maxAmountTokenB: new BN(useB.toString()), tokenAAmountThreshold: new BN(useA.toString()), tokenBAmountThreshold: new BN(useB.toString()), tokenAMint: st.tokenAMint, tokenBMint: st.tokenBMint, tokenAVault: st.tokenAVault, tokenBVault: st.tokenBVault, tokenAProgram, tokenBProgram });
  const ember = aIsEmber ? useA : useB, met = aIsEmber ? useB : useA;
  if (dry) { const bh = await conn.getLatestBlockhash('confirmed'); tx.recentBlockhash = bh.blockhash; tx.feePayer = owner.publicKey; tx.sign(owner); const sim = await conn.simulateTransaction(tx); return { dry: true, ember, met, sim: sim.value.err ? `❌ ${JSON.stringify(sim.value.err)} ${(sim.value.logs || []).filter(l => /Error|failed/.test(l)).slice(-1).join(' ')}` : '✅ program accepts it' }; }
  const { send } = await import('./modes.mjs'); const sig = await send(tx, [owner]); return { sig, ember, met };
}

/** Two pots, never a sale of $EMBER. Fees in $EMBER → EMBER pot. Fees in MET → MET pot. Anything else → swapped to MET → MET pot.
 *  Then both pots are added to the pool at the current ratio; the side that is short simply waits for more of the other. */
const potsKey = 'recovery#pots';
function pots() { const st = readModeState(); return st[potsKey] || { emberRaw: '0', metRaw: '0' }; }
function savePots(p) { const st = readModeState(); st[potsKey] = { ...(st[potsKey] || {}), ...p, at: Math.floor(Date.now() / 1000) }; writeModeState(st); }
export function recoveryPots() { const p = pots(); return { ember: Number(p.emberRaw || 0) / 1e6, met: Number(p.metRaw || 0) / 1e6 }; }

export async function recoverPile({ mint, ticker, decimals, raw, symbol = '', dry = false, log = () => {} }) {
  const platform = platformKeypair(); const usd = await jupiterUsdPrice(mint).catch(() => 0); const ui = Number(raw) / 10 ** decimals; const usdVal = ui * usd;
  if (usdVal < RECOVERY.minUsd) return { skipped: `under $${RECOVERY.minUsd}`, usd: usdVal };
  if (dry) return { dry: true, usd: usdVal, plan: mint === RECOVERY.emberMint ? `${ui.toFixed(2)} EMBER → EMBER pot (never sold)` : mint === RECOVERY.metMint ? `${ui.toFixed(4)} MET → MET pot` : `${ui.toFixed(4)} ${ticker} → swap to MET → MET pot` };
  const p = pots(); let emberRaw = BigInt(p.emberRaw || '0'), metRaw = BigInt(p.metRaw || '0');
  if (mint === RECOVERY.emberMint) emberRaw += BigInt(raw);
  else if (mint === RECOVERY.metMint) metRaw += BigInt(raw);
  else { const { swapResilient } = await import('./modes.mjs'); const m0 = await balanceOf(RECOVERY.metMint, platform.publicKey); const r = await swapResilient({ inputMint: mint, outputMint: RECOVERY.metMint, amountRaw: BigInt(raw), platform, slippageBps: 300 }); const m1 = await balanceOf(RECOVERY.metMint, platform.publicKey); metRaw += m1 > m0 ? m1 - m0 : 0n; if (r.leftRaw > 0n) log(`  🛟 ${ticker}: ${(Number(r.leftRaw) / 10 ** decimals).toFixed(4)} could not be swapped yet, retried next round`); }
  savePots({ emberRaw: emberRaw.toString(), metRaw: metRaw.toString() });
  const added = await addFromPots({ log }); recordPayout({ kind: 'recovery', mode: 'recovery', pool: 'recovery', symbol: symbol || ticker, quoteMint: mint, quoteTicker: ticker, amount: ui, quoteUsd: usd, claimed: 0, at: Math.floor(Date.now() / 1000), signature: added?.sig || '', note: added?.sig ? `recovery: ${ui.toFixed(4)} ${ticker} → pots → ${(Number(added.ember) / 1e6).toFixed(0)} EMBER + ${(Number(added.met) / 1e6).toFixed(4)} MET added to the pool` : `recovery: ${ui.toFixed(4)} ${ticker} → pots (waiting for the other side)` });
  log(`  🛟 recovery: ${ui.toFixed(4)} ${ticker} (${symbol}) → pots · EMBER pot ${(Number(emberRaw) / 1e6).toFixed(0)} · MET pot ${(Number(metRaw) / 1e6).toFixed(4)}${added?.sig ? ` · added ${added.sig}` : ''}`); invalidateMarkets();
  return { ...(added || {}), usd: usdVal };
}
async function balanceOf(mint, owner) { const pk = new PublicKey(mint); const info = await solanaConnection().getAccountInfo(pk); const prog = info?.owner?.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID; return (await getAccount(solanaConnection(), getAssociatedTokenAddressSync(pk, owner, false, prog), 'confirmed', prog).catch(() => ({ amount: 0n }))).amount; }
/** Add as much as both pots allow at the pool's ratio; the remainder stays in the pots. */
export async function addFromPots({ log = () => {} } = {}) {
  const p = pots(); const emberRaw = BigInt(p.emberRaw || '0'), metRaw = BigInt(p.metRaw || '0'); if (emberRaw <= 0n || metRaw <= 0n) return null;
  const r = await addToPool({ emberRaw, metRaw }); if (r?.skipped) return null;
  savePots({ emberRaw: (emberRaw - BigInt(r.ember || 0)).toString(), metRaw: (metRaw - BigInt(r.met || 0)).toString() }); return r;
}
