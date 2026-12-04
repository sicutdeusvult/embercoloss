// 💳 PayBox smoke test (ui.205): is the key good, and who does a handle resolve to? Read-only; nothing is sent.
//   npm run paybox:smoke                     resolves @moonpay (always on PayBox) as a connectivity check
//   npm run paybox:smoke -- handle1 handle2  resolves your handles (e.g. the ones your X Money coins pay)
// A `found: false` is NOT an error: that handle has not opened PayBox + connected X + turned on "Let people pay me" yet,
// and its X Money balance simply waits, booked. A 401 means the key: PAYBOX_API_KEY must be an API key from
// app.paybox.sh → Clients (pbx_live_…) on the account you want Ember to resolve through.
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const { payboxConfigured, resolveHandle } = await import('../solana/paybox.mjs');
const XM = await import('../solana/xmoney.mjs');

if (!payboxConfigured()) { console.error('PAYBOX_API_KEY is not set. Create one at app.paybox.sh → Clients and put it in .env.deploy.'); process.exit(1); }
const args = process.argv.slice(2).filter(a => !a.startsWith('--')).map(h => h.replace(/^@+/, ''));
const handles = args.length ? args : ['moonpay'];
console.log(`PayBox MCP: ${process.env.PAYBOX_MCP_URL || 'https://api.paybox.sh/mcp'} · key ${String(process.env.PAYBOX_API_KEY).slice(0, 12)}…`);
console.log(`X Money module: ${XM.XMONEY.enabled ? 'OPEN' : 'closed'} · cut ${XM.XMONEY.cutBps / 100}% platform / ${100 - XM.XMONEY.cutBps / 100}% handle\n`);
let bad = 0;
for (const h of handles) {
  try {
    const r = await resolveHandle(h);
    if (r.found) console.log(`@${h.padEnd(16)} ✅ solana ${r.solana || '-'}${r.evm ? ` · evm ${r.evm}` : ''}`);
    else { console.log(`@${h.padEnd(16)} ⏳ not on PayBox yet (opt-in is off by default); its balance waits, booked`); }
  } catch (e) { bad++; console.error(`@${h.padEnd(16)} ✗ ${String(e?.message || e)}`); }
}
if (!bad) console.log('\nThe rail works: the keeper will pay due milestones on-chain each tick (or run: npm run xmoney:queue -- pay --go).');
process.exit(bad ? 1 : 0);
