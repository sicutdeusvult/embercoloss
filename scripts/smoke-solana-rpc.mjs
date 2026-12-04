const base = String(process.env.SMOKE_BASE_URL || 'http://localhost:4173').replace(/\/+$/, '')
const response = await fetch(`${base}/api/solana/rpc`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLatestBlockhash', params: [{ commitment: 'confirmed' }] }),
})
const payload = await response.json().catch(() => ({}))
if (!response.ok) throw new Error(`Solana RPC proxy HTTP ${response.status}: ${payload?.error || JSON.stringify(payload)}`)
const blockhash = payload?.result?.value?.blockhash
const lastValidBlockHeight = payload?.result?.value?.lastValidBlockHeight
if (typeof blockhash !== 'string' || !blockhash) throw new Error(`Solana RPC proxy returned no blockhash: ${JSON.stringify(payload)}`)
console.log(`Solana RPC proxy ✅ ${blockhash.slice(0, 12)}… · lastValidBlockHeight ${lastValidBlockHeight}`)
