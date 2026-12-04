// Referral links: /t/<mint>?ref=<wallet>. Captured once per coin (and as a global fallback), remembered in localStorage,
// sent with every curve buy so Meteora pays the referrer on-chain.
const key = (pool: string) => `ember-ref:${pool}`
const isWallet = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
export function captureRef(pool: string) { try { const u = new URL(location.href); const r = u.searchParams.get('ref') || ''; if (r && isWallet(r)) { localStorage.setItem(key(pool), r); localStorage.setItem('ember-ref', r) } } catch {} }
export function refFor(pool: string, owner = ''): string { try { const r = localStorage.getItem(key(pool)) || localStorage.getItem('ember-ref') || ''; return r && r !== owner ? r : '' } catch { return '' } }
export function shareLink(mint: string, wallet: string) { return `${location.origin}/t/${mint}?ref=${wallet}` }
