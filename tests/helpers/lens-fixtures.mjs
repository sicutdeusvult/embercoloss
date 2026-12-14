// TEST FIXTURES for Lens and Watch (the Seeker app's two features on this server). Nothing here is market data and nothing here is shown
// by a server that has a Coingecko key: these are hand-written answers in the shapes of Coingecko's onchain API, so both features run
// end to end without a network (tests/lens.test.mjs, tests/watch.test.mjs, scripts/lens-smoke.mjs). The shapes follow Coingecko's
// TypeScript SDK (@coingecko/coingecko-typescript 9.1.0) field for field, and the endpoints keep the rules their reference pages state
// (docs.coingecko.com, read on 4 December 2026): the range endpoints want `from` and `to`, refuse a window over 30 days or one that ends
// ahead of the clock, page by cursor and answer newest first; liquidity events exist for PumpSwap and Meteora DAMM v2 pools and are a
// 400 for any other; the holders stop at 40 on Solana. Every token below is invented, and so is every address: each is a real ed25519
// key or program address derived from a label, so no token or wallet that exists is ever shown with a made-up figure.
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js';
import { megafilterAnswer, megafilterCoinOf } from './megafilter-fixture.mjs';
import { walletAnswer, walletRoute } from './wallet-fixture.mjs';

export const NOW = 1_796_414_400; // 2026-12-04T20:00:00Z
export const KEY = 'CG-testkeytestkeytestkey0000'; // not a key: a made-up string the fake upstream asks for, which the tests then look for in every log and answer to show a real one would not be printed
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'; export const WSOL = 'So11111111111111111111111111111111111111112';
/** A wallet nobody holds: a key derived from a label. */
export const addr = name => Keypair.fromSeed(createHash('sha256').update(`lens-fixture:${name}`).digest()).publicKey.toBase58();
/** An address no key can exist for (off the curve), as a pool's or a curve's own account is. */
export const pda = name => PublicKey.findProgramAddressSync([createHash('sha256').update(`lens-fixture:${name}`).digest()], SystemProgram.programId)[0].toBase58();
const iso = s => new Date(s * 1000).toISOString();
const DEX = { pumpswap: 'PumpSwap', 'pump-fun': 'Pump.fun', 'raydium-clmm': 'Raydium (CLMM)', orca: 'Orca', 'meteora-dlmm': 'Meteora DLMM', 'meteora-damm-v2': 'Meteora DAMM v2', 'meteora-dbc': 'Meteora DBC' };
const EVENT_DEXES = ['pumpswap', 'meteora-damm-v2'];

/** A token's first trades as [block after the first, seconds after the pool opened, wallet label, side, tokens, dollars]. */
const bundle = sym => [[0, 0, `${sym}-dev`, 'buy', 30_000_000, 3], [0, 0, `${sym}-b1`, 'buy', 60_000_000, 14], [0, 0, `${sym}-b2`, 'buy', 55_000_000, 13], [0, 0, `${sym}-b3`, 'buy', 50_000_000, 12], [0, 0, `${sym}-b4`, 'buy', 45_000_000, 11],
  [2, 1, `${sym}-s1`, 'buy', 9_000_000, 4], [3, 1, `${sym}-s2`, 'buy', 7_000_000, 3.5], [6, 2, `${sym}-b4`, 'sell', 45_000_000, 26], [14, 6, `${sym}-w1`, 'buy', 4_000_000, 3], [40, 17, `${sym}-w2`, 'buy', 3_000_000, 2.6], [95, 41, `${sym}-s1`, 'sell', 9_000_000, 9], [130, 55, `${sym}-w3`, 'buy', 2_000_000, 2.2], [260, 110, `${sym}-w4`, 'buy', 1_500_000, 1.9]];
const crowd = (sym, n) => Array.from({ length: n }, (_, i) => [Math.floor(i / 5), Math.floor(i / 12), `${sym}-c${i % 97}`, i % 4 === 3 ? 'sell' : 'buy', 400_000 + (i % 7) * 10_000, 1 + (i % 5)]);
const holdersOf = (sym, rows) => rows.map(([who, pct, label = null, pnl = null], i) => ({ rank: i + 1, address: /^(pda|raw):/.test(who) ? (who.startsWith('pda:') ? pda(who.slice(4)) : who.slice(4)) : addr(`${sym}-${who}`), pct, label, pnl }));

/**
 * The fixture universe. `pools`: the deepest first is not assumed; each is { key, dex, usd: [token side, other side], other, openedAgo,
 * lastAgo, vol24, buy1h, sell1h, change24, locked, fee }. `first`: the token's first trades (see bundle()). `liq`: liquidity events of the
 * first pool as [kind, seconds ago, dollars, wallet label]. `chain`: what the mint account says, for the tests that stand in for the RPC.
 */
export const UNIVERSE = [
  { sym: 'RUGGY', name: 'Ruggy Dog', decimals: 6, supply: 1_000_000_000, price: 0.00012, cg: null, verified: false,
    pools: [{ key: 'RUGGY-pool', dex: 'pumpswap', usd: [24_000, 24_000], other: WSOL, openedAgo: 5 * 3600, lastAgo: 12, vol24: 310_000, buy1h: 4000, sell1h: 13_000, change24: -34, locked: 0, fee: 0.3 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 31.2, details: { pool: 40, transaction: 35, creation: 20, info: 30, holders: 31 }, holders: 1840, dev: 'RUGGY-dev', devPct: 12.4 },
    holders: holdersOf('RUGGY', [['pda:RUGGY-pool', 18], ['dev', 12.4, null, [900, 14_000]], ['b1', 7.5, null, [0, 9000]], ['b2', 6.9], ['b3', 5.1], ['w1', 2.2], ['w2', 1.9], ['w3', 1.6], ['w5', 1.4], ['w6', 1.2], ['w7', 1.1], ['w8', 0.9]]),
    first: bundle('RUGGY'), liq: [['remove', 3000, 21_000, 'RUGGY-dev'], ['add', 5 * 3600, 60_000, 'RUGGY-dev']], chain: { program: 'spl' } },
  { sym: 'SOLID', name: 'Solid Coin', decimals: 9, supply: 500_000_000, price: 0.17, cg: 'solid-coin', verified: true, coin: { mc: 76_500_000, fdv: 85_000_000, vol: 3_280_000, ch: { '1h': 0.2, '24h': 2.1, '7d': 4.4, '14d': 6, '30d': 12, '200d': 80, '1y': 140 }, cats: ['decentralized-finance-defi'], rank: 420 },
    pools: [{ key: 'SOLID-clmm', dex: 'raydium-clmm', usd: [1_300_000, 1_200_000], other: USDC, openedAgo: 400 * 86_400, lastAgo: 4, vol24: 2_400_000, buy1h: 52_000, sell1h: 49_000, change24: 2.1, locked: null, fee: 0.25 },
      { key: 'SOLID-orca', dex: 'orca', usd: [600_000, 600_000], other: WSOL, openedAgo: 380 * 86_400, lastAgo: 30, vol24: 700_000, buy1h: 9000, sell1h: 11_000, change24: 2.0, locked: null, fee: 0.3 },
      { key: 'SOLID-dlmm', dex: 'meteora-dlmm', usd: [260_000, 240_000], other: USDC, openedAgo: 200 * 86_400, lastAgo: 90, vol24: 180_000, buy1h: 2000, sell1h: 2500, change24: 2.2, locked: null, fee: 0.1 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 88.4, details: { pool: 92, transaction: 85, creation: 100, info: 100, holders: 74 }, holders: 52_310, dev: null, devPct: null },
    holders: holdersOf('SOLID', [['pda:SOLID-clmm', 9.1], ['cex', 6.0, 'Binance 2'], ['pda:SOLID-orca', 4.2], ['pda:SOLID-lock', 3.8, 'Team vesting (Streamflow)'], ['w1', 2.4], ['w2', 1.9], ['w3', 1.5], ['w4', 1.2], ['w5', 1.0], ['w6', 0.9], ['w7', 0.8], ['w8', 0.7], ['w9', 0.6], ['w10', 0.5]]),
    first: [], liq: [], chain: { program: 'spl' } },
  { sym: 'TRAP', name: 'Trap Token', decimals: 6, supply: 1_000_000_000, price: 0.0000021, cg: null, verified: false,
    pools: [{ key: 'TRAP-pool', dex: 'meteora-damm-v2', usd: [330, 310], other: WSOL, openedAgo: 3 * 86_400, lastAgo: 5000, vol24: 900, buy1h: 0, sell1h: 0, change24: -71, locked: 12, fee: 1 }],
    info: { honeypot: true, mint: 'yes', freeze: 'yes', score: 6.5, details: { pool: 5, transaction: 8, creation: 10, info: 0, holders: 9 }, holders: 212, dev: 'TRAP-dev', devPct: 41 },
    holders: holdersOf('TRAP', [['dev', 41], ['w1', 22], ['pda:TRAP-pool', 15], ['w2', 6], ['w3', 3], ['w4', 2]]),
    first: [[0, 0, 'TRAP-dev', 'buy', 410_000_000, 80], [50, 20, 'TRAP-w1', 'buy', 220_000_000, 120]], liq: [['remove', 7200, 5200, 'TRAP-dev']],
    chain: { program: 'token2022', mintAuthority: addr('TRAP-dev'), freezeAuthority: addr('TRAP-dev'), extensions: ['TransferFeeConfig', 'PermanentDelegate'], transferFee: { bps: 500, maxFee: '18446744073709551615' }, permanentDelegate: addr('TRAP-dev') } },
  { sym: 'FRESH', name: 'Fresh Mint', decimals: 6, supply: 1_000_000_000, price: 0.0000081, cg: null, verified: false,
    pools: [{ key: 'FRESH-pool', dex: 'pumpswap', usd: [3600, 3500], other: WSOL, openedAgo: 100, lastAgo: 3, vol24: 5200, buy1h: 3900, sell1h: 1300, change24: 18, locked: 100, fee: 0.3 }],
    info: { honeypot: 'unknown', mint: 'no', freeze: 'no', score: 22, details: null, holders: 9, dev: 'FRESH-dev', devPct: 1.5 },
    holders: holdersOf('FRESH', [['pda:FRESH-pool', 91], ['dev', 1.5], ['w1', 1.2], ['w2', 0.9], ['w3', 0.8]]),
    first: [[0, 0, 'FRESH-dev', 'buy', 15_000_000, 120], [4, 2, 'FRESH-w1', 'buy', 12_000_000, 100], [9, 4, 'FRESH-w2', 'buy', 9_000_000, 75], [60, 26, 'FRESH-w3', 'buy', 8_000_000, 66], [140, 60, 'FRESH-w1', 'sell', 2_000_000, 17]], liq: [['add', 100, 7100, 'FRESH-dev']], chain: { program: 'spl' } },
  { sym: 'CURVY', name: 'Curvy Cat', decimals: 6, supply: 1_000_000_000, price: 0.000031, cg: null, verified: false,
    pools: [{ key: 'CURVY-curve', dex: 'pump-fun', usd: [9000, 8200], other: WSOL, openedAgo: 115 * 60, lastAgo: 40, vol24: 44_000, buy1h: 5100, sell1h: 3900, change24: 240, locked: null, fee: 1, launchpad: { graduation_percentage: 62.5, completed: false, completed_at: null, migrated_destination_pool_address: null } }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 44, details: null, holders: 530, dev: 'CURVY-dev', devPct: 0, launchpad: { graduation_percentage: 62.5, completed: false, completed_at: null, migrated_destination_pool_address: null } },
    holders: holdersOf('CURVY', [['pda:CURVY-curve', 37.5], ['w1', 2.9], ['w2', 2.4], ['w3', 2.0], ['w4', 1.8], ['w5', 1.5], ['w6', 1.4], ['w7', 1.2], ['w8', 1.1], ['w9', 1.0], ['w10', 0.9]]),
    first: [[0, 0, 'CURVY-dev', 'buy', 12_000_000, 40], [1, 0, 'CURVY-w1', 'buy', 9_000_000, 31], [30, 13, 'CURVY-dev', 'sell', 12_000_000, 55]], liq: [], chain: { program: 'spl' } },
  { sym: 'BUSY', name: 'Busy Bee', decimals: 6, supply: 1_000_000_000, price: 0.0042, cg: null, verified: false,
    pools: [{ key: 'BUSY-pool', dex: 'pumpswap', usd: [410_000, 400_000], other: WSOL, openedAgo: 2 * 86_400, lastAgo: 1, vol24: 9_000_000, buy1h: 300_000, sell1h: 280_000, change24: 12, locked: 100, fee: 0.3 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 61, details: null, holders: 12_400, dev: 'BUSY-dev', devPct: 0.4 },
    holders: holdersOf('BUSY', [['pda:BUSY-pool', 21], ['w1', 1.9], ['w2', 1.7], ['w3', 1.5], ['w4', 1.3], ['w5', 1.2], ['w6', 1.1], ['w7', 1.0], ['w8', 0.9], ['w9', 0.8], ['w10', 0.7]]),
    first: crowd('BUSY', 700), liq: [], chain: { program: 'spl' } },
  /* two tokens under one ticker, about as deep as each other: a search for it has to ask which */
  { sym: 'TWIN', name: 'Twin One', key: 'TWIN1', decimals: 6, supply: 1_000_000_000, price: 0.001, cg: null, verified: false, pools: [{ key: 'TWIN1-pool', dex: 'pumpswap', usd: [40_000, 40_000], other: WSOL, openedAgo: 9 * 86_400, lastAgo: 60, vol24: 30_000, buy1h: 900, sell1h: 800, change24: 1, locked: 100, fee: 0.3 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 50, details: null, holders: 900, dev: null, devPct: null }, holders: holdersOf('TWIN1', [['pda:TWIN1-pool', 20], ['w1', 2]]), first: [], liq: [], chain: { program: 'spl' } },
  { sym: 'TWIN', name: 'Twin Two', key: 'TWIN2', decimals: 6, supply: 1_000_000_000, price: 0.002, cg: null, verified: false, pools: [{ key: 'TWIN2-pool', dex: 'orca', usd: [30_000, 30_000], other: USDC, openedAgo: 4 * 86_400, lastAgo: 600, vol24: 11_000, buy1h: 100, sell1h: 100, change24: -3, locked: null, fee: 0.3 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 41, details: null, holders: 300, dev: null, devPct: null }, holders: holdersOf('TWIN2', [['pda:TWIN2-pool', 25], ['w1', 3]]), first: [], liq: [], chain: { program: 'spl' } },
  /* the demo server's Block 0 coin (solana/demo.mjs: $ZERO), so a server run on these fixtures shows an Ember coin with Coingecko's reading beside Ember's own record */
  { sym: 'ZERO', name: 'Zero Hour', mintIs: 'DemoMint000000000000000000000000000000000092', decimals: 6, supply: 1_000_000_000, price: 0.0000146, cg: null, verified: false,
    pools: [{ address: 'DemoPool000000000000000000000000000000000092', key: 'ZERO-pool', dex: 'meteora-dbc', usd: [1900, 3400], other: WSOL, openedAgo: 4 * 3600, lastAgo: 20, vol24: 21_400, buy1h: 2600, sell1h: 1900, change24: 46, locked: null, fee: 2, launchpad: { graduation_percentage: 34.2, completed: false, completed_at: null, migrated_destination_pool_address: null } }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 38, details: null, holders: 264, dev: null, devPct: null },
    holders: holdersOf('ZERO', [['pda:ZERO-curve', 61.2], ['raw:Bund1eDemoWa11etAxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 0.63], ['w1', 0.58], ['w2', 0.51], ['w3', 0.44], ['w4', 0.4], ['w5', 0.37]]), first: [], liq: [], chain: { program: 'spl' } },
  /* 🧲 coins Coingecko lists (each has a coin id), for the megafilter: what a screen finds. `coin` holds the figures that endpoint answers with and filters on: the market cap, the FDV,
     the 24-hour volume on every venue, the price change by window, the categories, the rank. Their pools trade little on purpose (these trade on exchanges too), so the feeds above keep their order */
  { sym: 'RUNR', name: 'Runner Token', decimals: 6, supply: 1_000_000_000, price: 0.0084, cg: 'runner-token', verified: true, coin: { mc: 8_400_000, fdv: 8_400_000, vol: 2_100_000, ch: { '1h': 6.2, '24h': 41, '7d': 95, '14d': 120, '30d': 160, '200d': 400, '1y': null }, cats: ['solana-meme-coins'], rank: 1450 },
    pools: [{ key: 'RUNR-pool', dex: 'raydium-clmm', usd: [140_000, 150_000], other: USDC, openedAgo: 90 * 86_400, lastAgo: 8, vol24: 9000, buy1h: 700, sell1h: 300, change24: 41, locked: null, fee: 0.25 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 72, details: null, holders: 8100, dev: null, devPct: null }, holders: holdersOf('RUNR', [['pda:RUNR-pool', 12], ['w1', 3], ['w2', 2.5], ['w3', 2], ['w4', 1.5]]), first: [], liq: [], chain: { program: 'spl' } },
  { sym: 'DIPY', name: 'Dipper', decimals: 6, supply: 1_000_000_000, price: 0.012, cg: 'dipper', verified: true, coin: { mc: 12_000_000, fdv: 12_000_000, vol: 900_000, ch: { '1h': -0.8, '24h': -9, '7d': -38, '14d': -44, '30d': -55, '200d': -70, '1y': -81 }, cats: ['solana-meme-coins'], rank: 1210 },
    pools: [{ key: 'DIPY-pool', dex: 'orca', usd: [210_000, 190_000], other: WSOL, openedAgo: 300 * 86_400, lastAgo: 25, vol24: 7000, buy1h: 200, sell1h: 500, change24: -9, locked: null, fee: 0.3 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 66, details: null, holders: 15_300, dev: null, devPct: null }, holders: holdersOf('DIPY', [['pda:DIPY-pool', 10], ['w1', 4], ['w2', 3], ['w3', 2], ['w4', 1]]), first: [], liq: [], chain: { program: 'spl' } },
  { sym: 'TINY', name: 'Tiny Cap', decimals: 6, supply: 100_000_000, price: 0.0042, cg: 'tiny-cap', verified: false, coin: { mc: 420_000, fdv: 420_000, vol: 80_000, ch: { '1h': 0.4, '24h': 3, '7d': 11, '14d': 9, '30d': -4, '200d': null, '1y': null }, cats: ['solana-meme-coins', 'depin'], rank: 4120 },
    pools: [{ key: 'TINY-pool', dex: 'meteora-dlmm', usd: [31_000, 29_000], other: USDC, openedAgo: 60 * 86_400, lastAgo: 300, vol24: 2500, buy1h: 90, sell1h: 60, change24: 3, locked: null, fee: 0.2 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 48, details: null, holders: 940, dev: null, devPct: null }, holders: holdersOf('TINY', [['pda:TINY-pool', 14], ['w1', 6], ['w2', 4], ['w3', 3]]), first: [], liq: [], chain: { program: 'spl' } },
  { sym: 'LOCK', name: 'Lockup Labs', decimals: 6, supply: 1_000_000_000, price: 0.06, cg: 'lockup-labs', verified: true, coin: { mc: 9_000_000, fdv: 60_000_000, vol: 400_000, ch: { '1h': -0.1, '24h': -2, '7d': -6, '14d': -3, '30d': 8, '200d': 30, '1y': null }, cats: ['depin'], rank: 1390 },
    pools: [{ key: 'LOCK-pool', dex: 'raydium-clmm', usd: [260_000, 240_000], other: USDC, openedAgo: 150 * 86_400, lastAgo: 40, vol24: 6000, buy1h: 300, sell1h: 280, change24: -2, locked: null, fee: 0.25 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 70, details: null, holders: 6200, dev: null, devPct: null }, holders: holdersOf('LOCK', [['pda:LOCK-vest', 55, 'Team vesting (Streamflow)'], ['pda:LOCK-pool', 8], ['w1', 3], ['w2', 2], ['w3', 1]]), first: [], liq: [], chain: { program: 'spl' } },
  /* listed a moment ago: the megafilter knows it and the list of coins does not yet (`unlisted`), so its mint is read from the coin itself */
  { sym: 'NEWL', name: 'New Listing', decimals: 6, supply: 1_000_000_000, price: 0.0031, cg: 'new-listing', verified: false, unlisted: true, coin: { mc: 3_100_000, fdv: 3_100_000, vol: 650_000, ch: { '1h': 9.5, '24h': 22, '7d': null, '14d': null, '30d': null, '200d': null, '1y': null }, cats: ['solana-meme-coins'], rank: null },
    pools: [{ key: 'NEWL-pool', dex: 'pumpswap', usd: [95_000, 90_000], other: WSOL, openedAgo: 20 * 86_400, lastAgo: 15, vol24: 8000, buy1h: 600, sell1h: 400, change24: 22, locked: 100, fee: 0.3 }],
    info: { honeypot: false, mint: 'no', freeze: 'no', score: 52, details: null, holders: 2100, dev: 'NEWL-dev', devPct: 2 }, holders: holdersOf('NEWL', [['pda:NEWL-pool', 19], ['dev', 2], ['w1', 2], ['w2', 1.5], ['w3', 1]]), first: [], liq: [], chain: { program: 'spl' } },
];
/** Coins the megafilter knows that are no token of the universe above: one on no chain at all, one on another chain, and one on Solana that no pool trades (Coingecko's onchain data has nothing for it). */
export const OTHER_COINS = [
  { cg: 'bitcoin', sym: 'BTC', name: 'Bitcoin', price: 63_035, platform: '', mint: '', coin: { mc: 1_270_000_000_000, fdv: 1_320_000_000_000, vol: 31_300_000_000, ch: { '1h': 0.1, '24h': 1.2, '7d': 3, '14d': 4, '30d': 9, '200d': 20, '1y': 60 }, cats: ['layer-1'], rank: 1 } },
  { cg: 'ether-thing', sym: 'ETHG', name: 'Ether Thing', price: 2.5, platform: 'ethereum', mint: '0x00000000000000000000000000000000000000e7', coin: { mc: 5_000_000, fdv: 5_000_000, vol: 700_000, ch: { '1h': 1, '24h': 30, '7d': 60, '14d': 70, '30d': 90, '200d': null, '1y': null }, cats: ['meme-token'], rank: 2000 } },
  { cg: 'ghost-listing', sym: 'GHST', name: 'Ghost Listing', price: 0.5, platform: 'solana', mint: null, coin: { mc: 6_000_000, fdv: 6_000_000, vol: 300_000, ch: { '1h': 0.3, '24h': 18, '7d': 33, '14d': 20, '30d': 10, '200d': null, '1y': null }, cats: ['solana-meme-coins'], rank: 1800 } },
];
OTHER_COINS[2].mint = addr('ghost-listing');
export const CATEGORIES = [['solana-meme-coins', 'Solana Meme'], ['depin', 'DePIN'], ['decentralized-finance-defi', 'Decentralized Finance (DeFi)'], ['meme-token', 'Meme'], ['layer-1', 'Layer 1 (L1)'], ['tokenized-stock', 'Tokenized Stock'], ['pump-fun', 'Pump.fun Ecosystem'], ['ai-agents', 'AI Agents'], ['base-meme-coins', 'Base Meme']];
for (const u of UNIVERSE) { u.mint = u.mintIs || addr(u.key || u.sym); u.id = u.key || u.sym; for (const p of u.pools) p.address ||= pda(p.key); }
export const MINTS = Object.fromEntries(UNIVERSE.map(u => [u.id, u.mint]));
export const POOLS = Object.fromEntries(UNIVERSE.flatMap(u => u.pools.map(p => [p.key, p.address])));
export const byId = id => UNIVERSE.find(u => u.id === id);
/** What the mint account says, in the shape solana/agent-tokens.mjs reads it into. */
export function chainOf(u) { const c = u.chain || {}; return { mint: u.mint, program: c.program || 'spl', decimals: u.decimals, supply: String(BigInt(u.supply) * 10n ** BigInt(u.decimals)), mintAuthority: c.mintAuthority || '', freezeAuthority: c.freezeAuthority || '', extensions: c.extensions || [], transferFee: c.transferFee || null, hook: c.hook || '', permanentDelegate: c.permanentDelegate || '', nonTransferable: Boolean(c.nonTransferable), frozenByDefault: Boolean(c.frozenByDefault) }; }

const win = v => ({ m5: String(v / 288), m15: String(v / 96), m30: String(v / 48), h1: String(v / 24), h6: String(v / 4), h24: String(v) });
const SPANS = [['m5', 300], ['m15', 900], ['m30', 1800], ['h1', 3600], ['h6', 21_600], ['h24', 86_400]];
const txs = (n, ago) => Object.fromEntries(SPANS.map(([k, span], i) => [k, ago > span ? { buys: 0, sells: 0, buyers: 0, sellers: 0 } : { buys: Math.max(1, Math.round(n / (6 - i) / 4)), sells: Math.max(1, Math.round(n / (6 - i) / 5)), buyers: Math.max(1, Math.round(n / (6 - i) / 8)), sellers: Math.max(1, Math.round(n / (6 - i) / 9)) }]));
const sideUsd = (h1, vol) => ({ m5: String(h1 / 12), m15: String(h1 / 4), m30: String(h1 / 2), h1: String(h1), h6: String(Math.max(h1, vol / 8)), h24: String(Math.max(h1, vol / 2)) });
const priceOf = (u, t) => (typeof u.price === 'function' ? u.price(t) : u.price); const reserveOf = (p, t) => (typeof p.usd === 'function' ? p.usd(t) : p.usd);
/** A pool as Coingecko's JSON:API resource. `from`: 'token' (tokens/multi's included pool), 'page' (a token's page of pools) or 'pool' (one pool by address, which alone carries the lock, the fee, the launchpad line and, when asked, the volume by side). */
function poolResource(u, p, { now, from, composition = false, breakdown = false }) {
  const [tokenUsd, otherUsd] = reserveOf(p, now); const px = priceOf(u, now); const otherName = p.other === USDC ? 'USDC' : 'SOL'; const otherPx = p.other === USDC ? 1.0001 : 212.4;
  const a = { address: p.address, name: `${u.sym} / ${otherName}`, pool_created_at: iso(now - p.openedAgo), fdv_usd: String(px * u.supply), market_cap_usd: u.cg ? String(px * u.supply * 0.9) : null, base_token_price_usd: String(px), quote_token_price_usd: String(otherPx), base_token_price_native_currency: String(px / 212.4), quote_token_price_native_currency: String(otherPx / 212.4), base_token_price_quote_token: String(px / otherPx), quote_token_price_base_token: String(otherPx / px),
    reserve_in_usd: String(tokenUsd + otherUsd), price_change_percentage: { m5: '0.2', m15: '0.4', m30: '0.9', h1: String(p.change24 / 12), h6: String(p.change24 / 3), h24: String(p.change24) }, transactions: txs(Math.max(6, Math.round(p.vol24 / 150)), p.lastAgo), volume_usd: win(p.vol24) };
  if (from === 'token') a.last_trade_timestamp = String(now - p.lastAgo);
  if (from === 'page') a.token_price_usd = String(px);
  if (from === 'pool') { a.pool_name = a.name; a.pool_fee_percentage = String(p.fee); a.locked_liquidity_percentage = p.locked === null ? null : String(p.locked); if (p.launchpad) a.launchpad_details = p.launchpad; }
  if (composition && from !== 'page') Object.assign(a, { base_token_balance: String(tokenUsd / px), base_token_liquidity_usd: String(tokenUsd), quote_token_balance: String(otherUsd / otherPx), quote_token_liquidity_usd: String(otherUsd) });
  if (breakdown && from === 'pool') Object.assign(a, { buy_volume_usd: sideUsd(p.buy1h, p.vol24), sell_volume_usd: sideUsd(p.sell1h, p.vol24), net_buy_volume_usd: sideUsd(p.buy1h - p.sell1h, 0) });
  return { id: `solana_${p.address}`, type: 'pool', attributes: a, relationships: { base_token: { data: { id: `solana_${u.mint}`, type: 'token' } }, quote_token: { data: { id: `solana_${p.other}`, type: 'token' } }, dex: { data: { id: p.dex, type: 'dex' } } } };
}
const tokenIncluded = (u, mint) => (u && mint === u.mint ? { id: `solana_${mint}`, type: 'token', attributes: { address: mint, name: u.name, symbol: u.sym, decimals: u.decimals, image_url: `https://static.example/${u.id}.png`, coingecko_coin_id: u.cg } } : { id: `solana_${mint}`, type: 'token', attributes: { address: mint, name: mint === USDC ? 'USD Coin' : 'Wrapped SOL', symbol: mint === USDC ? 'USDC' : 'SOL', decimals: mint === USDC ? 6 : 9, image_url: 'missing.png', coingecko_coin_id: mint === USDC ? 'usd-coin' : 'wrapped-solana' } });
const dexIncluded = ids => [...new Set(ids)].map(id => ({ id, type: 'dex', attributes: { name: DEX[id] || id } }));
/** The token's trades as Coingecko's resources, oldest first. The pool opened at `opened`; its first block is a number derived from the token, and a block lasts 0.4 s in these fixtures. */
export function tradesOf(u, now) {
  const p = u.pools[0]; const opened = now - p.openedAgo; const block0 = 470_000_000 + UNIVERSE.indexOf(u) * 100_000;
  return (u.first || []).map(([b, sec, who, side, tokens, usd], i) => { const ts = opened + sec; const sig = `Sig${u.id}${i}`.padEnd(64, 'x'); const buy = side === 'buy'; const sol = usd / 212.4;
    return { id: `solana_${block0 + b}_${sig}_${i}_${ts}`, type: 'trade', attributes: { block_number: block0 + b, tx_hash: sig, tx_from_address: addr(who), from_token_amount: String(buy ? sol : tokens), to_token_amount: String(buy ? tokens : sol), price_from_in_currency_token: '1', price_to_in_currency_token: '1', price_from_in_usd: String(buy ? 212.4 : usd / tokens), price_to_in_usd: String(buy ? usd / tokens : 212.4),
      block_timestamp: iso(ts), kind: side, volume_in_usd: String(usd), from_token_address: buy ? p.other : u.mint, to_token_address: buy ? u.mint : p.other, is_anomalous: false, pool_address: p.address, pool_dex: p.dex } }; });
}
const when = v => { const s = String(v || ''); if (/^\d+$/.test(s)) return Number(s); const t = Date.parse(/T/.test(s) ? `${s}:00Z` : `${s}T00:00:00Z`); return Number.isFinite(t) ? Math.floor(t / 1000) : NaN; };
const bad = (status, title) => ({ status, body: { errors: [{ status: String(status), title }] } });

/**
 * The fake upstream: every URL Lens and Watch ask, answered from the fixture universe. Returns { status, body }.
 *   now      the clock (seconds). Prices and reserves written as functions are read at it, which is how a watch test moves the market
 *   fail     a function (pathname, url) → { status, body } to make one endpoint fail
 */
export function upstream({ now = () => NOW, universe = UNIVERSE, fail = null, calls = [] } = {}) {
  const byMint = mint => universe.find(u => u.mint === mint); const byPool = address => { for (const u of universe) { const p = u.pools.find(x => x.address === address); if (p) return [u, p]; } return [null, null]; };
  return function answer(url, init = {}) {
    const u = new URL(url); const p = u.pathname.replace(/^\/api\/v3/, ''); const q = u.searchParams; const t = now(); calls.push({ path: p, query: u.search, headers: init.headers || {} });
    const f = fail?.(p, u); if (f) return f; const ok = body => ({ status: 200, body }); let m;
    if (p === '/ping') return ok({ gecko_says: '(V3) To the Moon!' });
    if (p === '/coins/megafilter') return megafilter(universe, q, t);
    { const wr = walletRoute(p); if (wr) return walletAnswer(walletBooks(universe, t)[wr[1]] || { holdings: [], pnl: { tokens: [] }, trades: [], transfers: [] }, wr[1], wr[0], q, t); } /* 👛 the four wallet endpoints: a wallet nobody wrote holds nothing */
    if (p === '/coins/list') { const withPlatform = q.get('include_platform') === 'true'; return ok([...universe.filter(x => x.cg && !x.unlisted).map(x => ({ id: x.cg, symbol: x.sym.toLowerCase(), name: x.name, ...(withPlatform ? { platforms: { solana: x.mint } } : {}) })), ...OTHER_COINS.map(c => ({ id: c.cg, symbol: c.sym.toLowerCase(), name: c.name, ...(withPlatform ? { platforms: c.platform ? { [c.platform]: c.mint } : {} } : {}) }))]); }
    if (p === '/coins/categories/list') return ok(CATEGORIES.map(([category_id, name]) => ({ category_id, name })));
    if (p === '/key') return ok({ plan: 'Analyst', rate_limit_request_per_minute: 500, monthly_call_credit: 500_000, current_total_monthly_calls: 2100, current_remaining_monthly_calls: 497_900 });
    if ((m = /^\/coins\/([^/]+)$/.exec(p))) { const x = universe.find(z => z.cg === m[1]); if (x) return ok({ id: x.cg, symbol: x.sym.toLowerCase(), name: x.name, platforms: { solana: x.mint } }); if (m[1] === 'bitcoin') return ok({ id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', platforms: { '': '' } }); return { status: 404, body: { error: 'coin not found' } }; }
    if ((m = /^\/onchain\/networks\/solana\/tokens\/multi\/(.+)$/.exec(p))) {
      const data = [], included = [];
      for (const mint of decodeURIComponent(m[1]).split(',')) { const x = byMint(mint); if (!x) continue; const px = priceOf(x, t); const deepest = [...x.pools].sort((a, b) => reserveOf(b, t)[0] + reserveOf(b, t)[1] - reserveOf(a, t)[0] - reserveOf(a, t)[1])[0];
        if (q.get('include') === 'top_pools') included.push(poolResource(x, deepest, { now: t, from: 'token', composition: q.get('include_composition') === 'true' }));
        data.push({ id: `solana_${mint}`, type: 'token', attributes: { address: mint, name: x.name, symbol: x.sym, decimals: x.decimals, image_url: `https://static.example/${x.id}.png`, coingecko_coin_id: x.cg, total_supply: String(x.supply * 10 ** x.decimals), normalized_total_supply: String(x.supply), price_usd: String(px), fdv_usd: String(px * x.supply), market_cap_usd: x.cg ? String(px * x.supply * 0.9) : null,
          total_reserve_in_usd: String(x.pools.reduce((s, pp) => s + reserveOf(pp, t)[0] + reserveOf(pp, t)[1], 0)), volume_usd: { h24: String(x.pools.reduce((s, pp) => s + pp.vol24, 0)) }, last_trade_timestamp: t - Math.min(...x.pools.map(pp => pp.lastAgo)) }, relationships: { top_pools: { data: [{ id: `solana_${deepest.address}`, type: 'pool' }] } } }); }
      return ok({ data, ...(q.get('include') === 'top_pools' ? { included } : {}) });
    }
    if ((m = /^\/onchain\/networks\/solana\/tokens\/([^/]+)\/pools$/.exec(p))) { const x = byMint(m[1]); if (!x) return ok({ data: [] }); return ok({ data: x.pools.map(pp => poolResource(x, pp, { now: t, from: 'page' })), included: dexIncluded(x.pools.map(pp => pp.dex)) }); }
    if ((m = /^\/onchain\/networks\/solana\/tokens\/([^/]+)\/info$/.exec(p))) { const x = byMint(m[1]); if (!x) return bad(404, 'Not Found'); const i = x.info;
      return ok({ data: { id: `solana_${x.mint}`, type: 'token', attributes: { address: x.mint, name: x.name, symbol: x.sym, decimals: x.decimals, image_url: `https://static.example/${x.id}.png`, image: {}, banner_image_url: null, coingecko_coin_id: x.cg, websites: x.cg ? ['https://solid.example'] : [], discord_url: null, farcaster_url: null, zora_url: null, telegram_handle: null, twitter_handle: x.cg ? 'solidcoin' : null, description: `${x.name}: a fixture token.`,
        gt_score: i.score, gt_score_details: i.details || {}, gt_verified: Boolean(x.verified), categories: [], gt_category_ids: [], holders: { count: i.holders, distribution_percentage: { top_10: '40', '11_20': '8', '21_40': '6', rest: '46' }, last_updated: iso(t - 600) }, mint_authority: i.mint, freeze_authority: i.freeze, is_honeypot: i.honeypot, is_nsfw: false,
        developer_address: i.dev ? addr(i.dev) : null, developer_holding_percentage: i.devPct === null ? null : String(i.devPct), ...(i.launchpad ? { launchpad_details: i.launchpad } : {}) } } }); }
    if ((m = /^\/onchain\/networks\/solana\/tokens\/([^/]+)\/top_holders$/.exec(p))) { const x = byMint(m[1]); if (!x) return bad(404, 'Not Found'); const h = q.get('holders'); const cap = h === 'max' ? 40 : Math.min(40, Number(h || 10)); const pnl = q.get('include_pnl_details') === 'true'; const px = priceOf(x, t); const rows = typeof x.holders === 'function' ? x.holders(t) : x.holders;
      return ok({ data: { id: `solana_${x.mint}`, type: 'top_holder', attributes: { last_updated_at: iso(t - 300), holders: rows.slice(0, cap).map(r => ({ rank: r.rank, address: r.address, label: r.label, amount: String(x.supply * r.pct / 100), percentage: String(r.pct), value: String(round2(x.supply * r.pct / 100 * px)), ...(pnl ? { average_buy_price_usd: r.pnl ? String(px / 3) : null, total_buy_count: r.pnl ? 4 : null, total_sell_count: r.pnl ? 1 : null, unrealized_pnl_usd: r.pnl ? String(r.pnl[1]) : null, unrealized_pnl_percentage: r.pnl ? '200' : null, realized_pnl_usd: r.pnl ? String(r.pnl[0]) : null, realized_pnl_percentage: r.pnl ? '12' : null } : {}), explorer_url: `https://solscan.io/account/${r.address}` })) } } }); }
    if ((m = /^\/onchain\/networks\/solana\/tokens\/([^/]+)\/trades(\/range)?$/.exec(p))) { const x = byMint(m[1]); if (!x) return bad(404, 'Not Found'); let rows = tradesOf(x, t);
      if (m[2]) { const from = when(q.get('from')), to = when(q.get('to')); if (!Number.isFinite(from) || !Number.isFinite(to)) return bad(400, 'from and to are required'); if (to - from > 30 * 86_400) return bad(400, 'the window between from and to cannot exceed 30 days'); if (to > t || from > t) return bad(400, 'from and to may not be later than the current server time');
        rows = rows.filter(r => { const ts = Math.floor(Date.parse(r.attributes.block_timestamp) / 1000); return ts >= from && ts <= to; }); }
      else rows = rows.filter(r => t - Math.floor(Date.parse(r.attributes.block_timestamp) / 1000) <= 86_400);
      const min = Number(q.get('trade_volume_in_usd_greater_than') || 0); if (min > 0) rows = rows.filter(r => Number(r.attributes.volume_in_usd) > min);
      rows = rows.reverse(); const per = Math.max(1, Math.min(300, Number(q.get('per_page') || (m[2] ? 100 : 300)))); const at = Number(q.get('cursor') || 0); const page = rows.slice(at, at + per);
      return ok({ data: page, meta: { next_cursor: at + per < rows.length ? String(at + per) : null } }); }
    if ((m = /^\/onchain\/networks\/solana\/pools\/([^/]+)\/liquidity_events$/.exec(p))) { const [x, pp] = byPool(m[1]); if (!x) return bad(404, 'Not Found'); if (!EVENT_DEXES.includes(pp.dex)) return bad(400, 'Liquidity events are only supported for PumpSwap and Meteora DAMM v2 pools');
      const kind = q.get('kind'); const list = (pp === x.pools[0] ? x.liq || [] : []).filter(e => !kind || e[0] === kind).sort((a, b) => a[1] - b[1]).slice(0, Math.min(50, Number(q.get('per_page') || 20)));
      return ok({ data: list.map(([k, ago, usd, who], i) => ({ id: `solana_${470_000_000 + i}_LiqSig${x.id}${i}_${i}_${t - ago}`, type: 'liquidity_event', attributes: { block_number: 470_000_000 + i, tx_hash: `LiqSig${x.id}${i}`.padEnd(64, 'x'), tx_from_address: addr(who), block_timestamp: iso(t - ago), kind: k, base_token_address: x.mint, base_token_amount: String(usd / 2 / priceOf(x, t)), quote_token_address: pp.other, quote_token_amount: String(usd / 2 / 212.4), base_token_price_in_usd: String(priceOf(x, t)), quote_token_price_in_usd: '212.4', volume_in_usd: String(usd) } })), meta: { next_cursor: null } }); }
    if ((m = /^\/onchain\/networks\/solana\/pools\/([^/]+)$/.exec(p))) { const [x, pp] = byPool(m[1]); if (!x) return bad(404, 'Not Found'); const inc = String(q.get('include') || '');
      return ok({ data: poolResource(x, pp, { now: t, from: 'pool', composition: q.get('include_composition') === 'true', breakdown: q.get('include_volume_breakdown') === 'true' }), included: [...(inc.includes('base_token') ? [tokenIncluded(x, x.mint)] : []), ...(inc.includes('quote_token') ? [tokenIncluded(null, pp.other)] : []), ...(inc.includes('dex') ? dexIncluded([pp.dex]) : [])] }); }
    if ((m = /^\/onchain\/networks\/solana\/(new_pools|trending_pools)$/.exec(p))) { const all = universe.flatMap(x => x.pools.map(pp => [x, pp])); const list = m[1] === 'new_pools' ? all.sort((a, b) => a[1].openedAgo - b[1].openedAgo) : all.sort((a, b) => b[1].vol24 - a[1].vol24);
      return ok({ data: list.map(([x, pp]) => poolResource(x, pp, { now: t, from: 'page' })), included: [...universe.map(x => tokenIncluded(x, x.mint)), tokenIncluded(null, USDC), tokenIncluded(null, WSOL), ...dexIncluded(list.map(([, pp]) => pp.dex))] }); }
    if (p === '/onchain/search/pools') { const needle = String(q.get('query') || '').toLowerCase(); const hits = universe.filter(x => x.sym.toLowerCase() === needle || x.name.toLowerCase().includes(needle) || x.mint === q.get('query') || x.pools.some(pp => pp.address === q.get('query')));
      return ok({ data: hits.flatMap(x => x.pools.map(pp => poolResource(x, pp, { now: t, from: 'page' }))), included: [...hits.map(x => tokenIncluded(x, x.mint)), tokenIncluded(null, USDC), tokenIncluded(null, WSOL), ...dexIncluded(hits.flatMap(x => x.pools.map(pp => pp.dex)))] }); }
    return { status: 404, body: { error: `fixture has no ${p}` } };
  };
}
const round2 = v => Math.round(v * 100) / 100;
const megafilter = (universe, q, t) => megafilterAnswer([...universe.filter(x => x.cg && x.coin).map(x => megafilterCoinOf({ id: x.cg, symbol: x.sym, name: x.name, image: `https://static.example/${x.id}.png`, price: priceOf(x, t), supply: x.supply, platform: 'solana', coin: x.coin }, t)),
  ...OTHER_COINS.map(x => megafilterCoinOf({ id: x.cg, symbol: x.sym, name: x.name, image: `https://static.example/${x.cg}.png`, price: x.price, supply: x.coin.fdv / x.price, platform: x.platform, coin: x.coin }, t))], q);
/** A fetch() over the fake upstream, in the shape the Coingecko client calls it. */
/**
 * 👛 The wallets these fixtures know, by address, in tests/helpers/wallet-fixture.mjs's shape. Every one is a key derived from a label
 * (addr()), so no wallet that exists is ever shown with a made-up figure.
 *   WALLETS.dev      RUGGY's developer: most of it is RUGGY, far more than RUGGY's pools could pay for; some TRAP that came in by
 *                    transfer and was never bought; a token with no price and one Coingecko cannot resolve; SOL, dollars, a little SOLID.
 *                    Its first RUGGY buy is the first trade of RUGGY's own pool: one swap, in the token's trades and in the wallet's
 *   WALLETS.steady   SOL, dollars and SOLID: all of it could be sold for what it says
 *   any other        holds nothing
 */
export const WALLETS = { dev: addr('RUGGY-dev'), steady: addr('steady-holder'), nobody: addr('nobody-at-all') };
export const SOL_PRICE = 212.4; const NOPRC = addr('token-without-a-price'), LOST = addr('token-nobody-resolves'), GONE = addr('token-sold-out-of');
export function walletBooks(universe = UNIVERSE, t = NOW) {
  const u = id => universe.find(x => x.id === id) || UNIVERSE.find(x => x.id === id); const px = id => priceOf(u(id), t); const pools = id => u(id).pools.reduce((a, p) => { const [x, y] = reserveOf(p, t); return a + x + y; }, 0);
  const tok = (id, balance, extra = {}) => ({ mint: u(id).mint, symbol: u(id).sym, name: u(id).name, decimals: u(id).decimals, type: 'spl', balance, price: px(id), change: u(id).pools[0].change24, reserve: pools(id), cg: u(id).cg || null, ...extra });
  const sol = balance => ({ mint: WSOL, symbol: 'SOL', name: 'Solana', decimals: 9, type: 'native', balance, price: SOL_PRICE, change: 1.5, reserve: null, cg: 'solana' }); const usdc = balance => ({ mint: USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6, type: 'spl', balance, price: 1, change: 0, reserve: 900_000_000, cg: 'usd-coin' });
  /* the developer's first buy is the pool's own first trade (tradesOf(RUGGY)[0]): the same transaction, read from the wallet's side */
  const buyTx = 'FxDevBuysRuggy'.padEnd(64, 'w'); const open = tradesOf(u('RUGGY'), t)[0].attributes; const openAgo = t - Math.floor(Date.parse(open.block_timestamp) / 1000);
  return {
    [WALLETS.dev]: {
      holdings: [sol(12.5), usdc(1840), tok('RUGGY', 124_000_000), tok('SOLID', 9000), tok('TRAP', 220_000_000),
        { mint: NOPRC, symbol: 'NOPRC', name: 'No Price Yet', decimals: 6, type: 'spl', balance: 1_000_000, price: null, change: null, reserve: null, cg: null },
        { mint: LOST, symbol: '', name: '', decimals: null, type: 'spl', balance: null, raw: '12345', price: null, change: null, reserve: null, cg: null }],
      pnl: { tokens: [
        { mint: u('RUGGY').mint, symbol: 'RUGGY', name: 'Ruggy Dog', decimals: 6, realized: 0, unrealized: 124_000_000 * px('RUGGY') - 900, avgBuy: 900 / 124_000_000, avgSell: 0, buys: 2, sells: 0, bought: 124_000_000, sold: 0, boughtUsd: 900, soldUsd: 0 },
        { mint: u('SOLID').mint, symbol: 'SOLID', name: 'Solid Coin', decimals: 9, realized: 310, unrealized: 9000 * (px('SOLID') - 0.15), avgBuy: 0.15, avgSell: 0.181, buys: 2, sells: 1, bought: 19_000, sold: 10_000, boughtUsd: 2850, soldUsd: 1810 },
        { mint: GONE, symbol: 'GONE', name: 'Gone Coin', decimals: 6, realized: -480, unrealized: 0, avgBuy: 0.02, avgSell: 0.008, buys: 3, sells: 2, bought: 40_000, sold: 40_000, boughtUsd: 800, soldUsd: 320 }] },
      trades: [
        { ago: openAgo - 240, kind: 'buy', gave: [WSOL, 897 / SOL_PRICE, SOL_PRICE], got: [u('RUGGY').mint, 94_000_000, 897 / 94_000_000], usd: 897, dex: 'pumpswap', pool: u('RUGGY').pools[0].address, tx: buyTx },
        { ago: openAgo, kind: 'buy', gave: [open.from_token_address, Number(open.from_token_amount), Number(open.price_from_in_usd)], got: [open.to_token_address, Number(open.to_token_amount), Number(open.price_to_in_usd)], usd: Number(open.volume_in_usd), dex: open.pool_dex, pool: open.pool_address, tx: open.tx_hash },
        { ago: 2 * 86_400, kind: 'sell', gave: [u('SOLID').mint, 10_000, 0.181], got: [USDC, 1810, 1], usd: 1810, dex: 'raydium-clmm', tx: 'FxDevSellsSolid'.padEnd(64, 'w') },
        { ago: 6 * 86_400, kind: 'sell', gave: [GONE, 25_000, 0.008], got: [WSOL, 200 / SOL_PRICE, SOL_PRICE], usd: 200, dex: 'pumpswap', tx: 'FxDevSellsGone'.padEnd(64, 'w') }],
      transfers: [
        { ago: openAgo - 240, dir: 'in', mint: u('RUGGY').mint, symbol: 'RUGGY', name: 'Ruggy Dog', decimals: 6, amount: 94_000_000, other: u('RUGGY').pools[0].address, tx: buyTx }, /* the swap's own leg: not a second line */
        { ago: 86_400, dir: 'out', mint: USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6, amount: 500, other: addr('a-friend') },
        { ago: 2 * 86_400 + 600, dir: 'in', mint: u('TRAP').mint, symbol: 'TRAP', name: 'Trap Token', decimals: 6, amount: 220_000_000, other: addr('TRAP-dev') }],
    },
    [WALLETS.steady]: { holdings: [sol(40), usdc(12_000), tok('SOLID', 20_000)], pnl: { tokens: [{ mint: u('SOLID').mint, symbol: 'SOLID', name: 'Solid Coin', decimals: 9, realized: 0, unrealized: 20_000 * (px('SOLID') - 0.12), avgBuy: 0.12, avgSell: 0, buys: 4, sells: 0, bought: 20_000, sold: 0, boughtUsd: 2400, soldUsd: 0 }] }, trades: [], transfers: [] },
  };
}
export function fakeFetch(opts = {}) { const answer = upstream(opts); return async (url, init) => { const r = answer(String(url), init || {}); const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body); const headers = Object.fromEntries(Object.entries(r.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)])); return { ok: r.status >= 200 && r.status < 300, status: r.status, statusText: String(r.status), headers: { get: name => headers[String(name).toLowerCase()] ?? null }, text: async () => text, json: async () => JSON.parse(text) }; }; }
