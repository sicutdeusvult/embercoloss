// Phoenix Perpetuals - LIVE adapter for the Conviction module, built on Ellipsis Labs' Rise SDK (vendored from
// github.com/Ellipsis-Labs/rise-public/ts, built from source). One ISOLATED sub-account per coin under the platform authority:
//   sub-account 0  = the platform's cross/parent account (USDC lands here on deposit)
//   sub-account N  = coin N's isolated position; collateral moves parent → N with each open / top-up
// Every step uses the SDK's own flows (deposit, market order with isolated margin, reduce-only close, withdraw); signing and
// sending go through Ember's existing keeper path (web3.js). Reads use the public HTTP view (/v1/view/trader/…).
// Wire-up order for the spike: `npm run perp:spike -- --amount 20` walks register → deposit → open → top-up → close → withdraw.
import { PublicKey, Transaction, TransactionInstruction, VersionedTransaction } from '@solana/web3.js';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, createTransferCheckedInstruction, createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const PHX = { margin: /^iso/i.test(String(process.env.EMBER_PERP_MARGIN || 'cross')) ? 'isolated' : 'cross', referralCode: String(process.env.EMBER_PERP_REFERRAL_CODE || '').trim(), api: String(process.env.EMBER_PERP_API || 'https://perp-api.phoenix.trade'), rpc: () => String(process.env.SOLANA_RPC_URL || ''), pdaIndex: Number(process.env.EMBER_PERP_PDA_INDEX || 0), slippageBps: Number(process.env.EMBER_PERP_SLIPPAGE_BPS || 100) };

/** The wallet that trades on Phoenix. EMBER_PERP_KEYPAIR (base58 secret) keeps perp risk away from the fee-claimer wallet;
 *  without it the platform keypair is used. USDC moves platform → perp wallet before a deposit and perp wallet → platform after a withdraw. */
let perpKp = null;
export function perpKeypair() { if (perpKp) return perpKp; const s = String(process.env.EMBER_PERP_KEYPAIR || '').trim(); if (s) { perpKp = s.startsWith('[') ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s))) : Keypair.fromSecretKey(bs58.decode(s)); return perpKp; } return null; }
async function authorityKp() { return perpKeypair() || (await import('./dbc.mjs')).platformKeypair(); }
async function moveUsdc(fromKp, toPubkey, usd, label) { const { send } = await import('./modes.mjs'); const mint = new PublicKey(USDC); const from = getAssociatedTokenAddressSync(mint, fromKp.publicKey); const to = getAssociatedTokenAddressSync(mint, toPubkey, true); const tx = new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(fromKp.publicKey, to, toPubkey, mint), createTransferCheckedInstruction(from, mint, to, fromKp.publicKey, BigInt(Math.round(usd * 1e6)), 6)); return send(tx, [fromKp]); }
let rise = null, client = null, http = null;
async function sdk() { if (!rise) rise = await import('@ellipsis-labs/rise'); return rise; }
let flowClient = null;
export async function phoenix() { // exported for solana/basis-order.mjs, which builds a USER's order with the same client and flows
  const R = await sdk(); if (!client) client = R.createPhoenixClient({ apiUrl: PHX.api, rpcUrl: PHX.rpc(), exchangeMetadata: { stream: false } }); if (!http) http = new R.PhoenixHttpClient({ baseUrl: PHX.api });
  const snap = await client.exchange.ready();
  if (!flowClient) { // the flows want: addresses + fetchAccount + exchange + markets.getMarket (PhoenixInstructionClient & PhoenixMarketDataClient)
    const phoenixProgramAddress = R.getPhoenixProgramAddress(); const logAuthorityAddress = await R.getPhoenixLogAuthorityAddress();
    const globalConfigurationAddress = await R.getPhoenixGlobalConfigurationAddress(); const emberStateAddress = await R.getEmberStateAddress();
    const usdcMintAddress = snap?.usdcMint ?? snap?.metadata?.usdcMint ?? snap?.canonicalMint ?? snap?.globalConfiguration?.canonicalTokenMintKey ?? USDC;
    for (const [k, v] of Object.entries({ phoenixProgramAddress, logAuthorityAddress, globalConfigurationAddress, usdcMintAddress, emberStateAddress })) if (!v) throw new Error(`Phoenix address missing: ${k} (snapshot keys: ${Object.keys(snap || {}).join(', ')})`);
    if (process.env.EMBER_PERP_DEBUG) console.log('phoenix addresses', { phoenixProgramAddress, logAuthorityAddress, globalConfigurationAddress, usdcMintAddress, emberStateAddress });
    flowClient = { addresses: { phoenixProgramAddress, logAuthorityAddress, globalConfigurationAddress, usdcMintAddress, emberStateAddress }, exchange: client.exchange, fetchAccount: a => client.rpc.accounts.fetchAccount(a), fetchAccounts: client.rpc.accounts.fetchAccounts ? (as) => client.rpc.accounts.fetchAccounts(as) : undefined, accountExists: async a => { try { await client.rpc.accounts.fetchAccount(a); return true; } catch { return false; } }, markets: { getMarket: async s => { const i = await marketInfo(s); return { slot: 0, market: { symbol: i.symbol, l2Orderbook: { mid: i.mid }, units: { tickSizeInQuoteLotsPerBaseLot: i.tickSize, baseLotsDecimals: i.baseLotsDecimals } } }; } } };
  }
  return { R, client, http, fc: flowClient };
}

/** Kit instruction → web3.js instruction so the keeper's send path (priority fee, retry, confirm) can be reused. */
export const toWeb3 = ix => new TransactionInstruction({ programId: new PublicKey(ix.programAddress), keys: ix.accounts.map(a => ({ pubkey: new PublicKey(a.address), isSigner: Boolean(a.role & 2), isWritable: Boolean(a.role & 1) })), data: Buffer.from(ix.data || []) });
const amt = t => Number(t?.value ?? t?.amount ?? t ?? 0) / 10 ** Number(t?.decimals ?? 6);
async function sendIxs(ixs, label) { const { send } = await import('./modes.mjs'); const owner = await authorityKp(); const tx = new Transaction(); for (const ix of ixs) tx.add(toWeb3(ix)); const sig = await send(tx, [owner]); return sig; }

/** Market metadata → lot conversions. */
async function marketInfo(symbol) {
  const R = await sdk(); if (!client) client = R.createPhoenixClient({ apiUrl: PHX.api, rpcUrl: PHX.rpc(), exchangeMetadata: { stream: false } }); if (!http) http = new R.PhoenixHttpClient({ baseUrl: PHX.api });
  const snap = await client.exchange.ready(); const sym = snap.markets.find(m => m.symbol.toUpperCase() === symbol.toUpperCase() || m.symbol.toUpperCase() === `${symbol.toUpperCase()}-PERP`); if (!sym) throw new Error(`Phoenix has no market ${symbol}`);
  const cfg = await http.marketsClient.getMarket(sym.symbol); const ob = await http.orderbookClient.getOrderbook(sym.symbol).catch(() => null);
  const best = (side) => { const lv = ob?.[side]?.[0]; return lv ? Number(lv.price ?? lv[0] ?? 0) : 0; }; const mid = Number(ob?.mid || 0) || ((best('bids') + best('asks')) / 2) || Number(cfg.statsSnapshot?.markPrice || cfg.markPrice || 0);
  return { symbol: sym.symbol, mid, tickSize: Number(cfg.tickSize), baseLotsDecimals: Number(cfg.baseLotsDecimals) };
}
/** Limit in ticks around mid with our slippage, so the flow never has to fetch a market view itself. */
const limitTicks = (info, side, R) => { const px = side === R.Side.Bid ? info.mid * (1 + PHX.slippageBps / 10_000) : info.mid * (1 - PHX.slippageBps / 10_000); return R.ticks(BigInt(Math.max(1, Math.floor((px * 1_000_000) / (info.tickSize * 10 ** info.baseLotsDecimals))))); };
const usdToBaseLots = (usd, info) => BigInt(Math.max(1, Math.floor((usd / info.mid) * 10 ** info.baseLotsDecimals)));

/** Phoenix gates every trader account: a fresh one is frozen with trade-only capabilities until it is ACTIVATED through a referral.
 *  This registers (if needed) + activates one isolated sub-account in a single user-funded transaction signed by our trading wallet. */
async function activateSubaccount(idx) {
  const { R, http } = await phoenix(); const kp = await authorityKp(); const authority = kp.publicKey.toBase58();
  let code = PHX.referralCode;
  if (!code) { const w = await http.inviteClient.checkWallet(authority).catch(() => null); code = String(w?.invite_code_used || ''); if (!code) throw new Error(`Phoenix needs a referral code to activate a new sub-account and this wallet has none on record (whitelisted: ${w?.whitelisted ?? 'unknown'}). Set EMBER_PERP_REFERRAL_CODE to your code from the Phoenix app (Referrals page).`); }
  const kit = await import('@solana/kit');
  const { solanaConnection } = await import('./dbc.mjs'); const { blockhash } = await solanaConnection().getLatestBlockhash('confirmed');
  const built = await http.inviteClient.buildActivateReferralTxRequest({ referralCode: code, traderAuthority: authority, traderPdaIndex: PHX.pdaIndex, traderSubaccountIndex: idx, rpcUrl: PHX.rpc(), recentBlockhash: blockhash, signTransaction: async tx => { const b64 = kit.getBase64EncodedWireTransaction(tx); const vt = VersionedTransaction.deserialize(Buffer.from(b64, 'base64')); vt.sign([kp]); return Buffer.from(vt.serialize()).toString('base64'); } });
  const res = await http.inviteClient.activateReferralTx(built.request);
  return { registered: built.includeRegisterTrader, res };
}
/** Trader view for one sub-account (positions, collateral, liquidation price). */
/** Whitelist status + the invite code Phoenix has on record for our trading wallet. */
export async function walletStatus() { const { http } = await phoenix(); const kp = await authorityKp(); return http.inviteClient.checkWallet(kp.publicKey.toBase58()).catch(e => ({ error: String(e?.message || e) })); }
export async function traderView(subaccountIndex) { const { R, http } = await phoenix(); const authority = (await authorityKp()).publicKey.toBase58(); const addr = await R.getPhoenixTraderSubaccountAddress({ authority, traderPdaIndex: PHX.pdaIndex, subaccountIndex }); const v = await http.tradersClient.getTrader(String(addr)).catch(() => null); return { address: String(addr), view: v }; }

/** Read-only, for `npm run perp:lots`: the market's lot precision and whatever position the venue itself shows for that market. Sends nothing. */
export async function venueMarketView(market, subaccountIndex = 0) { const info = await marketInfo(market); const { view, address } = await traderView(subaccountIndex); const pos = view?.positions?.find(p => p.symbol === info.symbol) || null; return { account: address, symbol: info.symbol, mid: info.mid, baseLotsDecimals: info.baseLotsDecimals, venuePosition: pos }; }

export const phoenixAdapter = {
  name: 'phoenix',
  /** The coin's isolated sub-account index is stable: derived once, stored on the coin. */
  async ensureAccount(coin) { if (!coin.subaccountIndex) return { account: '', subaccountIndex: 0 }; const { address } = await traderView(coin.subaccountIndex); coin.account = address; return { account: address, subaccountIndex: coin.subaccountIndex }; },
  /** USDC (already swapped by the module) → the platform's parent account; the open/top-up moves it into the coin's sub-account. */
  async deposit(coin, usd, { fromPlatform = true } = {}) { const { R, fc } = await phoenix(); const kp = await authorityKp(); const authority = kp.publicKey.toBase58(); const { platformKeypair } = await import('./dbc.mjs'); let moveSig = '';
    if (fromPlatform && perpKeypair() && !kp.publicKey.equals(platformKeypair().publicKey)) moveSig = await moveUsdc(platformKeypair(), kp.publicKey, usd, 'platform→perp'); // the module's USDC lives in the platform wallet
    const amount = BigInt(Math.round(usd * 1e6)); const flow = await R.buildDepositFlow({ authority, amount, traderPdaIndex: PHX.pdaIndex }, fc); const sig = await sendIxs(flow.instructions, 'deposit'); return { sig, moveSig }; },
  /** Execute the policy engine's decisions. Every action returns its signature so the ledger and the card can link it. */
  async execute(actions, coin) {
    const { R, client, fc } = await phoenix(); const kp = await authorityKp(); const authority = kp.publicKey.toBase58(); const { platformKeypair } = await import('./dbc.mjs'); const out = [];
    for (const a of actions) {
      if (a.type === 'reserve') { out.push({ ...a, sig: '' }); continue; }
      if (a.type === 'withdraw') { /* never throws once the venue has paid: a second attempt would take the money twice */
        const want = Math.max(0, Number(a.usd || 0)); let wsig = '', took = 0, moveError = '';
        if (want > 1) { const acct = await traderView(0); const free = Math.max(0, amt(acct.view?.effectiveCollateralForWithdrawals)); const take = Math.min(want, free);
          if (take > 1) { const wflow = await R.buildWithdrawFlow({ authority, amount: BigInt(Math.round(take * 1e6)), traderPdaIndex: PHX.pdaIndex }, fc); wsig = await sendIxs(wflow.instructions, 'withdraw'); took = take;
            if (perpKeypair() && !kp.publicKey.equals(platformKeypair().publicKey)) { try { await moveUsdc(kp, platformKeypair().publicKey, take, 'perp→platform'); } catch (e) { moveError = String(e?.message || e).slice(0, 120); } } } }
        out.push({ ...a, sig: wsig, withdrawn: took, moveError }); continue; }
      const info = await marketInfo(coin.market); const side = coin.side === 'long' ? R.Side.Bid : R.Side.Ask;
      if (a.type === 'open' || (a.type === 'topup' && a.notionalAdd > 0)) {
        const collateralUsd = a.type === 'open' ? a.collateral : a.collateral; const notionalUsd = a.type === 'open' ? a.collateral * a.lev : a.notionalAdd;
        // the market-order flow only USES an isolated sub-account; it does not create one. First open: find a free index,
        // register it (one transaction), then place the order with the explicit index and the collateral transfer.
        if (PHX.margin === 'cross') { // one activated main account for every coin; each coin's share lives in Ember's ledger
          coin.subaccountIndex = 0; const acct0 = await traderView(0).catch(() => null); if (acct0) coin.account = acct0.address;
          if (a.type === 'open' || a.notionalAdd > 0) { const flow = await R.buildPlaceMarketOrderFlow({ authority, symbol: info.symbol, side, numBaseLots: R.baseLots(usdToBaseLots(notionalUsd, info)), marginType: R.MarginType.Cross, subaccountIndex: 0, pdaIndex: PHX.pdaIndex, priceInTicksLimit: limitTicks(info, side, R) }, fc); const sig = await sendIxs(flow.instructions, a.type); out.push({ ...a, mark: info.mid || a.mark, sig, subaccountIndex: 0, account: coin.account, lots: usdToBaseLots(notionalUsd, info).toString() }); }
          else out.push({ ...a, sig: '', note: 'cross margin: collateral is shared, nothing to move' });
          continue; }
        let idx = coin.subaccountIndex && (await traderView(coin.subaccountIndex)).view ? coin.subaccountIndex : 0;
        if (!idx) { for (let i = 1; i <= Number(R.MAX_SUBACCOUNTS || 100); i++) { const t = await traderView(i); if (!t.view) { idx = i; break; } } if (!idx) throw new Error('no free Phoenix sub-account under this authority');
          const act = await activateSubaccount(idx); out.push({ type: 'register', subaccountIndex: idx, sig: act.res?.signature || act.res?.tx_signature || JSON.stringify(act.res).slice(0, 88), activated: true }); await new Promise(r => setTimeout(r, 2500)); }
        coin.subaccountIndex = idx; const acct = await traderView(idx).catch(() => null); if (acct) coin.account = acct.address;
        const flow = await R.buildPlaceMarketOrderFlow({ authority, symbol: info.symbol, side, numBaseLots: R.baseLots(usdToBaseLots(notionalUsd, info)), marginType: R.MarginType.Isolated, transferAmount: BigInt(Math.round(collateralUsd * 1e6)), subaccountIndex: idx, pdaIndex: PHX.pdaIndex, priceInTicksLimit: limitTicks(info, side, R) }, fc);
        const sig = await sendIxs(flow.instructions, a.type); out.push({ ...a, mark: info.mid || a.mark, sig, subaccountIndex: idx, account: coin.account }); continue;
      }
      if (PHX.margin !== 'cross' && !coin.subaccountIndex && (a.type === 'topup' || a.type === 'harvest' || a.type === 'close')) throw new Error('no position sub-account yet, open first'); // cross mode: index 0 is the account
      if (a.type === 'topup' && PHX.margin === 'cross') { out.push({ ...a, sig: '', note: 'cross margin: shared collateral already backs the position' }); continue; }
      if (a.type === 'topup') { // underwater: collateral only, no new size
        const ix = await client.ixs.buildTransferCollateral({ authority, srcSubaccountIndex: 0, dstSubaccountIndex: coin.subaccountIndex, traderPdaIndex: PHX.pdaIndex, amount: BigInt(Math.round(a.collateral * 1e6)) }); const sig = await sendIxs([ix], 'topup-collateral'); out.push({ ...a, sig }); continue;
      }
      if ((a.type === 'harvest' || a.type === 'close') && PHX.margin === 'cross') {
        const tracked = BigInt(String(coin.position?.lots || coin.lots || '0')); if (tracked <= 0n) { out.push({ ...a, sig: '', realized: 0 }); continue; }
        const lots = a.type === 'close' ? tracked : BigInt(Math.max(1, Math.floor(Number(tracked) * a.closePct)));
        const flow = await R.buildPlaceMarketOrderFlow({ authority, symbol: info.symbol, side: side === R.Side.Bid ? R.Side.Ask : R.Side.Bid, numBaseLots: R.baseLots(lots), marginType: R.MarginType.Cross, subaccountIndex: 0, pdaIndex: PHX.pdaIndex, isReduceOnly: true, priceInTicksLimit: limitTicks(info, side === R.Side.Bid ? R.Side.Ask : R.Side.Bid, R) }, fc);
        const sig = await sendIxs(flow.instructions, a.type); coin.lots = (tracked - lots).toString();
        const want = Math.max(0, Number(a.type === 'harvest' ? a.realized : (a.realized ?? 0))); let wsig = '', took = 0; if (want > 1) { try { const after = await traderView(0); const free = Math.max(0, amt(after.view?.effectiveCollateralForWithdrawals)); const take = Math.min(want, free); if (take > 1) { const wflow = await R.buildWithdrawFlow({ authority, amount: BigInt(Math.round(take * 1e6)), traderPdaIndex: PHX.pdaIndex }, fc); wsig = await sendIxs(wflow.instructions, 'withdraw'); took = take; if (perpKeypair() && !kp.publicKey.equals(platformKeypair().publicKey)) { try { await moveUsdc(kp, platformKeypair().publicKey, take, 'perp→platform'); } catch {} } } } catch {} }
        out.push({ ...a, mark: info.mid || a.mark, sig, withdrawSig: wsig, realized: want, withdrawn: took }); continue; } /* `realized` is what was asked for (the harvest split uses it); `withdrawn` is what verifiably left the venue (an unwind routes only that) */
      if (a.type === 'harvest' || a.type === 'close') { // reduce-only market order on the opposite side, then move realized collateral back to the parent and withdraw it
        const { view } = await traderView(coin.subaccountIndex); const pos = view?.positions?.find(p => p.symbol === info.symbol); const sizeLots = pos ? BigInt(Math.abs(Number(pos.positionSize?.value ?? pos.positionSize ?? 0))) : 0n; if (sizeLots === 0n) { out.push({ ...a, sig: '', realized: 0 }); continue; }
        const lots = a.type === 'close' ? sizeLots : BigInt(Math.max(1, Math.floor(Number(sizeLots) * a.closePct)));
        const flow = await R.buildPlaceMarketOrderFlow({ authority, symbol: info.symbol, side: side === R.Side.Bid ? R.Side.Ask : R.Side.Bid, numBaseLots: R.baseLots(lots), marginType: R.MarginType.Isolated, subaccountIndex: coin.subaccountIndex, pdaIndex: PHX.pdaIndex, isReduceOnly: true, priceInTicksLimit: limitTicks(info, side === R.Side.Bid ? R.Side.Ask : R.Side.Bid, R) }, fc);
        const sig = await sendIxs(flow.instructions, a.type);
        // realized: move the freed collateral above what the remaining position needs back to the parent, then withdraw to the wallet
        const after = await traderView(coin.subaccountIndex); const free = Math.max(0, amt(after.view?.effectiveCollateralForWithdrawals)); let wsig = '';
        if (free > 1) { const back = await client.ixs.buildTransferCollateralChildToParent({ authority, srcSubaccountIndex: coin.subaccountIndex, dstSubaccountIndex: 0, traderPdaIndex: PHX.pdaIndex, amount: BigInt(Math.round(free * 1e6)) }); const wflow = await R.buildWithdrawFlow({ authority, amount: BigInt(Math.round(free * 1e6)), traderPdaIndex: PHX.pdaIndex }, fc); wsig = await sendIxs([back, ...wflow.instructions], 'withdraw'); if (perpKeypair() && !kp.publicKey.equals(platformKeypair().publicKey)) { try { await moveUsdc(kp, platformKeypair().publicKey, free, 'perp→platform'); } catch {} } } // realized USDC goes back to the platform wallet for the 50/30/20 routing
        out.push({ ...a, mark: info.mid || a.mark, sig, withdrawSig: wsig, realized: a.type === 'harvest' ? Math.min(a.realized, free) : free, withdrawn: wsig ? free : 0 }); continue;
      }
      out.push({ ...a, sig: '' });
    }
    return out;
  },
  /** The venue's OWN numbers for this coin's position: its liquidation price, entry and unrealized PnL. Ember's local estimate of the
   *  liquidation price is a formula from the INITIAL leverage; once a position is underwater the effective leverage has risen and, in
   *  cross margin, the other positions share the collateral, so the real liquidation price sits closer than the estimate (seen live:
   *  Ember said 91.04, Phoenix said 94.20). This reads the truth so the card never understates the risk. null when unavailable. */
  async livePosition(coin) {
    try { const info = await marketInfo(coin.market); const { view } = await traderView(PHX.margin === 'cross' ? 0 : coin.subaccountIndex); const pos = view?.positions?.find(p => p.symbol === info.symbol); if (!pos) return null;
      const liq = amt(pos.liquidationPrice); const entry = amt(pos.entryPrice); const pnl = amt(pos.unrealizedPnl); const value = amt(pos.positionValue);
      return { liq: liq > 0 ? liq : 0, entry: entry > 0 ? entry : 0, pnl: Number.isFinite(pnl) ? pnl : 0, value: value > 0 ? value : 0 }; } catch { return null; }
  },
  /** Liquidated = the venue shows no position where we expect one and collateral is (near) zero. */
  async checkLiquidated(coin, mark) { if (!coin.position) return false; if (PHX.margin === 'cross') { const { view } = await traderView(0); const info = await marketInfo(coin.market).catch(() => null); const pos = view?.positions?.find(p => info && p.symbol === info.symbol); return Boolean(view) && !pos && BigInt(String(coin.lots || '0')) > 0n; } const { view } = await traderView(coin.subaccountIndex); if (!view) return false; const info = await marketInfo(coin.market).catch(() => null); const pos = view.positions?.find(p => info && p.symbol === info.symbol); return !pos && amt(view.collateralBalance) < 1; },
  explorer(coin) { return coin.account ? `https://phoenix.trade/portfolio?trader=${coin.account}` : ''; },
};
