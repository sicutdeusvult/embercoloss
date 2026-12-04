// Types for the part of sealed-core.mjs the browser uses (the coin page re-runs an unsealed round locally).
export interface CoreSnapshotRow { owner: string; amount: string }
export interface CoreEnvelope { owner: string; lamports: bigint; winner?: boolean }
export interface CoreCheck { name: string; ok: boolean; detail: string }
export interface CoreProof { pool: string; round: number; index: number; owner: string; lamports: string; salt: string; path: Array<{ side: 'left' | 'right'; hash: string }>; root: string }
export interface CoreRound {
  pool: string; round: number; mode: string; params: Record<string, number>; snapshot: CoreSnapshotRow[]; snapshotHash: string; commitment: string; entropyDelaySlots?: number
  deposit?: { signature?: string; slot?: number } | null; entropy?: { slot: number; blockhash: string } | null; lamports: string; depositLamports?: string; carryIn?: string; decimals?: number
  envelopes: number; root: string; refused?: Array<{ owner: string; reason?: string; lamports?: string }>; secret?: string; allocations?: Array<{ owner: string; lamports: string }>
}
export function sha256(input: Uint8Array): Uint8Array
export function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array
export function isqrt(n: bigint | number | string): bigint
export function ticketsOf(amountRaw: bigint | number | string, decimals?: number): bigint
export function canonicalSnapshot(holders: Array<{ owner: string; amount: string | bigint | number }>): CoreSnapshotRow[]
export function snapshotHash(snapshot: CoreSnapshotRow[]): string
export function commitmentOf(input: { pool: string; round: number; mode: string; params: Record<string, number>; snapshotHash: string; secret: string }): string
export function seedOf(input: { secret: string; entropy: string; pool: string; round: number }): string
export function memoOf(input: { mode: string; round: number; commitment: string }): Uint8Array
export function parseMemo(bytes: Uint8Array | number[]): { mode: 'redpacket' | 'blackout'; round: number; commitment: string } | null
export function allocate(input: { mode: string; params: Record<string, number>; seed: string; snapshot: CoreSnapshotRow[]; lamports: string | bigint; decimals?: number }): CoreEnvelope[]
export function envelopeRoot(input: { pool: string; round: number; secret: string; envelopes: CoreEnvelope[] }): string
export function envelopeProof(input: { pool: string; round: number; secret: string; envelopes: CoreEnvelope[]; owner: string }): CoreProof | null
export function verifyEnvelopeProof(proof: CoreProof, root: string): boolean
export function verifyRound(round: CoreRound): { ok: boolean; checks: CoreCheck[]; envelopes: CoreEnvelope[] }
