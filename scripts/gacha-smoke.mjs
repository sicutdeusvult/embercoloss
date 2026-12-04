// 🎴 Gacha smoke test (ui.161): talks to the REAL Collector Crypt Gacha Machine API, read-only, and runs a paper round for one of your coins.
// Nothing is bought, nothing is signed, no pack is generated (a generated pack counts against Collector Crypt's backlog guard even unpaid).
//   npm run gacha:smoke                       every Collector Crypt machine by category (ui.173: Pokémon, Dragon Ball, Watches, One Piece, Sport, Riftbound…): code, price, odds, EV, buyback %, stock, status; the API's own status
//   npm run gacha:smoke -- --coin PIKA        + a paper round for that coin: the pot, the packs it affords, the holders that would be drawn
//   npm run gacha:smoke -- --coin PIKA --wallet <pubkey>   the same without the platform keypair on this machine (the wallet stands in)
//   npm run gacha:smoke -- --key              with COLLECTOR_CRYPT_API_KEY set: proves the key on /api/v1/machines (401 without one)
// Exit 0 when the API answers and at least one machine is open; 1 otherwise.
import fs from 'node:fs';
try { const { loadEnvFile } = await import('node:process'); for (const f of ['.env.deploy', '.env']) if (fs.existsSync(f)) { loadEnvFile(f); break; } } catch {}
const arg = (k, d = '') => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? String(process.argv[i + 1] ?? '') : d; }; const flag = k => process.argv.includes(`--${k}`);
const G = await import('../solana/gacha.mjs'); const P = await import('../solana/policy.mjs');
const fmt = n => `$${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
let bad = 0; const fail = m => { bad++; console.log(`  ✗ ${m}`); };
console.log(`Gacha smoke · ${G.GACHA.url} · key ${G.GACHA.apiKey ? 'set' : 'not set (fine: the play endpoints need none)'} · live ${G.GACHA.live ? 'ON (the keeper buys packs)' : 'off (rounds run paper)'} · share ${P.GACHA_SHARE_BPS / 100}% · every ${G.GACHA.intervalMin} min · ≤ ${G.GACHA.maxPacks} packs a round`);
// 1) the machines
let list = [];
try { list = await G.machines({ refresh: true, all: true }); const cats = G.categoriesOf(list); console.log(`\n${list.length} machine(s) on Collector Crypt in ${cats.length} categor${cats.length === 1 ? 'y' : 'ies'}: ${cats.map(c => `${c.label} (${c.code}) ${c.open}/${c.machines} open`).join(' · ')}${G.GACHA.category ? `\n  SOLANA_GACHA_CATEGORY=${G.GACHA.category}: the launch picker shows that category only` : '\n  the launch picker offers them all, plus the roll (mix)'}`); for (const m of [...list].sort((a, b) => a.category.localeCompare(b.category) || a.price - b.price)) { const odds = Object.entries(m.odds || {}).map(([k, v]) => `${k} ${(Number(v) * 100).toFixed(k === 'epic' ? 1 : 0)}%`).join(' · '); const stock = Object.entries(m.stock || {}).map(([k, v]) => `${k} ${v}`).join(' · '); console.log(`  ${m.code.padEnd(16)} ${(m.categoryLabel || '').padEnd(11)} ${m.name.padEnd(28)} ${fmt(m.price).padStart(9)} · EV ${m.ev == null ? '?' : fmt(m.ev)} · buyback ${m.instantBuyback}% · ${m.open === false ? '✗ closed' : '✓ open'}${m.status ? ` · ${m.status}` : ''}\n${' '.repeat(16)}odds ${odds || '?'}\n${' '.repeat(16)}stock ${stock || '?'}`); } if (!list.length) fail('no machine in /api/machines'); }
catch (e) { fail(`/api/machines: ${String(e?.message || e).slice(0, 160)}`); }
/* ui.174: the raw row, so a new field Collector Crypt adds (a category of their own, say) is seen here first */ try { const raw = await G.api('GET', '/api/machines'); const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.machines) ? raw.machines : Object.values(raw || {}).filter(x => x && typeof x === 'object' && x.code); if (arr[0]) console.log(`  raw fields on a machine row: ${Object.keys(arr[0]).join(', ')}`); } catch {}
// 2) the API's status
try { const st = await G.api('GET', '/api/status'); const open = (st?.gachas || []); console.log(`\n/api/status: machines ${st?.machineStatus || '?'} · legendary ${st?.legendaryStatus || '?'} · elite ${st?.eliteStatus || '?'}${open.length ? `\n  ${open.map(g => `${g.code} ${g.isOpen === false || /closed|stopped/i.test(String(g.status)) ? '✗ closed' : '✓ open'}`).join(' · ')}` : ''}`); if (st?.machineStatus && st.machineStatus !== 'running') fail(`machines are ${st.machineStatus}`); }
catch (e) { console.log(`  (status endpoint: ${String(e?.message || e).slice(0, 120)})`); }
// 3) the key, if asked
if (flag('key')) { if (!G.GACHA.apiKey) fail('--key: COLLECTOR_CRYPT_API_KEY is not set'); else { try { const v = await G.api('GET', '/api/v1/machines'); console.log(`\n/api/v1/machines with the key: ${Array.isArray(v) ? v.length : Object.keys(v || {}).length} machine(s) · key accepted`); } catch (e) { fail(`the key was refused on /api/v1/machines (${String(e?.message || e).slice(0, 100)})`); } } }
// 4) a paper round for one coin
const coinKey = arg('coin');
if (coinKey) {
  const { listLaunches } = await import('../solana/dbc.mjs'); const md = await import('../solana/modes.mjs'); const all = listLaunches(); const l = all.find(x => String(x.symbol).toUpperCase() === coinKey.toUpperCase() || x.mint === coinKey || x.pool === coinKey); if (!l) { const recent = [...all].sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)).slice(0, 25).map(x => x.symbol); fail(`no coin ${coinKey} in the launch file (a symbol, mint or pool of one of the ${all.length} coins on file; Gacha coins: ${all.filter(x => x.mode === 'gacha').map(x => x.symbol).join(', ') || 'none yet'}). Recent symbols: ${recent.join(', ')}`); }
  else {
    const ps = md.readModeState()[l.pool] || {}; const dec = l.quoteDecimals || 9; const deps = {}; const wallet = arg('wallet'); if (wallet) { const { PublicKey } = await import('@solana/web3.js'); const pk = new PublicKey(wallet); deps.platform = () => ({ publicKey: pk }); deps.excluded = async () => new Set([l.creatorWallet, wallet]); }
    const lc = l.mode === 'gacha' ? l : { ...l, mode: 'gacha', gachaPack: arg('pack', l.gachaPack || G.GACHA.defaultPack), gachaTurbo: flag('turbo') };
    console.log(`\nPaper round for ${l.symbol} (${l.mode === 'gacha' ? 'a Gacha coin' : `a ${l.mode} coin, simulated as Gacha`}) · machine ${lc.gachaPack} · pot ${Number(ps.pendingRaw || 0) / 10 ** dec} ${l.quoteTicker}${ps.gacha?.usdcRaw ? ` + ${Number(ps.gacha.usdcRaw) / 1e6} USDC on hand` : ''}`);
    const prevLive = process.env.SOLANA_GACHA_LIVE; delete process.env.SOLANA_GACHA_LIVE; /* paper, whatever the environment says: this script never buys */
    try { const r = await G.runGachaRound(lc, BigInt(ps.pendingRaw || '0'), { deps, ps, log: m => console.log(m) }); console.log(`  → ${r.action}${r.reason ? ` · ${r.reason}` : ''}${r.potUsd !== undefined ? ` · pot ${fmt(r.potUsd)}` : ''}${r.price ? ` · pack ${fmt(r.price)}` : ''}${r.wouldPacks ? ` · would open ${r.wouldPacks} pack(s)` : ''}`); if (r.action === 'no-holders') fail('no eligible holders'); }
    catch (e) { fail(`paper round: ${String(e?.message || e).slice(0, 200)}`); }
    finally { if (prevLive !== undefined) process.env.SOLANA_GACHA_LIVE = prevLive; }
  }
}
console.log(bad ? `\n${bad} problem(s)` : '\n✅ the Gacha API answers and the machines are open; SOLANA_GACHA_LIVE=1 on the server makes the keeper buy');
process.exit(bad ? 1 : 0);
