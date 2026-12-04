// Copy the production state files to this machine so the real site can run locally in read-only mode.
//   SOLANA_ADMIN_TOKEN=… node scripts/pull-state.mjs https://embercurve.fun      (or:  npm run pull-state -- https://embercurve.fun)
import fs from 'node:fs'; import path from 'node:path';
import { loadProjectEnv } from './load-env.mjs';
loadProjectEnv(['.env.deploy', '.env']);
const base = (process.argv[2] || '').replace(/\/+$/, ''); const token = String(process.env.SOLANA_ADMIN_TOKEN || process.env.SOLANA_KEEPER_TOKEN || '').trim();
if (!base || !token) { console.error('usage: SOLANA_ADMIN_TOKEN=… node scripts/pull-state.mjs https://your-site   (token must match the server)'); process.exit(1); }
const r = await fetch(`${base}/api/solana/admin/export`, { headers: { 'x-admin-token': token } }); if (!r.ok) { console.error(`export failed: HTTP ${r.status} ${await r.text()}`); process.exit(1); }
const j = await r.json(); const dataDir = path.dirname(path.resolve(process.env.SOLANA_LAUNCHES_FILE || '.data/solana-launches.json')); fs.mkdirSync(dataDir, { recursive: true });
for (const [name, content] of Object.entries(j.files)) { const target = name === 'deployment.solana-mainnet.json' ? path.resolve(process.env.SOLANA_QUOTES_FILE || path.join(dataDir, name)) : path.join(dataDir, name); fs.writeFileSync(target, JSON.stringify(content)); console.log(`  ✅ ${name} → ${target} (${(fs.statSync(target).size / 1024).toFixed(0)} KB)`); }
console.log(`\nPulled ${Object.keys(j.files).length} file(s) from ${base} (release ${j.release}). Start with SOLANA_READ_ONLY=1.`);
