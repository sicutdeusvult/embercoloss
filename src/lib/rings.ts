// 🧧🌑 The holder's side of Solana Privacy Rings, in the browser (Red Packet and Blackout pay into a private balance).
//
// A holder's private balance is theirs alone. The keys that read and spend it are derived in this tab from ONE message the wallet signs
// (the SDK's own key-derivation message) and never leave the tab: nothing here is stored, closing the tab forgets the keys, signing the
// message again brings them back. The server only relays. Solana RPC goes through /api/solana/rpc; the Ring's indexer and prover go
// through /api/solana/rings/gw, and the proof request is encrypted by the SDK to the attested enclave before it leaves the tab.
// That gateway spends the site's Helius credits, so it serves a wallet only after a second signed message ("Ember · private balance
// session", never a transaction) has shown the wallet is the visitor's. The token lasts half an hour and lives in this tab's memory.
//
// Three things a holder does here:
//   join      one ordinary (legacy) transaction that writes the wallet's Ring record. Any wallet can sign it. The record is permanent.
//   read      sync the private balance: the envelopes that arrived, decrypted locally.
//   withdraw  private balance → the same public wallet. The Ring's transactions are VERSION 1 transactions, so the wallet has to be able
//             to sign those (walletSignsV1). A withdrawal is public: the amount and the wallet are on chain.
//
// The SDK is large (a 4.4 MB chunk, about 1.2 MB gzipped), so every import below is dynamic: it is fetched the first time someone opens their private
// balance. Self-contained on purpose (no local imports, erasable TypeScript only): tests/rings-browser.test.mjs drives this exact file in Node.

export const RING_RECORD_SIZE = 100
/** Notes one withdrawal can spend (the SDK's MAX_SPEND_INPUTS). A balance spread over more envelopes is withdrawn in several goes. */
export const MAX_NOTES_PER_WITHDRAWAL = 40

export interface RingEndpoints { rpcUrl: string; gatewayUrl: string; network?: 'mainnet' | 'devnet'; /** false only for a local stack with no enclave */ tee?: boolean; fetch?: typeof fetch }
/** The part of a wallet-adapter wallet this file needs (a WalletContextState fits). */
export interface RingWalletLike {
  publicKey: { toBase58(): string; toBytes(): Uint8Array } | null
  signMessage?: ((message: Uint8Array) => Promise<Uint8Array>) | undefined
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  signTransaction?: ((tx: any) => Promise<any>) | undefined
  wallet?: { adapter: unknown } | null
}
type Code = 'RING_NO_WALLET' | 'RING_NO_SIGN_MESSAGE' | 'RING_BAD_SIGNATURE' | 'RING_UNSTABLE_SIGNATURE' | 'RING_NO_SIGN_TX' | 'RING_NO_V1' | 'RING_KEYS_MISMATCH' | 'RING_NOT_REGISTERED' | 'RING_ALREADY_REGISTERED' | 'RING_AMOUNT' | 'RING_EMPTY' | 'RING_EXPIRED' | 'RING_FAILED' | 'RING_RPC' | 'RING_WALLET_CHANGED' | 'RING_GATEWAY_LIMIT' | 'RING_UPSTREAM' | 'RING_SIGN' | 'RING_SESSION'
export class RingError extends Error {
  code: Code; details: Record<string, unknown>
  constructor(code: Code, message: string, details: Record<string, unknown> = {}) { super(message); this.name = 'RingError'; this.code = code; this.details = details }
}

// ------------------------------------------------------------------------------------------------------------------- pure helpers
interface StandardAccount { address: string }
interface StandardSignTransaction { supportedTransactionVersions?: ReadonlyArray<unknown>; signTransaction: (...inputs: Array<{ account: StandardAccount; transaction: Uint8Array; chain?: string }>) => Promise<Array<{ signedTransaction: Uint8Array }>> }
interface StandardWallet { accounts: ReadonlyArray<StandardAccount>; features: Record<string, unknown> }
/** The Wallet Standard wallet behind a wallet-adapter wallet, or null (a legacy adapter, or the embedded X wallet). */
export function standardWalletOf(w: RingWalletLike): StandardWallet | null {
  const a = w.wallet?.adapter as { standard?: boolean; wallet?: StandardWallet } | undefined
  return a && a.standard === true && a.wallet && typeof a.wallet === 'object' && a.wallet.features ? a.wallet : null
}
/** Can this wallet sign a version 1 transaction? Only a Wallet Standard wallet that lists version 1 says yes; everything else is a no. */
export function walletSignsV1(w: RingWalletLike): boolean {
  const f = standardWalletOf(w)?.features['solana:signTransaction'] as StandardSignTransaction | undefined
  return Boolean(f && typeof f.signTransaction === 'function' && Array.isArray(f.supportedTransactionVersions) && f.supportedTransactionVersions.some(v => v === 1 || v === '1'))
}
export interface RingRecord { owner: Uint8Array; bump: number; nullifierPublicKey: Uint8Array; viewingPublicKey: Uint8Array; mergeEncryption: number }
/** A user-registry record as the program stores it: version, owner, bump, nullifier key, viewing key, merge scheme. Null for anything else. */
export function decodeRingRecord(data: Uint8Array | null | undefined): RingRecord | null {
  if (!data || data.length !== RING_RECORD_SIZE || data[0] !== 1) return null
  return { owner: data.slice(1, 33), bump: data[33] ?? 0, nullifierPublicKey: data.slice(34, 66), viewingPublicKey: data.slice(66, 99), mergeEncryption: data[99] ?? 0 }
}
export const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])
/** What one withdrawal can take: the `max` largest notes. `left` notes stay for the next one. */
export function largestNotes(amounts: ReadonlyArray<bigint>, max = MAX_NOTES_PER_WITHDRAWAL): { lamports: bigint; notes: number; left: number } {
  const sorted = [...amounts].filter(a => a > 0n).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)); const take = sorted.slice(0, Math.max(0, max))
  return { lamports: take.reduce((s, a) => s + a, 0n), notes: take.length, left: sorted.length - take.length }
}
const b64 = (bytes: Uint8Array) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s) }
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
/** The code at the bottom of an SDK error's cause chain, e.g. WALLET_INSUFFICIENT_BALANCE under WALLET_BUILD_WITHDRAWAL. */
export function ringErrorCode(e: unknown): string {
  let cur = e as { code?: unknown; cause?: unknown } | undefined; let code = ''
  for (let i = 0; cur && i < 8; i++) { if (typeof cur.code === 'string') code = cur.code; cur = cur.cause as typeof cur }
  return code
}

// ------------------------------------------------------------------------------------------------------------------- the SDK, lazily
/* eslint-disable @typescript-eslint/no-explicit-any */
interface Sdk { spr: any; keypair: any; ix: any; addresses: any; client: any; kit: any }
let sdk: Promise<Sdk> | null = null
export function loadRingsSdk(): Promise<Sdk> {
  sdk ??= (async () => {
    const [spr, keypair, ix, addresses, client, kit] = await Promise.all([import('@heliuslabs/spr'), import('@heliuslabs/spr/keypair'), import('@heliuslabs/spr/instructions'), import('@heliuslabs/spr/addresses'), import('@heliuslabs/spr/client'), import('@solana/kit')])
    await (spr as any).initializePoseidon()
    return { spr, keypair, ix, addresses, client, kit }
  })().catch(e => { sdk = null; throw e })
  return sdk
}
/** The SDK checks the prover's enclave against a signed policy file it downloads from Helius' CDN. A page may not be allowed to fetch that across
 *  origins, so the request is pointed at the site's own gateway, which serves a copy. The SDK still verifies the file's signatures itself. */
const POLICY_FILE = /^https:\/\/[a-z0-9.-]+\/tee-policy\/(mainnet|devnet)\.json(?:\?.*)?$/
/** The site's gateway serves a wallet that proved itself (solana/sealed-http.mjs). One per wallet, in memory only. */
interface GatewayAuth { token: string; expiresAt: number; pending: Promise<void> | null; sign: ((message: Uint8Array) => Promise<Uint8Array>) | undefined
  /** What the gateway last answered. The SDK reports a failed request as a bare code, so this is where the honest reason is kept. */ last: { status: number; error: Error | null } }
const auths = new Map<string, GatewayAuth>()
const authOf = (owner: string): GatewayAuth => { let a = auths.get(owner); if (!a) { a = { token: '', expiresAt: 0, pending: null, sign: undefined, last: { status: 200, error: null } }; auths.set(owner, a) } return a }
/** The exact text the wallet signs to open a gateway session. Nothing in it can be mistaken for a transaction or for the Ring's key-derivation message. */
export const gatewayMessage = (wallet: string, issued: number) => `Ember · private balance session\nwallet: ${wallet}\nissued: ${issued}`
/** A valid gateway token for this wallet, asking the wallet to sign the session message when there is none (one prompt, however many requests wait for it). */
export async function ringGatewayToken(owner: string, ep: RingEndpoints): Promise<string> {
  const a = authOf(owner); if (a.token && a.expiresAt - Math.floor(Date.now() / 1000) > 60) return a.token
  a.pending ??= (async () => {
    if (!a.sign) throw new RingError('RING_SESSION', 'Open your private balance again: the session with this site has ended.')
    const message = gatewayMessage(owner, Math.floor(Date.now() / 1000)); const signature = new Uint8Array(await a.sign(new TextEncoder().encode(message)))
    let res: Response; try { res = await (ep.fetch || fetch)(`${ep.gatewayUrl}/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet: owner, message, signature: b64(signature) }) }) } catch { throw new RingError('RING_UPSTREAM', 'Solana Privacy Rings did not answer. Your envelopes are safe where they are; try again in a minute.') }
    const body = await res.json().catch(() => ({})) as { token?: string; expiresAt?: number; error?: string; code?: string }
    if (!res.ok || !body.token) throw new RingError(body.code === 'RING_NOT_REGISTERED' ? 'RING_NOT_REGISTERED' : res.status === 429 ? 'RING_GATEWAY_LIMIT' : 'RING_SESSION', body.code === 'RING_NOT_REGISTERED' ? 'This wallet has not joined the Ring yet.' : res.status === 429 ? 'The private-balance service is busy or at its limit for today. Try again later; your envelopes are safe where they are.' : 'This site did not accept the wallet\'s signature for a private-balance session. Try again.', { status: res.status, reason: String(body.error || '').slice(0, 160) })
    a.token = body.token; a.expiresAt = Number(body.expiresAt || 0)
  })().finally(() => { a.pending = null })
  await a.pending; return a.token
}
/** The fetch the SDK is given. Two things: the enclave policy file comes from the site's own gateway (see above), and every other request to the
 *  gateway carries the wallet's session token. Requests that go anywhere else (Solana RPC) are passed through untouched. */
export function ringFetch(ep: RingEndpoints, owner = ''): typeof fetch {
  const base = ep.fetch || fetch
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url; const m = POLICY_FILE.exec(url)
    if (m && !url.startsWith(ep.gatewayUrl)) return base(`${ep.gatewayUrl}/tee-policy/${m[1]}.json`, init)
    const rest = url.startsWith(ep.gatewayUrl) ? url.slice(ep.gatewayUrl.length) : null
    if (!owner || rest === null || !/^($|[/?])/.test(rest) || rest.startsWith('/tee-policy/') || rest.startsWith('/session')) return base(input as RequestInfo, init)
    const a = authOf(owner); const headers = new Headers(typeof input === 'object' && !(input instanceof URL) ? input.headers : undefined); new Headers(init?.headers).forEach((v, k) => headers.set(k, v))
    const go = async (): Promise<Response> => {
      try { headers.set('x-ring-session', await ringGatewayToken(owner, ep)) } catch (e) { a.last = { status: 0, error: e as Error }; throw e }
      let res: Response; try { res = await base(input as RequestInfo, { ...init, headers }) } catch (e) { a.last = { status: 0, error: null }; throw e }
      a.last = { status: res.status, error: null }
      if (res.status === 429) { const body = await res.clone().json().catch(() => ({})) as { error?: string }; if (body.error) a.last.error = new RingError('RING_GATEWAY_LIMIT', String(body.error).slice(0, 200)) }
      return res
    }
    const res = await go(); if (res.status !== 401 || typeof input === 'object' && !(input instanceof URL)) return res
    a.token = ''; a.expiresAt = 0; return go() /* the token ended between the check and the request: one new session, one retry */
  }) as typeof fetch
}
async function rpc<T>(ep: RingEndpoints, method: string, params: unknown[]): Promise<T> {
  const f = ep.fetch || fetch; let res: Response
  try { res = await f(ep.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }) } catch (e) { throw new RingError('RING_RPC', `Solana RPC unreachable: ${String((e as Error)?.message || e).slice(0, 80)}`) }
  const body = await res.json().catch(() => ({})) as { result?: T; error?: { message?: string; data?: { logs?: string[] } } | string }
  if (!res.ok || body.error) { const err = body.error; const msg = typeof err === 'string' ? err : err?.message || `HTTP ${res.status}`; throw new RingError('RING_RPC', String(msg).slice(0, 240), { method, logs: typeof err === 'object' ? err?.data?.logs?.slice(-6) : undefined }) }
  return body.result as T
}
/** Wait for a signature: confirmed, failed on chain, or dead with its blockhash. */
async function confirm(ep: RingEndpoints, signature: string, lastValidBlockHeight: number, { everyMs = 1500, maxMs = 120_000 } = {}): Promise<number> {
  const started = Date.now()
  for (;;) {
    const st = (await rpc<{ value: Array<{ slot: number; err: unknown; confirmationStatus?: string } | null> }>(ep, 'getSignatureStatuses', [[signature], { searchTransactionHistory: false }])).value[0]
    if (st?.err) throw new RingError('RING_FAILED', 'The transaction failed on chain. Nothing was moved.', { signature, err: st.err })
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return st.slot
    const height = await rpc<number>(ep, 'getBlockHeight', [{ commitment: 'confirmed' }])
    if (height > lastValidBlockHeight) { const again = (await rpc<{ value: Array<{ slot: number; err: unknown; confirmationStatus?: string } | null> }>(ep, 'getSignatureStatuses', [[signature], { searchTransactionHistory: true }])).value[0]; if (again && !again.err) return again.slot; throw new RingError('RING_EXPIRED', 'The transaction was not included in time. Nothing was moved; try again.', { signature }) }
    if (Date.now() - started > maxMs) throw new RingError('RING_EXPIRED', 'Still waiting for the network. Check the signature before trying again.', { signature })
    await new Promise(r => setTimeout(r, everyMs))
  }
}

// ------------------------------------------------------------------------------------------------------------------- a session
export interface RingSession {
  owner: string; endpoints: RingEndpoints
  /** the SDK's key object: nullifier and viewing secrets, in memory only */ keys: any
  client: any; wallet: any; address: any
  /** private SOL as of the last sync */ lamports: bigint; notes: number; noteAmounts: bigint[]; syncedAt: number
}
const sessions = new Map<string, RingSession>()
export const ringSessionOf = (owner: string) => sessions.get(owner) || null
/** Forget a wallet's keys (disconnect, or the "lock" button). */
export function ringLock(owner?: string) { for (const [k, s] of sessions) if (!owner || k === owner) { try { s.keys?.destroy?.() } catch { /* already gone */ } sessions.delete(k) } for (const k of [...auths.keys()]) if (!owner || k === owner) auths.delete(k) }

async function deriveKeys(w: RingWalletLike, client: any): Promise<{ keys: any; address: any }> {
  const { spr, keypair, kit } = await loadRingsSdk()
  if (!w.publicKey) throw new RingError('RING_NO_WALLET', 'Connect a wallet first.')
  if (!w.signMessage) throw new RingError('RING_NO_SIGN_MESSAGE', 'This wallet cannot sign messages, so it cannot derive a Ring key.')
  const pub = w.publicKey.toBytes(); const message: Uint8Array = keypair.ed25519DerivationMessage(pub)
  const signature = new Uint8Array(await w.signMessage(message))
  const nacl = (await import('tweetnacl')).default
  if (signature.length !== 64 || !nacl.sign.detached.verify(message, signature, pub)) throw new RingError('RING_BAD_SIGNATURE', 'The wallet did not sign the Ring key message as it was given (some hardware and multi-party wallets wrap it). This wallet cannot hold a Ring key here.')
  const keys = spr.LocalKeys.fromDerivationSeed({ solanaPublicKey: kit.address(w.publicKey.toBase58()), derivationSeed: signature }, client.proofService)
  signature.fill(0)
  return { keys, address: keys.address() }
}
/** Ask the wallet for its Ring key (one message signature) and open a session. Nothing is sent anywhere by this call. */
export async function ringUnlock(w: RingWalletLike, endpoints: RingEndpoints): Promise<RingSession> {
  if (!w.publicKey) throw new RingError('RING_NO_WALLET', 'Connect a wallet first.')
  const owner = w.publicKey.toBase58(); const have = sessions.get(owner); if (have) return have
  const { spr, client: cl } = await loadRingsSdk()
  const client = await spr.createSprClient({ solanaRpcUrl: endpoints.rpcUrl, indexerUrl: endpoints.gatewayUrl, proverUrl: endpoints.gatewayUrl, ...(endpoints.tee === false ? {} : { proverTee: cl.SignedTeePolicy.forNetwork(endpoints.network || 'mainnet') }), fetch: ringFetch(endpoints, owner) })
  const { keys, address } = await deriveKeys(w, client); authOf(owner).sign = w.signMessage
  const session: RingSession = { owner, endpoints, keys, client, address, wallet: new spr.Wallet({ identity: address }), lamports: 0n, notes: 0, noteAmounts: [], syncedAt: 0 }
  sessions.set(owner, session); return session
}
export interface RingRecordState { registered: boolean; /** the record holds the keys this wallet derives here */ mine: boolean; mergeEncryption: number; record: string }
/** The wallet's record in the Ring's registry, and whether it carries the keys derived here (a record made by another app may not). */
export async function ringRecord(s: RingSession): Promise<RingRecordState> {
  const { addresses, kit } = await loadRingsSdk()
  const pda = await addresses.getUserRecordAddress(kit.address(s.owner)); const record = String(typeof pda === 'string' ? pda : pda.address ?? pda[0])
  const info = await rpc<{ value: { data: [string, string] } | null }>(s.endpoints, 'getAccountInfo', [record, { encoding: 'base64', commitment: 'confirmed' }])
  const rec = decodeRingRecord(info.value ? unb64(info.value.data[0]) : null)
  if (!rec) return { registered: false, mine: false, mergeEncryption: 0, record }
  const mine = sameBytes(rec.nullifierPublicKey, new Uint8Array(s.address.nullifierPublicKey)) && sameBytes(rec.viewingPublicKey, new Uint8Array(s.address.viewingPublicKey.toBytes()))
  return { registered: true, mine, mergeEncryption: rec.mergeEncryption, record }
}
/** What joining costs: the rent of the 100-byte record (it is permanent, the rent does not come back) plus the network fee. */
export async function ringJoinCost(endpoints: RingEndpoints): Promise<{ rentLamports: number; feeLamports: number }> {
  return { rentLamports: Number(await rpc<number>(endpoints, 'getMinimumBalanceForRentExemption', [RING_RECORD_SIZE])), feeLamports: 5000 }
}
/**
 * Join the Ring: write this wallet's record (its two public Ring keys) and switch note merging on, in one legacy transaction the wallet signs.
 * Before anything is sent the wallet signs the key message a second time: a wallet whose signatures are not repeatable would register keys it
 * can never derive again, and the record cannot be replaced. Resolves with the signature once confirmed.
 */
export type RingStep = 'check' | 'key' | 'prove' | 'sign' | 'send' | 'confirm'
export async function ringJoin(s: RingSession, w: RingWalletLike, onStep: (step: RingStep) => void = () => {}): Promise<{ signature: string; slot: number }> {
  const { ix, kit } = await loadRingsSdk()
  if (!w.publicKey || w.publicKey.toBase58() !== s.owner) throw new RingError('RING_WALLET_CHANGED', 'The connected wallet changed. Open the private balance again.')
  if (!w.signTransaction) throw new RingError('RING_NO_SIGN_TX', 'This wallet cannot sign transactions.')
  onStep('check'); const before = await ringRecord(s)
  if (before.registered) throw new RingError(before.mine ? 'RING_ALREADY_REGISTERED' : 'RING_KEYS_MISMATCH', before.mine ? 'This wallet is already in the Ring.' : 'This wallet already has a Ring record made with other keys (another app, or another way of deriving them). It can receive envelopes, but they open in the app that made the record, not here.')
  onStep('key'); const again = await deriveKeys(w, s.client)
  const stable = sameBytes(new Uint8Array(again.address.nullifierPublicKey), new Uint8Array(s.address.nullifierPublicKey)) && sameBytes(new Uint8Array(again.address.viewingPublicKey.toBytes()), new Uint8Array(s.address.viewingPublicKey.toBytes()))
  try { again.keys?.destroy?.() } catch { /* nothing to free */ }
  if (!stable) throw new RingError('RING_UNSTABLE_SIGNATURE', 'This wallet signed the same message two different ways, so its Ring key cannot be derived again later. Joining with it would lock envelopes away for good; nothing was sent.')
  const owner = kit.address(s.owner)
  const built = [await ix.getRegisterInstructionAsync({ owner, nullifierPublicKey: s.address.nullifierPublicKey, viewingPublicKey: s.address.viewingPublicKey.toBytes() }), await ix.getSetMergeEncryptionInstructionAsync({ owner, scheme: ix.MergeEncryptionScheme.PoseidonCtrV1 })]
  const web3 = await import('@solana/web3.js')
  const latest = (await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(s.endpoints, 'getLatestBlockhash', [{ commitment: 'confirmed' }])).value
  const tx = new web3.Transaction({ feePayer: new web3.PublicKey(s.owner), blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight })
  for (const i of built) tx.add(new web3.TransactionInstruction({ programId: new web3.PublicKey(String(i.programAddress)), keys: (i.accounts || []).map((a: { address: string; role: number }) => ({ pubkey: new web3.PublicKey(String(a.address)), isSigner: kit.isSignerRole(a.role), isWritable: kit.isWritableRole(a.role) })), data: (await import('buffer')).Buffer.from(i.data || new Uint8Array()) }))
  onStep('sign'); const signed = await w.signTransaction(tx)
  onStep('send'); const signature = await rpc<string>(s.endpoints, 'sendTransaction', [b64(new Uint8Array(signed.serialize())), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }])
  onStep('confirm'); return { signature, slot: await confirm(s.endpoints, signature, latest.lastValidBlockHeight) }
}
/** Read the private balance: fetch what arrived for this wallet and decrypt it here. */
export async function ringSync(s: RingSession, w?: RingWalletLike): Promise<RingSession> {
  if (w?.signMessage && w.publicKey?.toBase58() === s.owner) authOf(s.owner).sign = w.signMessage
  const { spr } = await loadRingsSdk(); authOf(s.owner).last = { status: 200, error: null }
  try { await spr.syncWallet({ client: s.client, wallet: s.wallet, keys: s.keys }) } catch (e) { throw gatewayError(e, s.owner) }
  const bal = s.wallet.balance(spr.SOL_MINT); s.lamports = BigInt(bal.amount); s.noteAmounts = (bal.utxos || []).map((u: { amount: bigint }) => BigInt(u.amount)); s.notes = s.noteAmounts.length; s.syncedAt = Math.floor(Date.now() / 1000)
  return s
}
function gatewayError(e: unknown, owner = ''): Error {
  // The SDK reports a request that failed as a bare code and drops what its fetch threw, so the reason is read from what the gateway last answered:
  // an error of this file (no session, not in the Ring, an allowance used up) or the wallet declining the session message is the real answer.
  const last = owner ? authOf(owner).last : { status: 200, error: null }; if (last.error) return last.error
  const code = ringErrorCode(e); const text = String((e as Error)?.message || e)
  if (last.status === 429 || /429|daily limit|rate/i.test(text)) return new RingError('RING_GATEWAY_LIMIT', 'The private-balance service is busy or at its limit for today. Try again later; your envelopes are safe where they are.', { code })
  if (last.status === 401) return new RingError('RING_SESSION', 'Open your private balance again: the session with this site has ended.', { code })
  if (last.status === 0 || last.status >= 500 || /^(CLIENT_|API_)/.test(code) || /unreachable|fetch failed|NetworkError|502|503/i.test(text)) return new RingError('RING_UPSTREAM', 'Solana Privacy Rings did not answer. Your envelopes are safe where they are; try again in a minute.', { code })
  return e instanceof Error ? e : new Error(text)
}
/**
 * Withdraw from the private balance to the same wallet's public balance. Builds the Ring's version 1 transaction (the proof is requested here),
 * has the wallet sign it as fee payer and owner, sends it and waits. The amount and the wallet are public once it lands.
 */
export async function ringWithdraw(s: RingSession, w: RingWalletLike, lamports: bigint, onStep: (step: RingStep) => void = () => {}): Promise<{ signature: string; slot: number; lamports: bigint }> {
  const { spr, kit } = await loadRingsSdk()
  if (!w.publicKey || w.publicKey.toBase58() !== s.owner) throw new RingError('RING_WALLET_CHANGED', 'The connected wallet changed. Open the private balance again.')
  if (w.signMessage) authOf(s.owner).sign = w.signMessage
  const std = standardWalletOf(w); const feature = std?.features['solana:signTransaction'] as StandardSignTransaction | undefined
  if (!std || !feature || !walletSignsV1(w)) throw new RingError('RING_NO_V1', 'This wallet cannot sign version 1 transactions yet, which is what Solana Privacy Rings use. Your private balance stays where it is, with no deadline: open this page in a wallet that supports them and withdraw there.')
  const account = std.accounts.find(a => a.address === s.owner); if (!account) throw new RingError('RING_WALLET_CHANGED', 'The wallet is not exposing this account. Reconnect it and try again.')
  const amount = BigInt(lamports); if (amount <= 0n) throw new RingError('RING_AMOUNT', 'Enter an amount above zero.')
  const once = largestNotes(s.noteAmounts); if (once.lamports <= 0n) throw new RingError('RING_EMPTY', 'There is nothing in the private balance to withdraw.')
  if (amount > once.lamports) throw new RingError('RING_AMOUNT', once.left > 0 ? 'One withdrawal can open 40 envelopes. Withdraw up to the amount Max fills in now, and the rest in a second go.' : 'That is more than the private balance holds.', { max: once.lamports.toString(), left: once.left })
  const me = kit.address(s.owner); let tx: any; onStep('prove'); authOf(s.owner).last = { status: 200, error: null }
  try { tx = await spr.buildWithdrawalTransaction({ client: s.client, wallet: s.wallet, keys: s.keys, feePayer: me, recipient: me, amount }) } catch (e) { throw gatewayError(e, s.owner) }
  const lifetime = tx.lifetimeConstraint as { lastValidBlockHeight?: bigint } | undefined
  const lastValid = lifetime?.lastValidBlockHeight !== undefined ? Number(lifetime.lastValidBlockHeight) : (await rpc<{ value: { lastValidBlockHeight: number } }>(s.endpoints, 'getLatestBlockhash', [{ commitment: 'confirmed' }])).value.lastValidBlockHeight
  const wire = new Uint8Array(kit.getTransactionEncoder().encode(tx))
  // A wallet can list version 1 and still fail here: the list is the wallet's, and the device behind it (a hardware wallet) may not sign them yet.
  onStep('sign'); let out: Awaited<ReturnType<StandardSignTransaction['signTransaction']>>
  try { out = await feature.signTransaction({ account, transaction: wire, chain: `solana:${s.endpoints.network || 'mainnet'}` }) }
  catch (e) { const m = String((e as Error)?.message || e); if (/user rejected|rejected the request|cancel|denied|declined/i.test(m)) throw e; throw new RingError('RING_SIGN', 'The wallet could not sign the withdrawal. A hardware wallet may not sign version 1 transactions yet. Your private balance stays where it is, with no deadline.', { wallet: m.slice(0, 200) }) }
  const signedBytes = new Uint8Array(out?.[0]?.signedTransaction || []); if (!signedBytes.length) throw new RingError('RING_NO_V1', 'The wallet returned nothing to send.')
  const decoded = kit.getTransactionDecoder().decode(signedBytes); if (!decoded.signatures?.[me]) throw new RingError('RING_NO_V1', 'The wallet did not sign the transaction.')
  onStep('send'); const signature = await rpc<string>(s.endpoints, 'sendTransaction', [b64(signedBytes), { encoding: 'base64', preflightCommitment: 'confirmed', maxRetries: 5 }])
  onStep('confirm'); const slot = await confirm(s.endpoints, signature, lastValid)
  try { await ringSync(s) } catch { /* the balance refreshes on the next read */ }
  return { signature, slot, lamports: amount }
}
