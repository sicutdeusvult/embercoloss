/** Read-only EMBER accounting. No SDK, network, keypair, signing or trading imports.
 * Raw token amounts are decimal BigInt strings. Numbers are presentation values only.
 * USD estimates and transaction/history coverage are deliberately separate.
 */
export const SCHEMA_VERSION = 2;
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const SYSTEM = '11111111111111111111111111111111';
export const SOL = 'So11111111111111111111111111111111111111112';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TOKEN_PROGRAMS = new Set([TOKEN, TOKEN2022]);
const pk = x => x?.toBase58?.() || x?.pubkey?.toBase58?.() || String(x?.pubkey ?? x ?? '');
const integer = x => { if (typeof x === 'number' && !Number.isSafeInteger(x)) throw new Error('unsafe integer in transaction'); if (!/^-?\d+$/.test(String(x ?? ''))) throw new Error('missing/invalid raw amount'); return BigInt(x); };
const pos = n => n > 0n ? n : 0n;
export const units = (raw, decimals = 6) => Number(raw || 0) / 10 ** decimals;
export function decimalRaw(value, decimals = 6) {
  const s = String(value); if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error('amount must be a decimal string');
  const negative = s.startsWith('-'), [a, b = ''] = s.replace(/^-/, '').split('.');
  if (b.length > decimals && /[1-9]/.test(b.slice(decimals))) throw new Error('amount exceeds mint precision');
  return ((negative ? -1n : 1n) * BigInt(a + b.slice(0, decimals).padEnd(decimals, '0'))).toString();
}
export const dayOf = t => new Date(t * 1000).toISOString().slice(0, 10);
export function parseTimestamp(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const s = String(value), n = /^\d+$/.test(s) ? Number(s) : Date.parse(s) / 1000;
  if (!Number.isSafeInteger(n) || n < 1_000_000_000 || n > 10_000_000_000) throw new Error(`invalid timestamp: ${s}; use ISO UTC or Unix seconds`);
  return n;
}
function base58Decode(s) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; let n = 0n;
  for (const c of s) { const d = alphabet.indexOf(c); if (d < 0) throw new Error('invalid base58'); n = n * 58n + BigInt(d); }
  const out = []; while (n) { out.push(Number(n & 255n)); n >>= 8n; }
  for (const c of s) { if (c !== '1') break; out.push(0); }
  return Buffer.from(out.reverse());
}
function transactionKeys(tx) {
  const keys = (tx.transaction?.message?.accountKeys || []).map(pk);
  // jsonParsed keys already include lookup-table accounts. Plain json has static keys only.
  if ((tx.transaction?.message?.accountKeys || []).every(k => typeof k === 'string')) {
    keys.push(...(tx.meta?.loadedAddresses?.writable || []).map(pk), ...(tx.meta?.loadedAddresses?.readonly || []).map(pk));
  }
  return keys;
}
function instructions(tx, keys) {
  const roots = tx.transaction?.message?.instructions || [];
  const list = roots.map((ix, index) => ({ ...ix, root: index }));
  for (const group of tx.meta?.innerInstructions || []) for (const ix of group.instructions || []) list.push({ ...ix, root: group.index });
  return list.map(ix => {
    const programId = pk(ix.programId || keys[ix.programIdIndex]);
    if (ix.parsed) return { ...ix, programId };
    if (!TOKEN_PROGRAMS.has(programId) || !ix.data) return { ...ix, programId };
    try {
      const b = Array.isArray(ix.data) ? Buffer.from(ix.data[0], ix.data[1]) : base58Decode(ix.data);
      const a = (ix.accounts || []).map(k => typeof k === 'number' ? keys[k] : pk(k));
      const raw = offset => b.readBigUInt64LE(offset).toString(); let type, info;
      if (b[0] === 3) { type = 'transfer'; info = { source: a[0], destination: a[1], amount: raw(1) }; }
      if (b[0] === 12) { type = 'transferChecked'; info = { source: a[0], mint: a[1], destination: a[2], tokenAmount: { amount: raw(1), decimals: b[9] } }; }
      if (b[0] === 8 || b[0] === 15) { type = b[0] === 8 ? 'burn' : 'burnChecked'; info = { account: a[0], mint: a[1], amount: raw(1) }; }
      if (b[0] === 7 || b[0] === 14) { type = 'mintTo'; info = { mint: a[0], account: a[1], amount: raw(1) }; }
      if (b[0] === 9) { type = 'closeAccount'; info = { account: a[0], destination: a[1] }; }
      // Token-2022 TransferFeeExtension::TransferCheckedWithFee.
      if (b[0] === 26 && b[1] === 1) { type = 'transferCheckedWithFee'; info = { source: a[0], mint: a[1], destination: a[2], tokenAmount: { amount: raw(2), decimals: b[10] }, feeAmount: raw(11) }; }
      return { ...ix, programId, ...(type ? { parsed: { type, info } } : {}) };
    } catch { return { ...ix, programId, decodeError: true }; }
  });
}

/** Ownership discovery is separate from movement classification: an empty account can be
 * created in one transaction and used/closed in another. Keep it even when classify() is null. */
export function discoverAccounts(tx, { wallet, mint }) {
  const keys = transactionKeys(tx), result = new Set(), births = [];
  for (const b of [...(tx.meta?.preTokenBalances || []), ...(tx.meta?.postTokenBalances || [])]) if (b.owner === wallet && b.mint === mint && keys[b.accountIndex]) result.add(keys[b.accountIndex]);
  for (const ix of instructions(tx, keys)) {
    const info = ix.parsed?.info || {}, type = ix.parsed?.type || '';
    if (TOKEN_PROGRAMS.has(ix.programId) && /^initializeAccount/.test(type) && info.owner === wallet && info.mint === mint) { result.add(info.account); births.push(info.account); }
    if (/spl-associated-token-account/.test(ix.program || '') && /create/i.test(type) && info.wallet === wallet && info.mint === mint) { result.add(info.account); births.push(info.account); }
  }
  return { accounts: [...result], births };
}

/** Classifies supported token instructions and owner balance changes, not Helius type labels.
 * Unknown/ambiguous activity is retained for review; it never silently makes an audit complete.
 * mineHint is only a fallback when the RPC omits owner metadata. Metadata wins over hints.
 */
export function classify(tx, mineHint = new Set(), { wallet, mint, decimals = 6 } = {}) {
  if (!wallet || !mint) throw new Error('wallet and mint are required');
  if (!tx?.meta) throw new Error('transaction metadata unavailable');
  if (tx.meta.err) return null;
  const keys = transactionKeys(tx), ixs = instructions(tx, keys), accounts = new Map(), review = new Set();
  const A = address => { if (!accounts.has(address)) accounts.set(address, { address, pre: 0n, post: 0n, decimals: undefined, mint: '', owner: '' }); return accounts.get(address); };
  for (const [phase, rows] of [['pre', tx.meta.preTokenBalances], ['post', tx.meta.postTokenBalances]]) {
    for (const b of rows || []) {
      const address = keys[b.accountIndex]; if (!address) throw new Error('token balance account index unavailable');
      const a = A(address), u = b.uiTokenAmount || {}; a[phase] = integer(u.amount);
      a[`${phase}Seen`] = true; a.index = b.accountIndex; a.mint = b.mint; a.decimals = Number(u.decimals);
      if (b.owner) { if (a.owner && a.owner !== b.owner && b.mint === mint) review.add('token-account ownership changed inside transaction'); a.owner = b.owner; a[`${phase}Owner`] = b.owner; }
    }
  }
  // Closed temporary accounts may appear only in initializeAccount instructions, not balance arrays.
  for (const ix of ixs) {
    const info = ix.parsed?.info || {}, type = ix.parsed?.type || '';
    if (TOKEN_PROGRAMS.has(ix.programId) && /^initializeAccount/.test(type) && info.account) Object.assign(A(info.account), { mint: info.mint, owner: info.owner, initialized: true });
    if (/spl-associated-token-account/.test(ix.program || '') && /create/i.test(type) && info.account) Object.assign(A(info.account), { mint: info.mint, owner: info.wallet, initialized: true });
  }
  const mine = (address, target = null) => {
    const a = accounts.get(address); if (target && a?.mint && a.mint !== target) return false;
    return a?.owner ? a.owner === wallet : mineHint.has(address) && (!target || target === mint);
  };
  for (const address of mineHint) { const a = A(address); if (!a.owner) { a.owner = wallet; a.mint ||= mint; a.decimals ??= decimals; } }
  const targetAccounts = [...accounts.values()].filter(a => a.mint === mint && mine(a.address, mint));
  const otherDelta = new Map(); let net = 0n;
  for (const a of accounts.values()) {
    if (!mine(a.address)) continue;
    if (a.mint === mint) net += a.post - a.pre;
    else if (a.mint && a.mint !== SOL) {
      const prev = otherDelta.get(a.mint) || { raw: 0n, decimals: a.decimals };
      prev.raw += a.post - a.pre; otherDelta.set(a.mint, prev);
    }
  }
  const groups = new Map();
  const G = root => { if (!groups.has(root)) groups.set(root, { incoming: 0n, outgoing: 0n, counter: new Map(), destinations: new Set(), swap: false }); return groups.get(root); };
  // These are evidence hints, never input-token allowlists. Unknown programs with a parsed Swap/Route are supported too.
  const roots = tx.transaction?.message?.instructions || [];
  for (const [index, ix] of roots.entries()) {
    const id = pk(ix.programId || keys[ix.programIdIndex]);
    G(index).swap = /^(JUP[246]|JUP6|JUPv|jup)/.test(id) || /swap|route/i.test(ix.parsed?.type || '');
  }
  // Map a swap log to its top-level invocation, rather than marking unrelated transfers as swaps.
  let logRoot = -1;
  for (const line of tx.meta.logMessages || []) {
    const rootInvoke = /^Program (\S+) invoke \[1\]/.exec(line);
    if (rootInvoke) { const found = roots.findIndex((ix, index) => index > logRoot && pk(ix.programId || keys[ix.programIdIndex]) === rootInvoke[1]); logRoot = found >= 0 ? found : -1; }
    if (/Program log:.*(?:Instruction:.*(?:Swap|Route)|swap[_ :]|route[_ :])/i.test(line) && logRoot >= 0) G(logRoot).swap = true;
  }
  for (const ix of ixs) {
    const info = ix.parsed?.info || {};
    if (ix.programId !== SYSTEM || !/^transfer(?:WithSeed)?$/.test(ix.parsed?.type || '')) continue;
    const from = info.source === wallet, to = info.destination === wallet;
    if (from === to || (from && mine(info.destination)) || (to && mine(info.source))) continue;
    const g = G(ix.root), c = g.counter.get(SOL) || { raw: 0n, decimals: 9 };
    c.raw += (to ? 1n : -1n) * integer(info.lamports); g.counter.set(SOL, c);
  }
  let burned = 0n, minted = 0n, burnInstructions = 0; const paidOwners = new Set();
  for (const ix of ixs) {
    if (!TOKEN_PROGRAMS.has(ix.programId)) continue;
    const type = ix.parsed?.type || '', info = ix.parsed?.info || {};
    if (!ix.parsed) {
      const touched = (ix.accounts || []).map(k => typeof k === 'number' ? keys[k] : pk(k)).some(a => mine(a, mint));
      if (touched) review.add('unparsed token instruction touches EMBER');
      continue;
    }
    const getAmount = () => integer(info.tokenAmount?.amount ?? info.amount);
    if (/^burn(?:Checked)?$/.test(type) && mine(info.account, mint)) {
      if (info.mint && info.mint !== mint) { review.add('burn mint differs from source mint'); continue; }
      burned += getAmount(); burnInstructions++; continue;
    }
    if (/^mintTo/.test(type) && mine(info.account, mint) && info.mint === mint) { minted += getAmount(); continue; }
    if (!/^transfer/.test(type)) continue;
    const source = accounts.get(info.source), dest = accounts.get(info.destination);
    const transferMint = info.mint || source?.mint || dest?.mint;
    const from = mine(info.source, transferMint), to = mine(info.destination, transferMint);
    if (from === to || !transferMint) continue;
    const amount = getAmount(), fee = info.feeAmount !== undefined ? integer(info.feeAmount?.amount ?? info.feeAmount) : 0n;
    const g = G(ix.root);
    if (transferMint === mint) {
      if (to) g.incoming += amount - fee;
      else { g.outgoing += amount; g.destinations.add(dest?.owner || info.destination); }
    } else {
      const d = Number(info.tokenAmount?.decimals ?? source?.decimals ?? dest?.decimals);
      if (!Number.isInteger(d)) { review.add('counter-asset decimals unavailable'); continue; }
      const c = g.counter.get(transferMint) || { raw: 0n, decimals: d };
      c.raw += to ? amount - fee : -amount; g.counter.set(transferMint, c);
    }
  }
  // Native SOL + ALL owned token-account lamports: wrapping, unwrapping and ATA rent cancel internally.
  // A pre-existing WSOL spend is represented here once, not again as a separate WSOL balance delta.
  let native = 0n; const wi = keys.indexOf(wallet), feePayer = keys[0] === wallet;
  if (wi >= 0) {
    native = integer(tx.meta.postBalances?.[wi] ?? 0) - integer(tx.meta.preBalances?.[wi] ?? 0) + (feePayer ? integer(tx.meta.fee ?? 0) : 0n);
    for (const a of accounts.values()) {
      const index = keys.indexOf(a.address); if (index < 0 || !mine(a.address)) continue;
      native += integer(tx.meta.postBalances?.[index] ?? 0) - integer(tx.meta.preBalances?.[index] ?? 0);
    }
    // Rent spent creating somebody else's token account is not consideration paid for EMBER.
    for (const ix of ixs) {
      const info = ix.parsed?.info || {}, type = ix.parsed?.type || '';
      if (ix.programId === SYSTEM && /^createAccount/.test(type) && info.source === wallet && accounts.has(info.newAccount) && !mine(info.newAccount)) native += integer(info.lamports ?? 0);
      // Closing somebody else's non-native token account into the keeper returns rent, not sale proceeds.
      if (TOKEN_PROGRAMS.has(ix.programId) && type === 'closeAccount' && info.destination === wallet && !mine(info.account)) {
        const a = accounts.get(info.account), i = keys.indexOf(info.account);
        if (i >= 0 && a?.mint && a.mint !== SOL) native -= integer(tx.meta.preBalances?.[i] ?? 0);
      }
    }
  }
  const observedSpent = [...otherDelta].filter(([, v]) => v.raw < 0n).map(([m, v]) => ({ mint: m, raw: (-v.raw).toString(), decimals: v.decimals, amount: units(-v.raw, v.decimals) }));
  if (native < 0n) observedSpent.push({ mint: SOL, raw: (-native).toString(), decimals: 9, amount: units(-native, 9) });
  const observedGot = [...otherDelta].filter(([, v]) => v.raw > 0n).map(([m, v]) => ({ mint: m, raw: v.raw.toString(), decimals: v.decimals, amount: units(v.raw, v.decimals) }));
  if (native > 0n) observedGot.push({ mint: SOL, raw: native.toString(), decimals: 9, amount: units(native, 9) });
  let bought = 0n, sold = 0n, received = 0n, paid = 0n, unclassifiedIn = 0n, unclassifiedOut = 0n;
  const spend = new Map(), proceeds = new Map();
  const addAsset = (map, m, raw, d) => { const old = map.get(m) || { raw: 0n, decimals: d }; old.raw += raw; map.set(m, old); };
  const active = [...groups.values()].filter(g => g.incoming || g.outgoing);
  for (const g of active) {
    const delta = g.incoming - g.outgoing;
    const counterSpent = [...g.counter].filter(([, v]) => v.raw < 0n), counterGot = [...g.counter].filter(([, v]) => v.raw > 0n);
    const hasPay = counterSpent.length || (active.length === 1 && observedSpent.length);
    const hasReturn = counterGot.length || (active.length === 1 && observedGot.length);
    if (g.swap && delta > 0n && hasPay) {
      bought += delta;
      if (counterSpent.length) for (const [m, v] of counterSpent) addAsset(spend, m, -v.raw, v.decimals);
      else for (const sp of observedSpent) addAsset(spend, sp.mint, BigInt(sp.raw), sp.decimals);
    } else if (g.swap && delta < 0n && hasReturn) {
      sold -= delta;
      if (counterGot.length) for (const [m, v] of counterGot) addAsset(proceeds, m, v.raw, v.decimals);
      else for (const sp of observedGot) addAsset(proceeds, sp.mint, BigInt(sp.raw), sp.decimals);
    } else if (g.swap && delta === 0n) {
      // EMBER was an intermediate route leg or was returned; not a gross buy and sale.
    } else if (g.swap || (delta > 0n && hasPay) || (delta < 0n && hasReturn)) {
      review.add('exchange could not be attributed safely to a swap'); unclassifiedIn += pos(delta); unclassifiedOut += pos(-delta);
    } else {
      received += g.incoming; paid += g.outgoing; for (const owner of g.destinations) paidOwners.add(owner);
    }
  }
  // If token instructions are absent, keep unexplained movements visible instead of inventing buys/burns.
  const accounted = bought + received + minted + unclassifiedIn - sold - paid - burned - unclassifiedOut;
  const residual = net - accounted;
  if (residual) { review.add('token balance/instruction reconciliation mismatch'); unclassifiedIn += pos(residual); unclassifiedOut += pos(-residual); }
  if (!net && !burned && !bought && !sold && !received && !paid && !minted && !unclassifiedIn && !unclassifiedOut && !review.size) return null;
  const assets = map => [...map].map(([m, v]) => ({ mint: m, raw: v.raw.toString(), decimals: v.decimals, amount: units(v.raw, v.decimals) }));
  const spentAll = assets(spend), gotAll = assets(proceeds);
  const out = { bought: units(bought, decimals), burned: units(burned, decimals), sold: units(sold, decimals), received: units(received, decimals), paid: units(paid, decimals), minted: units(minted, decimals), unclassifiedIn: units(unclassifiedIn, decimals), unclassifiedOut: units(unclassifiedOut, decimals), spentAll, spent: spentAll[0] || null, gotAll, got: gotAll[0] || null, paidTo: paidOwners.size, burnInstructions, review: [...review], ownedAccounts: targetAccounts.map(a => a.address), emberDeltaRaw: net.toString(), decimals };
  for (const [k, value] of Object.entries({ bought, burned, sold, received, paid, minted, unclassifiedIn, unclassifiedOut })) out[`${k}Raw`] = value.toString();
  out.accountingResidualRaw = (net - bought - received - minted - unclassifiedIn + sold + paid + burned + unclassifiedOut).toString();
  return out;
}

/** Same-day ledger prices only. Stable-peg assumptions are estimates, not exact USD fills.
 * Historical prices never silently fall back to today's price or a different day's price.
 */
export function priceOracle(rows = [], supplied = new Map()) {
  const samples = new Map();
  for (const r of rows) if (r.kind === 'claim' && r.at && r.quoteMint && Number(r.quoteUsd) > 0) {
    const key = `${dayOf(r.at)}|${r.quoteMint}`; if (!samples.has(key)) samples.set(key, []); samples.get(key).push(Number(r.quoteUsd));
  }
  const medians = new Map([...samples].map(([k, a]) => { a.sort((x, y) => x - y); const i = Math.floor(a.length / 2); return [k, a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2]; }));
  return (mint, day, at, signature) => {
    const custom = supplied.get(`${signature}|${mint}`) || supplied.get(`${day}|${mint}`);
    if (custom && Number(custom.usd) > 0 && custom.source) return { usd: Number(custom.usd), source: String(custom.source), estimate: custom.exact !== true };
    const p = medians.get(`${day}|${mint}`); if (p) return { usd: p, source: 'same-day-ledger-median', estimate: true };
    if (mint === USDC) return { usd: 1, source: 'USDC-peg-assumption', estimate: true };
    return { usd: null, source: 'unpriced', estimate: true };
  };
}
const AMOUNTS = ['bought', 'burned', 'paid', 'received', 'sold', 'minted', 'unclassifiedIn', 'unclassifiedOut'];
function blankDay(day) {
  const x = { day, boughtUsd: 0, buys: 0, burns: 0, burnInstructions: 0, paidTxs: 0, paidTo: 0, txs: 0, pricedBuys: 0, unpricedBuys: 0, estimatedBuys: 0, reviewTransactions: 0, boughtUsdComplete: true, spent: {}, spentRaw: {}, unpricedSpent: {}, priceSources: {} };
  for (const k of AMOUNTS) { x[k] = 0; x[`${k}Raw`] = '0'; } return x;
}
export function foldDays(entries, price = priceOracle(), since = 0, { until = Infinity, fill = false, now = Date.now() / 1000, decimals = 6 } = {}) {
  const days = new Map(); const D = d => { if (!days.has(d)) days.set(d, blankDay(d)); return days.get(d); };
  if (fill) { const last = Number.isFinite(until) ? until : now + 1; if (last - since > 3660 * 86400) throw new Error('report range exceeds ten years'); for (let at = Math.floor(since / 86400) * 86400; at < last; at += 86400) D(dayOf(at)); }
  for (const [sig, e] of Object.entries(entries)) {
    if (!e || e.skip || !e.at || e.at < since || e.at >= until) continue;
    const x = D(dayOf(e.at)); x.txs++; x.reviewTransactions += e.review?.length ? 1 : 0;
    for (const k of AMOUNTS) x[`${k}Raw`] = (BigInt(x[`${k}Raw`]) + BigInt(e[`${k}Raw`] ?? decimalRaw(e[k] || 0, e.decimals ?? decimals))).toString();
    if (BigInt(e.boughtRaw ?? decimalRaw(e.bought || 0, decimals)) > 0n) {
      x.buys++; let missing = false, estimated = false; const spent = e.spentAll?.length ? e.spentAll : e.spent ? [e.spent] : [];
      if (!spent.length) missing = true;
      for (const sp of spent) {
        const p = price(sp.mint, x.day, e.at, sig), amount = sp.raw !== undefined ? units(sp.raw, sp.decimals) : sp.amount;
        x.spent[sp.mint] = (x.spent[sp.mint] || 0) + amount;
        const prev = x.spentRaw[sp.mint] || { raw: '0', decimals: sp.decimals ?? 9 };
        prev.raw = (BigInt(prev.raw) + BigInt(sp.raw ?? decimalRaw(sp.amount, prev.decimals))).toString(); x.spentRaw[sp.mint] = prev;
        x.priceSources[p.source || 'unpriced'] = (x.priceSources[p.source || 'unpriced'] || 0) + 1;
        if (!(Number(p.usd) > 0)) { missing = true; x.unpricedSpent[sp.mint] = (x.unpricedSpent[sp.mint] || 0) + amount; }
        else { x.boughtUsd += amount * Number(p.usd); estimated ||= p.estimate !== false; }
      }
      if (missing) x.unpricedBuys++; else x.pricedBuys++;
      if (estimated) x.estimatedBuys++;
    }
    if (BigInt(e.burnedRaw ?? decimalRaw(e.burned || 0, decimals)) > 0n) { x.burns++; x.burnInstructions += e.burnInstructions || 1; }
    if (BigInt(e.paidRaw ?? decimalRaw(e.paid || 0, decimals)) > 0n) { x.paidTxs++; x.paidTo += e.paidTo || 0; }
  }
  const ordered = [...days.values()].sort((a, b) => a.day.localeCompare(b.day)), totals = blankDay('TOTAL');
  for (const x of ordered) {
    x.boughtUsdComplete = x.unpricedBuys === 0;
    for (const field of ['spent', 'unpricedSpent', 'priceSources']) for (const [key, n] of Object.entries(x[field])) totals[field][key] = (totals[field][key] || 0) + n;
    for (const [mint, value] of Object.entries(x.spentRaw)) { const old = totals.spentRaw[mint] || { raw: '0', decimals: value.decimals }; old.raw = (BigInt(old.raw) + BigInt(value.raw)).toString(); totals.spentRaw[mint] = old; }
    for (const k of AMOUNTS) { x[k] = units(x[`${k}Raw`], decimals); totals[`${k}Raw`] = (BigInt(totals[`${k}Raw`]) + BigInt(x[`${k}Raw`])).toString(); }
    for (const k of ['boughtUsd', 'buys', 'burns', 'burnInstructions', 'paidTxs', 'paidTo', 'txs', 'pricedBuys', 'unpricedBuys', 'estimatedBuys', 'reviewTransactions']) totals[k] += x[k];
    x.open = x.day === dayOf(now); x.future = Date.parse(`${x.day}T00:00:00Z`) / 1000 > now;
  }
  for (const k of AMOUNTS) totals[k] = units(totals[`${k}Raw`], decimals);
  totals.boughtUsdComplete = totals.unpricedBuys === 0;
  return { days: ordered.reverse(), totals };
}

export function newState({ wallet, mint, since, decimals = 6 }) {
  return { schemaVersion: SCHEMA_VERSION, wallet, mint, since, decimals, entries: {}, accounts: [], accountBirths: {}, addresses: [], cursor: {}, pending: {}, revision: 0, updatedAt: 0, headUpdatedAt: 0, lastRunAt: 0, lastError: '', balance: null, balanceAt: 0, discoveryOk: false };
}
const cursor = () => ({ newest: '', newestAt: 0, before: '', oldestAt: 0, backfilled: false, endReason: '', head: null, back: null, headCheckedAt: 0 });
export function coverage(st, now = Date.now() / 1000) {
  const cursors = st.addresses.map(a => st.cursor[a]).filter(Boolean), pending = Object.values(st.pending || {});
  const initialized = cursors.length > 0 && cursors.length === st.addresses.length;
  const historyComplete = initialized && cursors.every(c => c.backfilled);
  const caughtUp = initialized && cursors.every(c => c.headCheckedAt > 0 && !c.head);
  const reviewTransactions = Object.values(st.entries).filter(e => !e.skip && e.review?.length).length;
  const reachedAt = initialized && cursors.every(c => c.backfilled || c.oldestAt) ? Math.max(st.since, ...cursors.map(c => c.backfilled ? st.since : c.oldestAt)) : 0;
  const headUpdatedAt = initialized ? Math.min(...cursors.map(c => c.headCheckedAt || 0)) : 0;
  return { wallet: st.wallet, mint: st.mint, since: st.since, sinceDay: dayOf(st.since), revision: st.revision, schemaVersion: st.schemaVersion, source: 'raw-rpc-v2', addresses: st.addresses.length, accounts: st.accounts, scannedSignatures: Object.keys(st.entries).length, txs: Object.values(st.entries).filter(e => !e.skip).length, historyComplete, caughtUp, complete: historyComplete && caughtUp && st.discoveryOk && !pending.length && !reviewTransactions && !st.lastError, pendingTransactions: pending.length, reviewTransactions, reachedAt, headUpdatedAt, freshnessSeconds: headUpdatedAt ? Math.max(0, now - headUpdatedAt) : null, balance: st.balance, balanceAt: st.balanceAt, balanceComplete: st.balance !== null, updatedAt: st.updatedAt, lastRunAt: st.lastRunAt, lastError: st.lastError, lanes: st.lanes || [] };
}
export function report(st, price = priceOracle(), { since = st.since, until = Infinity, now = Date.now() / 1000, fill = true } = {}) {
  const v = foldDays(st.entries, price, since, { until, now, fill, decimals: st.decimals }), status = coverage(st, now);
  for (const d of v.days) {
    const start = Date.parse(`${d.day}T00:00:00Z`) / 1000, end = start + 86400;
    d.partial = !st.discoveryOk || !st.addresses.length || st.addresses.some(a => {
      const c = st.cursor[a]; if (!c) return true;
      if (!c.backfilled && (!c.oldestAt || c.oldestAt > start)) return true;
      if (c.head && (!c.head.anchorAt || c.head.anchorAt < end)) return true;
      return !c.headCheckedAt || (!d.open && c.headCheckedAt < end);
    }) || Object.values(st.pending).some(e => !e.at || (e.at >= start && e.at < end)) || d.reviewTransactions > 0 || d.future;
    d.coverage = d.future ? 'future' : d.partial ? 'partial' : d.open ? 'open' : 'complete';
    d.boughtUsd = Math.round(d.boughtUsd * 100) / 100;
  }
  const chronological = [...v.days].reverse();
  for (let i = 0; i < chronological.length; i++) {
    const d = chronological[i], prev = chronological[i - 1]; d.change = {};
    for (const k of ['bought', 'burned', 'boughtUsd']) {
      const eligible = prev && !prev.partial && !d.partial && !prev.open && !d.open && (k !== 'boughtUsd' || (d.boughtUsdComplete && prev.boughtUsdComplete));
      d.change[k] = eligible ? { amount: d[k] - prev[k], pct: prev[k] === 0 ? null : 100 * (d[k] - prev[k]) / prev[k] } : null;
    }
  }
  // Sum displayed daily dollars; raw token totals are never rounded to cents/two token decimals.
  v.totals.boughtUsd = Math.round(v.days.reduce((s, d) => s + d.boughtUsd, 0) * 100) / 100;
  return { ...status, ...v, reportSince: since, reportUntilExclusive: Number.isFinite(until) ? until : null, timezone: 'UTC', pricing: 'Same-day ledger or supplied historical observations; no current-price fallback. Unpriced inputs are not zero-dollar buys.' };
}

/** Resumable signature/page state machine. One bounded transaction batch is a scheduling unit.
 * A page and its frozen head anchor live on disk until ALL signatures have a terminal result.
 * Null/failed fetches stay pending. Only an observed old anchor advances the head watermark.
 * Empty/short pages do not prove historical completeness unless archiveConfirmed is explicit.
 */
export async function scanPass(st, {
  fetchSignatures, fetchTransactions, save = async () => {}, now = () => Date.now(),
  budgetMs = 45_000, full = false, pageSize = 1000, batchSize = 10,
  archiveConfirmed = false, onEntry = async () => {}, maxSteps = Infinity,
} = {}) {
  const started = now(), deadline = full ? Infinity : started + budgetMs;
  st.lastRunAt = Math.floor(started / 1000); st.lastError = '';
  for (const a of st.addresses) st.cursor[a] ||= cursor();
  const checked = new Set(), blocked = new Set(); let steps = 0, progress = true;
  const persist = async () => { st.revision++; st.updatedAt = Math.floor(now() / 1000); await save(st); };
  async function step(address, mode) {
    const c = st.cursor[address];
    if (mode === 'head' && ((!c.newest && !c.backfilled) || checked.has(address))) return false;
    if (mode === 'back' && c.backfilled) return false;
    const label = `${address}|${mode}`; if (blocked.has(label)) return false;
    let p = c[mode];
    if (!p) {
      p = mode === 'head' ? { anchor: c.newest, anchorAt: c.newestAt, target: '', targetAt: 0, before: '', rows: null, reachedAnchor: false } : { before: c.before, rows: null };
      c[mode] = p;
    }
    if (!p.rows) {
      let rows;
      try { rows = await fetchSignatures(address, { limit: pageSize, ...(p.before ? { before: p.before } : {}) }); }
      catch (e) { st.lastError = `signature page: ${safeMessage(e)}`; blocked.add(label); await persist(); return false; }
      if (!Array.isArray(rows)) throw new Error('RPC signature result is not an array');
      if (rows.length && rows[rows.length - 1].signature === p.before) { st.lastError = 'RPC repeated pagination cursor'; blocked.add(label); await persist(); return false; }
      if (mode === 'head') {
        if (!p.target && rows.length) { p.target = rows[0].signature; p.targetAt = rows[0].blockTime || 0; }
        const anchor = rows.findIndex(r => r.signature === p.anchor);
        if (anchor >= 0) { rows = rows.slice(0, anchor); p.reachedAnchor = true; }
        else if (!rows.length && !p.anchor && archiveConfirmed) p.reachedAnchor = true;
        else if (!rows.length) { st.lastError = 'head anchor not reached; archival RPC or a controlled rescan is required'; blocked.add(label); await persist(); return false; }
      } else if (!rows.length) {
        c.endReason = 'empty';
        if (archiveConfirmed) { c.backfilled = true; c.endReason = 'archival-exhaustion'; c.headCheckedAt ||= Math.floor(now() / 1000); c.back = null; }
        else { st.lastError = 'empty history before date boundary; confirm archival retention, do not mark complete'; c.back = null; blocked.add(label); }
        await persist(); return true;
      }
      p.rows = rows;
      // Capture the initial head in the same durable page. New arrivals cannot fall between head and backfill.
      if (mode === 'back' && !c.newest && rows.length) { c.newest = rows[0].signature; c.newestAt = rows[0].blockTime || 0; }
      await persist();
    }
    const missing = p.rows.filter(s => !st.entries[s.signature]);
    const todo = missing.slice(0, batchSize), toRead = [];
    for (const s of todo) {
      if (s.err && s.blockTime) { st.entries[s.signature] = { at: s.blockTime, slot: s.slot, skip: 'failed transaction' }; delete st.pending[s.signature]; }
      else if (s.blockTime && s.blockTime < st.since) { st.entries[s.signature] = { at: s.blockTime, slot: s.slot, skip: 'before since' }; delete st.pending[s.signature]; }
      else toRead.push(s);
    }
    if (toRead.length) {
      let txs;
      try { txs = await fetchTransactions(toRead.map(s => s.signature)); if (!Array.isArray(txs) || txs.length !== toRead.length) throw new Error('short transaction batch'); }
      catch (e) { txs = toRead.map(() => null); st.lastError = `transactions: ${safeMessage(e)}`; }
      for (let i = 0; i < toRead.length; i++) {
        const s = toRead[i], tx = txs[i];
        try {
          if (!tx?.meta) throw new Error('RPC returned null/missing metadata; queued for retry');
          const at = Number(tx.blockTime || s.blockTime || 0); if (!at) throw new Error('blockTime missing; queued for retry');
          if (tx.transaction?.signatures?.length && pk(tx.transaction.signatures[0]) !== s.signature) throw new Error('RPC transaction/signature mismatch');
          const discovered = tx.meta.err ? { accounts: [], births: [] } : discoverAccounts(tx, st);
          st.accountBirths ||= {};
          for (const a of discovered.births) st.accountBirths[a] = Math.min(st.accountBirths[a] || at, at);
          for (const a of discovered.accounts) {
            if (!st.accounts.includes(a)) st.accounts.push(a);
            if (!st.addresses.includes(a)) { st.addresses.push(a); st.cursor[a] = cursor(); }
          }
          const e = tx.meta.err ? { skip: 'failed transaction' } : at < st.since ? { skip: 'before since' } : classify(tx, new Set(st.accounts), st);
          const entry = { at, slot: Number(tx.slot || s.slot || 0), ...(e || { skip: 'no EMBER movement' }) };
          await onEntry(s.signature, tx, entry);
          st.entries[s.signature] = entry;
          for (const a of e?.ownedAccounts || []) {
            if (!st.accounts.includes(a)) st.accounts.push(a);
            if (!st.addresses.includes(a)) { st.addresses.push(a); st.cursor[a] = cursor(); }
          }
          delete st.pending[s.signature];
        } catch (e) {
          const previous = st.pending[s.signature]; st.pending[s.signature] = { at: s.blockTime || tx?.blockTime || 0, attempts: (previous?.attempts || 0) + 1, error: safeMessage(e) };
          st.lastError ||= safeMessage(e); blocked.add(label);
        }
      }
    }
    if (p.rows.some(s => !st.entries[s.signature])) { await persist(); return todo.length > 0; }
    const last = p.rows[p.rows.length - 1];
    if (mode === 'head') {
      if (p.reachedAnchor) { c.newest = p.target || c.newest; c.newestAt = p.targetAt || c.newestAt; c.head = null; c.headCheckedAt = Math.floor(now() / 1000); checked.add(address); }
      else { p.before = last.signature; p.rows = null; }
    } else {
      if (last) { c.before = last.signature; c.oldestAt = st.entries[last.signature].at || 0; }
      if (c.oldestAt && c.oldestAt < st.since) { c.backfilled = true; c.endReason = 'since-boundary'; }
      c.back = null;
    }
    await persist(); return true;
  }
  while (progress && now() < deadline && steps < maxSteps) {
    progress = false;
    // Alternate priority so a busy head cannot starve backfill and vice versa.
    const sources = [...st.addresses], tasks = sources.flatMap(address => [[address, 'head'], [address, 'back']]);
    const offset = (st.schedulerOffset || 0) % Math.max(1, tasks.length);
    for (let i = 0; i < tasks.length; i++) {
      if (now() >= deadline || steps >= maxSteps) break;
      const index = (offset + i) % tasks.length, [address, mode] = tasks[index];
      st.schedulerOffset = (index + 1) % tasks.length;
      const moved = await step(address, mode); progress ||= moved; steps++;
    }
  }
  st.headUpdatedAt = st.addresses.length ? Math.min(...st.addresses.map(a => st.cursor[a]?.headCheckedAt || 0)) : 0;
  await persist(); return coverage(st, now() / 1000);
}
export function safeMessage(e) {
  return String(e?.message || e).replace(/https?:\/\/[^\s'"<>]+/g, '[RPC URL redacted]').replace(/api[-_]?key[=:]\s*[^\s&]+/gi, 'api-key=[redacted]').slice(0, 240);
}
