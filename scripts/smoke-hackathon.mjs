// Read-only acceptance check for the combined fixture launcher. Localhost only.
import assert from 'node:assert/strict';
const base = new URL(process.env.SMOKE_BASE_URL || 'http://127.0.0.1:4173');
assert.ok(base.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname) && !base.username && !base.password,'Loopback demo only');
async function read(path){const r=await fetch(new URL(path,base),{redirect:'error',signal:AbortSignal.timeout(20000)});assert.equal(r.status,200,path);return r.json();}
const health=await read('/healthz');assert.equal(health.demo,true);assert.equal(health.keeper,false);
const parity=await read('/api/solana/parity');assert.equal(parity.live,true);assert.equal(parity.attribution?.fixture,true);assert.equal(parity.rows?.length,6);
const basis=await read('/api/solana/basis');assert.equal(basis.live,true);assert.equal(basis.source?.fixture,true);assert.equal(basis.rows?.length,9);
console.log('PASS: combined local demo health and fixture labeling (six Parity tokens, nine Basis markets).');
