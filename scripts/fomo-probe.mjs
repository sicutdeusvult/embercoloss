// 👀 fomode: which request shape FOMO's API accepts. Tries the leaderboard URL with a few header sets, from THIS machine, and prints the
// status and the start of the body for each, so the right FOMO_HEADERS can be set without guessing. Read-only, nothing is written.
//   npm run fomo:probe
//   FOMO_HEADERS='{"authorization":"Bearer …"}' npm run fomo:probe      (PowerShell: $env:FOMO_HEADERS='{"authorization":"Bearer …"}')
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const F = await import('../solana/fomo.mjs');
const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const sets = [
  ['bare node fetch (what ui.50 sent)', { accept: 'application/json', 'user-agent': 'ember-curve/1.0 (+https://embercurve.fun)' }],
  ['no headers at all', {}],
  ['browser user-agent only', { 'user-agent': chrome, accept: 'application/json, text/plain, */*' }],
  ['browser + origin + referer (fomo.family)', { 'user-agent': chrome, accept: 'application/json, text/plain, */*', origin: 'https://fomo.family', referer: 'https://fomo.family/' }],
  ['full front-end shape, no bearer (fomoHeadersSync(), incl. FOMO_HEADERS)', F.fomoHeadersSync()],
];
const A = await import('../solana/fomo-auth.mjs'); const info = A.fomoSessionInfo();
if (info.configured) { try { sets.push(['front-end shape + Privy session bearer (fomo-auth.mjs)', await F.fomoHeaders()]); } catch (e) { console.log(`session on file but the bearer could not be renewed: ${String(e?.message || e)}\n`); } } else console.log('no FOMO session configured (FOMO_PRIVY_REFRESH_TOKEN): the bearer set is skipped. See npm run fomo:session.\n');
console.log(`GET ${F.FOMO_URL}\n`);
for (const [label, headers] of sets) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 15_000);
  try { const res = await fetch(F.FOMO_URL, { headers, signal: ac.signal }); const text = await res.text(); let n = 0; try { n = F.flattenLeaderboard(JSON.parse(text)).length; } catch {}
    console.log(`${res.ok ? '✅' : '❌'} ${String(res.status).padEnd(4)} ${label}${n ? ` · ${n} traders parsed` : ''}\n     server: ${res.headers.get('server') || '-'} · cf-ray: ${res.headers.get('cf-ray') || '-'} · content-type: ${res.headers.get('content-type') || '-'}\n     body: ${text.replace(/\s+/g, ' ').slice(0, 160)}`); }
  catch (e) { console.log(`❌ ERR  ${label}\n     ${String(e?.message || e).slice(0, 160)}`); }
  finally { clearTimeout(t); }
}
console.log('\nThe API answers signed-in users only (431 `unauthorized` otherwise): the bearer set is the one that must pass. Seed the session with npm run fomo:session -- --refresh <token> --access <token>; anything else the front end sends can go in FOMO_HEADERS (JSON).');
