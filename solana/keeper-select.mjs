// Pure helpers for what the fee keeper looks at each tick. No RPC, no keys, no imports, so they are unit-tested offline in
// scripts/test-modules.mjs. The keeper (solana/keeper.mjs) is the only caller.

/** A coin is graduated (its trading fees now come from the platform's locked DAMM v2 position, not the bonding curve) when the
 *  on-chain DBC pool says migrated OR we have already recorded its DAMM v2 pool / graduation time on the launch record.
 *  Keying off the record too is the fix for graduated coins going unclaimed: after migration the DBC virtual-pool read can come
 *  back stale, null or unreadable, which made `isMigrated` look false and skipped the whole DAMM v2 claim path. `dammPool` and
 *  `graduatedAt` are only ever set once a migration is confirmed, so once either is present the coin is graduated for good. Pure. */
export const poolIsGraduated = (l, inner) => Number(inner?.isMigrated || 0) !== 0 || Boolean(l?.dammPool || l?.graduatedAt);

/** Which pools the tick actually visits. The idle curve tail (no fees waiting, nothing parked, not an every-tick mode, no
 *  airdrop) is skipped so a big catalogue finishes in minutes, but a coin is ALWAYS kept when it is graduated, has curve fees
 *  waiting, has parked module funds, runs an always-on mode (dip / bounty / lotto) or is mid-airdrop. When the pool state could
 *  not be read (st null) the coin is kept - it is safer to look than to skip. `st` is a poolState() result; `modeRow` is the
 *  coin's row in the mode state (readModeState()[pool]). Pure. */
/** ui.169: everything a module holds for a coin beyond its pot: a Gacha coin's USDC on hand (swapped for packs, or refunded by Collector Crypt) lives on the
 *  mode row under gacha.usdcRaw, not in pendingRaw, and it buys packs on the next round like the pot does. Pure, BigInt. */
export function moduleHeldRaw(modeRow) { try { return BigInt(String(modeRow?.gacha?.usdcRaw || '0')); } catch { return 0n; } }
/** ⛏ A DLMM Pro book with something to look after (solana/pro-core.mjs hasWork, repeated here because this file imports nothing): a transaction in flight, a
 *  wall that may have been sold into, a dust order, coins to burn, a pool whose bands earn and whose farm day ends, SOL waiting to go back to the coin, or a
 *  budget big enough for a first round. Such a coin is visited every round, traded or not, and is never left behind by the market-cap floor. A book that
 *  was wound down (the coin left its module, or an operator asked) is not held by its pool alone: what it left on chain is the upkeep lane's. Pure. */
export function proHeld(modeRow) {
  const b = modeRow?.pro; if (!b || typeof b !== 'object') return false; const n = v => { try { return BigInt(String(v ?? '0')); } catch { return 0n; } };
  return Boolean(b.journal || b.wall || b.sync || (b.pool && !b.unwoundAt)) || n(b.unburnedRaw) > 0n || n(b.potSpentRaw) > 0n || n(b.handBack) > 0n || n(b.budget?.wall) + n(b.budget?.bedrock) + n(b.budget?.farm) >= 20_000_000n;
}
export function needsKeeperWork(l, st, modeRow) {
  if (poolIsGraduated(l, st?.raw?.st?.poolState) || st?.isMigrated) return true;
  if (!st) return true;
  const pendingRaw = BigInt(st.raw?.st?.poolState?.partnerQuoteFee?.toString?.() || '0');
  const parked = BigInt(modeRow?.pendingRaw || '0') + moduleHeldRaw(modeRow) + (proHeld(modeRow) ? 1n : 0n);
  const active = ['dip', 'bounty', 'lotto', 'gacha', 'paper', 'yolo'].includes(l.mode); /* ui.169: a Gacha coin draws on the clock, with whatever it holds; 🏭 ui.267: a Paper Mill coin's money is on the venue */
  return pendingRaw > 0n || parked > 0n || active || Number(l.airdropPct) > 0 || Number(l.finisherPct) > 0 || Number(l.giftPct) > 0;
}

/** Tick ordering key: featured coins first, then graduated coins (real, locked-LP fee streams) ahead of the idle curve tail, so
 *  a graduated coin's round never waits behind hundreds of idle curve pools. Higher runs first. `featured` is a boolean. Pure. */
export const keeperPriority = (l, featured) => (featured ? 2 : 0) + (Boolean(l?.dammPool || l?.graduatedAt) ? 1 : 0);

/** Cheap, RPC-free gate (from the market snapshot + mode state) for whether the keeper visits a coin THIS tick AT ALL. The keeper
 *  concentrates on coins with real size: after a grace window (default 1h from launch, so a new coin has time to fill), a coin is
 *  visited ONLY if its market cap is at or above `minMcap` (default $10K). Everything under that after the grace window is skipped,
 *  which is what keeps a big catalogue to a small, stable tick. Three things always override the market-cap floor so money is never
 *  stranded and the platform coin is never skipped: the coin is featured ($EMBER), it is graduated (a live locked-LP fee stream), or
 *  it already has money parked in ANY module (a pending pot, a jackpot, a carry, an owed pile) that must still be paid out. A skipped
 *  coin re-enters on its own the moment it trades enough to cross the market-cap floor (its snapshot row updates), or when kicked with
 *  coin:kick. `snapRow` is {marketCapUsd, volume24hUsd, lastTradeAt} or undefined (no snapshot yet); `graceSec` defaults to 1h. Pure. */
export function keeperShouldVisit(l, modeRow, snapRow, minMcap, now, featured = false, graceSec = 3600) {
  if (l?.retired) return false;                                // retired (ui.99): out of the rounds until revived or kicked
  if (l?.stopped) return false;                                // stopped (ui.198): out of EVERY keeper path until coins:stop --resume
  if (featured) return true;                                   // the platform coin is always serviced
  if (Boolean(l?.dammPool || l?.graduatedAt)) return true;     // graduated: real locked-LP fees, always claim
  // Conviction: its money lives ON THE VENUE (collateral of a leveraged position), not in the mode row, so the parked-money check
  // below cannot see it. It must always be claimed: new fees are the top-ups that shore up an underwater position and push its
  // liquidation price away. Skipping it on market cap would starve exactly the position that most needs collateral.
  if (l?.mode === 'perp') return true;
  // 🎴 Gacha (ui.169): its rounds run on the clock and its fees sit in the DBC partner bucket until the keeper claims them, so the market-cap floor
  // used to stop a small Gacha coin for good: never visited, never claimed, the pot never reached one pack. Seen live. Always serviced, like Conviction.
  if (l?.mode === 'gacha') return true;
  // 🏭 Paper Mill (ui.267): the coin's money is a balance and open positions on Papertrade, invisible to every check below; a skipped coin would stop
  // closing, staking and reopening. Always serviced, like Conviction.
  if (l?.mode === 'paper' || l?.mode === 'yolo') return true; /* 🎰 ui.271: a YOLO coin's money is a bank in its own wallet and a position on the venue */
  // money already collected for THIS coin in any module must always be paid out, never stranded by the market-cap floor
  try { for (const f of ['pendingRaw', 'parkedRaw', 'jackpotRaw', 'carryRaw', 'owedRaw', 'carryPayRaw']) if (BigInt(String(modeRow?.[f] || '0')) > 0n) return true; if (moduleHeldRaw(modeRow) > 0n) return true; if (proHeld(modeRow)) return true; /* ⛏ a wall on chain, SOL in a Pro book */ } catch {}
  // grace window: a brand-new launch gets its first hour no matter what, so it has time to reach the market-cap floor
  if (Number(l?.createdAt || 0) > now - Number(graceSec)) return true;
  // after the grace window, concentrate on coins with real size: market cap at or above the floor (default $10K), else skip
  return Number(snapRow?.marketCapUsd || 0) >= Number(minMcap);
}

/** QUIET GATE, no RPC. A coin the keeper visited recently that has not traded since, has no claim waiting to settle, and whose pot
 *  (if any) is not due before its next round boundary cannot have anything new to do: fees only arrive with trades, and a pot only
 *  moves at a round boundary. Such a coin is skipped without a single fetch. Every coin is still revisited once `sweepSec` has passed
 *  since its last visit (the trade feed can miss a swap), so nothing waits longer than that. Pure: everything comes in as arguments.
 *   modeRow.keeperAt      when the keeper last finished this coin (written by the tick)
 *   snapRow.lastTradeAt   last trade seen by the market snapshot / LaserStream
 *   pendingClaim          a fee claim sent by a previous tick that has not settled (keeper state `pending[pool]`)
 *   intervalMin           the module's round interval, so a parked pot is visited exactly when its slot arrives */
export function keeperIsQuiet(l, modeRow, snapRow, pendingClaim, now, intervalMin, sweepSec = 1800, force = false) {
  if (force) return false;
  const visited = Number(modeRow?.keeperAt || 0); if (!visited) return false;            // never visited: go
  if (!pendingClaim && !(Number(snapRow?.lastTradeAt || 0) > visited - 120) && keeperParked(modeRow, now)) return true; // parked on a repeated hard error (ui.97): only a trade, a claim to settle or a kick brings it back before its park ends
  if (now - visited >= Number(sweepSec)) return false;                                     // safety sweep
  if (l?.mode === 'gacha' && now - visited >= Math.max(60, Number(intervalMin || 15) * 60)) return false; // ui.202: a Gacha coin is visited every round (15 min), traded or not
  if (l?.mode === 'paper' || l?.mode === 'yolo') return false;                                                   // 🏭 ui.267: a Paper Mill coin is never quiet: its round may have busted on the venue a minute ago, and the lane replaces it on the next visit
  if (pendingClaim) return false;                                                         // a claim to settle
  if (l?.migrationFeePending) return false;
  if ((Number(l?.airdropPct || 0) > 0 || Number(l?.giftPct || 0) > 0) && !modeRow?.airdrop?.done) return false;          // an airdrop still to run (its state lives on the mode row)
  if (Number(snapRow?.lastTradeAt || 0) > visited - 120) return false;                    // traded since the visit (2 min margin: a trade during the visit)
  let parked = 0n; try { for (const f of ['pendingRaw', 'parkedRaw', 'jackpotRaw', 'carryRaw', 'owedRaw', 'carryPayRaw']) parked += BigInt(String(modeRow?.[f] || '0')); parked += moduleHeldRaw(modeRow); if (proHeld(modeRow)) parked += 1n; /* ⛏ a Pro book is looked after every round */ } catch { return false; }
  if (l?.mode === 'lotto' && BigInt(String(modeRow?.jackpotRaw || '0')) > 0n) return false; // the Daily Jackpot draws on the clock, not on trades
  if (parked > 0n) { const s = Math.max(60, Number(intervalMin || 15) * 60); const last = Number(modeRow?.lastRunAt || 0); if (Math.floor(now / s) !== Math.floor(last / s)) return false; } // a pot whose round is due
  return true;
}

/** DUE NOW (ui.197): a coin whose module holds money and whose round slot has rolled over since its last round (or that never ran a
 *  round). These are the visits that are LATE if they wait behind the rest of the tick, so the keeper runs them first. Pure. */
export function keeperDueNow(modeRow, now, intervalMin) {
  let held = 0n; try { for (const f of ['pendingRaw', 'parkedRaw', 'jackpotRaw', 'carryRaw', 'owedRaw', 'carryPayRaw']) held += BigInt(String(modeRow?.[f] || '0')); held += moduleHeldRaw(modeRow); if (proHeld(modeRow)) held += 1n; } catch { return false; }
  if (held <= 0n) return false;
  const s = Math.max(60, Number(intervalMin || 15) * 60); const last = Number(modeRow?.lastRunAt || 0);
  return !last || Math.floor(Number(now) / s) !== Math.floor(last / s);
}

/** STOPPED (ui.198): a coin an operator took out of the keeper for good (coins:stop). Unlike a retired coin it can be graduated, it is never
 *  kicked, and nothing it holds is swept: its pots stay where they are and stay counted as obligations. Pure. */
export const keeperStopped = l => Boolean(l?.stopped);

/** RESET (ui.197): clear everything on a mode-state row that can make a coin look stuck or keep the keeper away from it: failed-round memory,
 *  parking (error streak), the quiet gate's last visit, the round clock, the owed-settlement hour and the empty-round count. NEVER touches money
 *  (pots, jackpots, carries, owed piles, escrows, once-only guards). Mutates `s`, returns what it cleared. Pure, no I/O. */
export function resetKeeperRow(s, { dry = false } = {}) {
  const did = { error: false, parked: false, clock: false, visit: false, owed: false };
  if (!s || typeof s !== 'object') return did;
  if (s.lastError || s.lastErrorAt) { did.error = true; if (!dry) { delete s.lastError; delete s.lastErrorAt; delete s.errorCount; } }
  if (Number(s.errorStreak || 0) > 0) { did.parked = true; if (!dry) s.errorStreak = 0; }
  if (s.lastRunAt) { did.clock = true; if (!dry) s.lastRunAt = 0; }
  if (s.keeperAt) { did.visit = true; if (!dry) s.keeperAt = 0; }
  if (s.owedSettledAt) { did.owed = true; if (!dry) s.owedSettledAt = 0; }
  if (!dry && Number(s.emptyRounds || 0) > 0) s.emptyRounds = 0;
  return did;
}
export function resetKeeperState(state, { dry = false } = {}) {
  const n = { errors: 0, parked: 0, clocks: 0, visits: 0, owed: 0 };
  for (const s of Object.values(state || {})) { const d = resetKeeperRow(s, { dry }); n.errors += d.error; n.parked += d.parked; n.clocks += d.clock; n.visits += d.visit; n.owed += d.owed; }
  return n;
}

/** PARKING (ui.97). Some visits end the same way every time and no amount of retrying changes it before something else happens: a holders
 *  round with no holders, a transfer the chain refuses in simulation (frozen account, a hook, a bad recipient), the $EMBER guard. Retrying such
 *  a coin every tick costs a holder scan or a simulation per round and fills the log with the same line. A coin whose visit ended with one of
 *  these is parked: skipped without a fetch for 1 h after the first failure, doubling with every consecutive failure up to 24 h. A trade since
 *  the last visit (a buy creates the missing holder; a new fee changes the transfer), a claim waiting to settle or `coin:kick` end the park at
 *  once; a clean visit resets the streak. Transient errors (RPC, timeouts, rate limits) never park: they are retried as before. Pure. */
export const KEEPER_PARK_ERRORS = /no holders|simulation failed|simulation:|custom program error|insufficient funds|0x1 \(|frozen|transfer hook|blacklist|EMBER_SELL_BLOCKED|no eligible|nothing to pay to/i;
export const KEEPER_PARK_TRANSIENT = /timed out|timeout|429|rate limit|ECONN|fetch failed|socket|503|502|blockhash|Too Many|not confirmed/i;
export const keeperParkSec = streak => Math.min(24 * 3600, 3600 * 2 ** Math.max(0, Number(streak || 1) - 1));
export function keeperParkable(msg) { const m = String(msg || ''); return Boolean(m) && KEEPER_PARK_ERRORS.test(m) && !KEEPER_PARK_TRANSIENT.test(m); }
/** Unix time the park ends, or 0 when the coin is not parked. */
export function keeperParked(modeRow, now) { const streak = Number(modeRow?.errorStreak || 0); const at = Number(modeRow?.lastErrorAt || 0); if (!streak || !at || !keeperParkable(modeRow?.lastError)) return 0; const until = at + keeperParkSec(streak); return until > Number(now) ? until : 0; }
