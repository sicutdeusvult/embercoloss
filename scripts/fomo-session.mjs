// 👀 fomode: Ember's FOMO session (a Privy login for a FOMO account made for Ember). Seeds it, renews it, and proves it against the API.
//   npm run fomo:session                                   status: is a session on file, whose, how long the access token has left
//   npm run fomo:session -- --refresh <refresh_token> [--access <access_token>]
//                                                          seed the session from a fomo.family login (DevTools → Network → auth.privy.io/api/v1/sessions:
//                                                          the response's refresh_token and privy_access_token), renew it once, fetch the leaderboard
//   npm run fomo:session -- --renew                        force a renewal now (rotates the refresh token on disk)
// On Render set FOMO_PRIVY_REFRESH_TOKEN (and optionally FOMO_PRIVY_ACCESS_TOKEN) in the environment: the server seeds itself at boot and keeps the
// rotated pair in .data/fomo-session.json from then on. Never paste tokens into a release zip.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
import { parseArgs } from './args.mjs';
const { opt, flag } = parseArgs(process.argv, ['refresh', 'access']);
const A = await import('../solana/fomo-auth.mjs'); const F = await import('../solana/fomo.mjs');
if (opt('refresh')) { process.env.FOMO_PRIVY_REFRESH_TOKEN = String(opt('refresh')); if (opt('access')) process.env.FOMO_PRIVY_ACCESS_TOKEN = String(opt('access')); A._resetFomoSession(); }
const info = A.fomoSessionInfo(); if (!info.configured) { console.log('no FOMO session. Sign in to fomo.family with the account made for Ember, open DevTools → Network, find the POST to auth.privy.io/api/v1/sessions (or reload the page to make one), copy refresh_token and privy_access_token from its response, then:\n  npm run fomo:session -- --refresh <refresh_token> --access <privy_access_token>'); process.exit(1); }
console.log(`session on file: ${info.file}\n  user ${info.user || '?'} · access token ${info.expiresIn > 0 ? `valid ${Math.floor(info.expiresIn / 60)} min more` : 'expired or missing'} · last renewed ${info.updatedAt ? new Date(info.updatedAt * 1000).toISOString() : 'never (seed)'}`);
if (opt('refresh') || flag('renew') || info.expiresIn <= 0) { try { const r = await A.refreshFomoSession(); console.log(`  renewed with Privy: access token valid until ${new Date(r.exp * 1000).toISOString()} · refresh token ${r.rotated ? 'ROTATED (the new one is on disk; the one you pasted is now retired)' : 'unchanged'} · user ${r.user}`); } catch (e) { console.log(`  ❌ ${String(e?.message || e)}`); process.exit(1); } }
try { const r = await F.fomoMembers({ force: true }); console.log(`  leaderboard: ${r.members.length} traders from ${r.source}${r.stale ? ' (STALE: ' + r.error + ')' : ''} · top: ${r.members.slice(0, 5).map(m => '@' + m.handleDisplay).join(', ')}`); if (r.stale) process.exit(1); console.log('\n✅ the session works. On Render: FOMO_PRIVY_REFRESH_TOKEN=<the refresh token now on disk, see the file above> and restart; the server keeps rotating it from there.'); }
catch (e) { console.log(`  ❌ ${String(e?.message || e)}`); process.exit(1); }
