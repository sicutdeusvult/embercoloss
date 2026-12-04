// 🎴 Gacha card inspector (ui.166): what Collector Crypt says about one pack, raw. Read-only apart from openPack, which for an already-opened
// memo returns the award again and never sends a second card (documented); on a pack that is not confirmed yet it says so and buys nothing.
//   npm run gacha:card -- --memo cc-1234…              GET /api/pack/status for the memo, raw, plus how Ember reads it
//   npm run gacha:card -- --memo cc-1234… --open       + POST /api/openPack for the memo, raw (the award of an opened pack, or WAITING_FOR_WEBHOOK / SEND_PENDING)
//   npm run gacha:card -- --coin PIKAPOT               every card of that coin in this machine's state file that is still incomplete (no mint, name or rarity)
// Exit 0 when the API answers, 1 otherwise. Nothing here spends money or signs anything.
import fs from 'node:fs';
try { const { loadEnvFile } = await import('node:process'); for (const f of ['.env.deploy', '.env']) if (fs.existsSync(f)) { loadEnvFile(f); break; } } catch {}
const arg = (k, d = '') => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? String(process.argv[i + 1] ?? '') : d; }; const flag = k => process.argv.includes(`--${k}`);
const G = await import('../solana/gacha.mjs');
const show = (label, v) => console.log(`\n${label}\n${JSON.stringify(v, null, 2).split('\n').map(x => `  ${x}`).join('\n')}`);
let bad = 0;
const memo = arg('memo'); const coin = arg('coin');
if (!memo && !coin) { console.log('usage: npm run gacha:card -- --memo <memo> [--open] | --coin <symbol>'); process.exit(1); }
console.log(`Gacha card · ${G.GACHA.url} · key ${G.GACHA.apiKey ? 'set' : 'not set'}`);
if (memo) {
  let status = null, open = null;
  try { status = await G.api('GET', `/api/pack/status?memo=${encodeURIComponent(memo)}`); show(`GET /api/pack/status?memo=${memo}`, status); } catch (e) { bad++; console.log(`  ✗ pack/status: ${String(e?.message || e).slice(0, 200)}`); }
  if (flag('open')) { try { open = await G.api('POST', '/api/openPack', { memo }); show('POST /api/openPack', open); } catch (e) { bad++; console.log(`  ✗ openPack: ${String(e?.message || e).slice(0, 200)}`); } }
  if (status || open) { const card = G.cardFromOpen(open || {}, status); show('How Ember reads it (cardFromOpen)', card); if (open && !G.hasCard(open)) console.log(`\n  ⏳ the answer carries no card yet (${open.code || 'no code'}): Ember waits and asks again on the next visit`); if (G.cardIncomplete(card)) console.log('\n  ⚠️ incomplete: the keeper re-reads it on its next visit (repairCards)'); }
}
if (coin) {
  const { listLaunchesAll } = await import('../solana/dbc.mjs'); const md = await import('../solana/modes.mjs'); const all = listLaunchesAll(); const l = all.find(x => String(x.symbol).toUpperCase() === coin.toUpperCase() || x.mint === coin || x.pool === coin);
  if (!l) { bad++; console.log(`  ✗ no coin ${coin} in the launch file (Gacha coins here: ${all.filter(x => x.mode === 'gacha').map(x => x.symbol).join(', ') || 'none'})`); }
  else { const g = (md.readModeState()[l.pool] || {}).gacha || {}; const cards = g.cards || []; const inc = cards.filter(G.cardIncomplete); console.log(`\n${l.symbol}: ${cards.length} card(s) on file, ${inc.length} incomplete, round ${g.round || 0}, ${(g.rounds || []).length} round row(s), ${(g.pendingMemos || []).length} pending memo(s)`); for (const c of inc) console.log(`  round ${c.round} · memo ${c.memo} · winner ${c.winner} · nft ${c.nft || '(none)'} · name ${JSON.stringify(c.name || '')} · rarity ${JSON.stringify(c.rarity || '')} · tier ${c.tier} · tries ${c.repairTries || 0}${c.lastError ? ` · ${c.lastError}` : ''}`); if (inc.length) console.log('\n  the keeper on the server re-reads these on its next visit; to see one now: npm run gacha:card -- --memo <memo> --open'); }
}
process.exit(bad ? 1 : 0);
