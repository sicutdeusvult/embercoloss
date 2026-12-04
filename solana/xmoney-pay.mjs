// 💵→⛓️ X Money, paid (ui.205): the keeper settles the X Money payout queue ON-CHAIN. For every payout that is due, PayBox
// (solana/paybox.mjs) resolves the handle to the wallet its owner connected ("Let people pay me" on), the USDC goes straight there
// from the platform wallet with payQuote (ATA created if needed, confirmed like every other payout), the tx signature becomes the
// receipt, and the reserve the keeper was holding for that handle is released (XM.offramped; the USDC left the wallet, on record).
// Nothing speculative ever moves: a handle not on PayBox keeps its money booked (retried hourly, quietly); a handle whose PayBox
// wallet CHANGED since we pinned it is HELD for the operator (handles change hands; the money must not follow a stranger); a
// resolved wallet payQuote refuses (blacklisted, a program address) is held too. Everything else retries with a note on the item.
//   XMONEY_PER_TICK       payouts attempted per keeper tick (default 8)
//   PAYBOX_RETRY_MINUTES  how long a failed/unresolved payout waits before the next try (default 60)
import { USDC_MINT } from './dbc.mjs';

const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** Which carried-reason means "a person must look at this" rather than "try again later"? Pure. */
export const holdReasonFor = why => (/blacklisted|program-address|not-a-wallet/.test(String(why || '')) ? `the resolved wallet was refused (${why})` : '');

/** Settle every due X Money payout on-chain through PayBox. Deps are injectable for tests: resolve(handle), pay(l, recipients, signer, opts),
 *  record(row), platform, now(). Returns { paid, paidUsd, waiting, held, failed } (or { skipped } when the rail is off). */
export async function settleDueOnchain({ log = () => {}, dry = false, deps = {} } = {}) {
  const XM = deps.XM || await import('./xmoney.mjs');
  if (!XM.XMONEY.enabled) return { skipped: 'off' };
  const configured = deps.configured ?? (await import('./paybox.mjs')).payboxConfigured();
  if (!configured) return { skipped: 'paybox-not-configured' }; /* no key: the module books and waits, the manual desk still works */
  const nowS = deps.now ? deps.now() : Math.floor(Date.now() / 1000);
  XM.enqueueDue({ t: nowS });
  const retryS = Math.max(60, (Number(process.env.PAYBOX_RETRY_MINUTES) || 60) * 60);
  const perTick = Math.max(1, Number(process.env.XMONEY_PER_TICK || 8));
  const due = XM.queue({ status: 'due' }).filter(q => !(num(q.lastTryAt) > 0) || nowS - num(q.lastTryAt) >= retryS).slice(0, perTick);
  const out = { paid: 0, paidUsd: 0, waiting: 0, held: 0, failed: 0 };
  if (!due.length) return out;
  const resolve = deps.resolve || (await import('./paybox.mjs')).resolveHandle;
  const pay = deps.pay || (await import('./modes.mjs')).payQuote;
  const platform = deps.platform || (await import('./dbc.mjs')).platformKeypair();
  const record = deps.record || (await import('./ledger.mjs')).recordPayout;
  const emit = deps.emit || (await import('./events.mjs')).emit;
  for (const q of due) {
    try {
      const r = await resolve(q.handle);
      if (!r?.found || !r.solana) { XM.noteTry(q.id, { at: nowS, error: 'not on PayBox yet: the handle opens the PayBox app, connects X and turns on "Let people pay me"; the money waits, booked' }); out.waiting++; log(`  💵 @${q.handle}: $${q.usd.toFixed(2)} waits; not on PayBox yet (paying me is opt-in, off by default)`); continue; }
      const pin = XM.setWallet(q.handle, { address: r.solana, evm: r.evm || '', at: nowS });
      if (pin.changed) { XM.holdPayout(q.id, { at: nowS, by: 'keeper:paybox', reason: `PayBox wallet changed (${pin.previous.slice(0, 8)}… → ${String(r.solana).slice(0, 8)}…): handles change hands, an operator confirms before anything is sent` }); out.held++; log(`  💵 @${q.handle}: $${q.usd.toFixed(2)} HELD; the PayBox wallet changed since it was pinned; confirm it on /admin/xmoney`); continue; }
      if (dry) { out.paid++; out.paidUsd += q.usd; log(`  💵 would send $${q.usd.toFixed(2)} USDC to @${q.handle} (${String(r.solana).slice(0, 8)}…)`); continue; }
      XM.markSending(q.id, { by: 'keeper:paybox', at: nowS });
      const raw = BigInt(Math.round(q.usd * 1e6));
      const { paid, carried } = await pay({ pool: `xmoney:${q.handle}`, symbol: `@${q.handle}`, quoteMint: USDC_MINT, quoteTicker: 'USDC', quoteDecimals: 6 }, [{ owner: r.solana, raw }], platform, { forceAta: true });
      const sent = paid?.[0];
      if (!sent?.signature) {
        const why = carried?.[0]?.reason || 'send failed'; const holdWhy = holdReasonFor(why);
        if (holdWhy) { XM.holdPayout(q.id, { at: nowS, by: 'keeper:paybox', reason: holdWhy }); out.held++; log(`  💵 @${q.handle}: $${q.usd.toFixed(2)} HELD; ${holdWhy}`); }
        else { XM.noteTry(q.id, { at: nowS, error: why }); out.failed++; log(`  💵 @${q.handle}: send did not land (${String(why).slice(0, 80)}), retried in ${Math.round(retryS / 60)} min`); }
        continue;
      }
      XM.markPaidOnchain(q.id, { sig: sent.signature, address: r.solana, at: nowS });
      try { XM.offramped(raw, { sig: sent.signature, by: 'keeper:paybox', note: `paid on-chain to @${q.handle} (${String(r.solana).slice(0, 8)}…)` }); } catch {} /* the reserve releases: the USDC left the wallet for the handle */
      const coin = Object.values(XM.handleOf(q.handle)?.coins || {}).sort((a, b) => num(b.netUsd) - num(a.netUsd))[0] || {};
      try { record({ kind: 'xmoney-send', mode: 'xmoney', pool: coin.pool || `xmoney:${q.handle}`, mint: coin.mint || '', symbol: coin.symbol || q.coins?.[0] || '', quoteMint: USDC_MINT, quoteTicker: 'USDC', quoteDecimals: 6, amount: q.usd, recipients: 1, claimed: 0, signature: sent.signature, at: nowS, handle: q.handle, note: `PayBox: $${q.usd.toFixed(2)} USDC sent on-chain to @${q.handle} (${String(r.solana).slice(0, 8)}…) at the $${q.milestone} milestone` }); } catch {}
      try { emit({ kind: 'xmoney', pool: coin.pool || '', mint: coin.mint || '', symbol: coin.symbol || q.coins?.[0] || '', usd: q.usd, extra: { action: 'sent', handle: q.handle, receipt: sent.signature, rail: 'paybox' } }); } catch {}
      out.paid++; out.paidUsd += q.usd; log(`  💵 @${q.handle}: $${q.usd.toFixed(2)} USDC sent on-chain · ${String(sent.signature).slice(0, 12)}…`);
    } catch (e) { try { XM.noteTry(q.id, { at: nowS, error: String(e?.message || e).slice(0, 180) }); } catch {} out.failed++; log(`  💵 @${q.handle}: ${String(e?.message || e).slice(0, 110)}`); }
  }
  return out;
}
