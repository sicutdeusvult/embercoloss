/* The chain the site runs on: Solana, through Meteora DBC → DAMM v2. There used to be a pick here (ui.145 Robinhood Chain, ui.222
   Halcyon, ui.229 Orca Whirlpools, ui.305 Fuse); ui.332 removed those engines, so the site is one chain and every /api/solana/*
   call goes where it says. The names below are kept for the pages that read a coin's chain or build an explorer link. */
export type Chain = 'solana'
export const CHAINS: Record<Chain, { name: string; short: string; icon: string; native: string; engine: string; explorer: string; explorerTx: (h: string) => string; explorerAccount: (a: string) => string; explorerToken: (a: string) => string }> = {
  solana: { name: 'Solana', short: 'Solana', icon: '/quote-logos/sol.svg', native: 'SOL', engine: 'Meteora DBC → DAMM v2', explorer: 'https://solscan.io', explorerTx: h => `https://solscan.io/tx/${h}`, explorerAccount: a => `https://solscan.io/account/${a}`, explorerToken: a => `https://solscan.io/token/${a}` },
}
/** The chain the lists show. */
export const currentChain = (): Chain => 'solana'
/** The chain a coin/market row or an address belongs to. */
export const chainOf = (_x?: { chain?: string; mint?: string; pool?: string } | string | null): Chain => 'solana'
/** Every API path is answered by the Solana engine; nothing is rewritten any more. */
export const rewritePath = (path: string) => path
