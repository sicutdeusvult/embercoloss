import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { newState, classify, report, priceOracle, scanPass, coverage } from '../solana/emberwallet-core.mjs';
import { checkExpectations, auditCsv, resumeFullBackfill, auditExitCode, backfillDetails } from '../scripts/ember-wallet-audit.mjs';
import { W, E, ATA, SINCE, USDC, RWA, swap, rpcHistory } from './emberwallet-fixtures.mjs';
// A file URL pathname is not a native Windows path and leaves %20 etc. encoded.
const cli = fileURLToPath(new URL('../scripts/ember-wallet-audit.mjs', import.meta.url));
function assertStatus(result, expected) {
  assert.ifError(result.error);
  assert.equal(result.signal, null, `CLI terminated by ${result.signal}`);
  assert.equal(result.status, expected, result.stderr || result.stdout);
}
function fixture(input=USDC) {
  const s=newState({wallet:W,mint:E,since:SINCE});
  s.accounts=[ATA];s.addresses=[W,ATA];s.discoveryOk=true;
  for(const a of s.addresses)s.cursor[a]={backfilled:true,oldestAt:SINCE-10,newest:'buy',head:null,headCheckedAt:SINCE+4*86400};
  const tx=swap({input,burnAll:true,at:SINCE+10});s.entries.buy={at:tx.blockTime,...classify(tx,new Set([ATA]),s)};
  return s;
}
function run(args,state=fixture()) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ember-cli-test-')),file=path.join(dir,'audit.json');
  try {fs.writeFileSync(file,JSON.stringify(state));return spawnSync(process.execPath,[cli,'--no-scan','--file',file,...args],{encoding:'utf8',timeout:10000});}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test('CLI JSON is clean stdout and fills exactly September 9–28 inclusive',()=>{
  const r=run(['--through','2026-09-28','--json']);assertStatus(r,0);
  const v=JSON.parse(r.stdout);assert.equal(v.days.length,20);assert.equal(v.days[0].day,'2026-09-28');assert.equal(v.days.at(-1).day,'2026-09-09');assert.equal(v.timezone,'UTC');assert.equal(v.validation.attemptedLiveReads,false);
});
test('CLI CSV keeps canonical raw columns and one total row',()=>{
  const r=run(['--through','2026-09-28','--csv']);assertStatus(r,0);
  const lines=r.stdout.trim().split('\n');assert.equal(lines.length,22);assert.match(lines[0],/bought_raw/);assert.match(lines.at(-1),/^TOTAL,/);
  const n=lines[0].split(',').length;assert.ok(lines.every(l=>l.split(',').length===n));
});
test('strict mode passes a covered, closed fixture range but not a missing USD price',()=>{
  assertStatus(run(['--through','2026-09-10','--json','--strict']),0);
  const r=run(['--through','2026-09-10','--json','--strict'],fixture(RWA));assertStatus(r,2);assert.equal(JSON.parse(r.stdout).totals.unpricedBuys,1);
});
test('strict mode fails unknown coverage instead of accepting partial zero rows',()=>{
  const s=fixture();s.discoveryOk=false;const r=run(['--through','2026-09-10','--strict','--json'],s);assertStatus(r,2);assert.equal(JSON.parse(r.stdout).validation.rangeCovered,false);
});
test('legacy state and conflicting date flags fail explicitly',()=>{
  // Exit code 1 alone could also be a broken launcher: require the CLI's own errors.
  const s=fixture();s.schemaVersion=1;const legacy=run(['--json'],s);
  assertStatus(legacy,1);assert.match(legacy.stderr,/ember-wallet-audit: not a v2 audit file/);
  const dates=run(['--through','2026-09-28','--until','2026-09-29','--json']);
  assertStatus(dates,1);assert.match(dates.stderr,/ember-wallet-audit: use --through OR --until/);
});
test('public signature expectations compare exact raw buys, burns, inputs and UTC day',()=>{
  const s=fixture(),e=s.entries.buy;
  assert.equal(checkExpectations([{signature:'buy',day:'2026-09-09',boughtRaw:e.boughtRaw,burnedRaw:e.burnedRaw,spentRaw:{[USDC]:e.spentAll[0].raw}}],s.entries)[0].passed,true);
  assert.equal(checkExpectations([{signature:'buy',burnedRaw:'999'}],s.entries)[0].passed,false);
  assert.equal(checkExpectations([{signature:'not-found'}],s.entries)[0].passed,false);
});
test('help and offline inspection do not need the Solana SDK',()=>{
  const r=spawnSync(process.execPath,[cli,'--help'],{encoding:'utf8',timeout:10000});assertStatus(r,0);assert.match(r.stdout,/No --reset/);
  const csv=auditCsv(report(fixture(),priceOracle(),{until:SINCE+86400,now:SINCE+86401}));assert.match(csv,/12345000001/);
});
test('CSV replay from a saved report preserves historical USD exactly without RPC or repricing',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ember-report-'));
  try{
    const r=report(fixture(),priceOracle(),{until:SINCE+86400,now:SINCE+86401});r.days[0].boughtUsd=4321.99;r.totals.boughtUsd=4321.99;
    const file=path.join(dir,'report.json');fs.writeFileSync(file,JSON.stringify(r));
    const out=spawnSync(process.execPath,[cli,'--from-report',file,'--csv'],{encoding:'utf8',timeout:10000});
    assertStatus(out,0);assert.equal(out.stdout,auditCsv(r));assert.match(out.stdout,/4321.99/);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

// Explicit Windows parsing exercises path conversion even on a Linux CI runner.
// These checks do not substitute for running the full suite on an actual Windows host.
test('CLI entrypoint is an existing native filesystem path',()=>{
  assert.equal(typeof cli,'string');
  assert.equal(cli,path.join(path.dirname(fileURLToPath(import.meta.url)),'..','scripts','ember-wallet-audit.mjs'));
  assert.ok(path.isAbsolute(cli));
  assert.ok(fs.statSync(cli).isFile());
});
test('Windows CLI paths keep one drive letter and decode directory names',()=>{
  const url=new URL('file:///C:/Users/akanb/Desktop/EMBER/scripts/ember-wallet-audit.mjs');
  const expected=String.raw`C:\Users\akanb\Desktop\EMBER\scripts\ember-wallet-audit.mjs`;
  assert.equal(fileURLToPath(url,{windows:true}),expected);
  // Reproduce the drive-duplication mechanism without invoking Windows processes.
  assert.equal(path.win32.resolve(String.raw`C:\Users\akanb\Desktop\EMBER`,url.pathname),`C:\\${expected}`);
  const encoded=new URL('file:///C:/EMBER%20audit%20%23%20%25%20%E6%9D%B1%E4%BA%AC/scripts/ember-wallet-audit.mjs');
  assert.equal(fileURLToPath(encoded,{windows:true}),String.raw`C:\EMBER audit # % 東京\scripts\ember-wallet-audit.mjs`);
});
test('Windows UNC CLI paths preserve the server and share',()=>{
  const url=new URL('file://nas/ember%20share/scripts/ember-wallet-audit.mjs');
  assert.equal(fileURLToPath(url,{windows:true}),String.raw`\\nas\ember share\scripts\ember-wallet-audit.mjs`);
});

// Full-backfill recovery tests use the REAL existing scanPass with mocked RPC data.
// They are not a test of the Helius service, production history, or a native Windows host.
function incompleteState() {
  const s=newState({wallet:W,mint:E,since:SINCE});
  s.accounts=[ATA];s.addresses=[W,ATA];s.discoveryOk=true;return s;
}
function retryFixture(failures=2, options={}) {
  const s=incompleteState(), rows=[{signature:'buy',blockTime:SINCE+10},{signature:'old',blockTime:SINCE-1}];
  const rpc=rpcHistory(rows,{buy:swap({signature:'buy',at:SINCE+10,burnAll:true})},{fail:new Map([['buy',failures]])});
  let tick=(SINCE+21*86400)*1000;
  const calls=[],waits=[],logs=[];
  const tracker={load:()=>s,async refresh(opts){calls.push(opts);return scanPass(s,{...rpc,...opts,now:()=>tick,maxSteps:200,...options});}};
  const driver={now:()=>tick,wait:async ms=>{waits.push(ms);tick+=ms;},log:s=>logs.push(s),retryMs:1,maxRuntimeMs:60000};
  return {s,rpc,tracker,driver,calls,waits,logs};
}
test('reproduce: one old full scanPass returns partial when its pages are blocked by RPC nulls',async()=>{
  const f=retryFixture();await scanPass(f.s,{...f.rpc,full:true});
  assert.equal(coverage(f.s).historyComplete,false);
  assert.equal(coverage(f.s).complete,false);assert.ok(f.s.pending.buy);
  assert.equal(f.s.entries.buy,undefined);assert.notEqual(f.s.cursor[W].before,'old');
});
test('full backfill automatically resumes a blocked pass and counts a recovered buy/burn once',async()=>{
  const f=retryFixture();const result=await resumeFullBackfill(f.tracker,f.driver);
  assert.equal(result.reason,'retrieval-complete');assert.equal(result.passes,2);
  assert.ok(f.calls.every(o=>o.full===false&&o.budgetMs<=45000));
  assert.equal(coverage(f.s).complete,true);assert.deepEqual(f.s.pending,{});
  const r=report(f.s,priceOracle(),{until:SINCE+86400,now:SINCE+21*86400});
  assert.equal(r.totals.buys,1);assert.equal(r.totals.burns,1);
  assert.equal(r.totals.boughtRaw,'12345000001');assert.equal(r.totals.burnedRaw,'12345000001');
  assert.ok(f.waits[0]>0);assert.match(f.logs.join('\n'),/history partial/);
});
test('full backfill resumes serialized pending state without deleting previous entries',async()=>{
  const f=retryFixture();await scanPass(f.s,{...f.rpc,full:true});
  const restored=JSON.parse(JSON.stringify(f.s));restored.entries.existing={at:SINCE+1,skip:'no EMBER movement'};
  const tracker={load:()=>restored,refresh:opts=>scanPass(restored,{...f.rpc,...opts})};
  const result=await resumeFullBackfill(tracker,{retryMs:0});
  assert.equal(result.reason,'retrieval-complete');assert.ok(restored.entries.existing);
  assert.ok(restored.entries.buy);assert.equal(Object.keys(restored.entries).length,3);
});
test('permanently unavailable transaction stops after bounded retries and remains pending',async()=>{
  const f=retryFixture(Infinity);const result=await resumeFullBackfill(f.tracker,{...f.driver,maxStalledPasses:3});
  assert.equal(result.reason,'persistent-pending');assert.equal(result.passes,3);
  assert.ok(f.s.pending.buy);assert.equal(f.s.entries.buy,undefined);
  assert.equal(coverage(f.s).complete,false);assert.notEqual(f.s.cursor[W].before,'old');
  assert.equal(result.pendingExamples[0].signature,'buy');assert.ok(result.pendingExamples[0].attempts>=3);
  assert.ok(f.waits[1]>=f.waits[0]);
});
test('new head activity cannot conceal a permanently unresolved historical transaction',async()=>{
  const f=retryFixture(Infinity),refresh=f.tracker.refresh;
  f.tracker.refresh=async opts=>{const s=await refresh(opts);f.s.entries[`new-head-${f.calls.length}`]={at:SINCE+100,skip:'no EMBER movement'};return s;};
  const result=await resumeFullBackfill(f.tracker,{...f.driver,maxStalledPasses:3});
  assert.equal(result.reason,'persistent-pending');assert.equal(result.passes,3);assert.ok(f.s.pending.buy);
});
test('empty history is not forced complete: non-archival source stops as no-progress',async()=>{
  const s=incompleteState(),tracker={load:()=>s,refresh:opts=>scanPass(s,{...opts,fetchSignatures:async()=>[],fetchTransactions:async()=>[]})};
  const result=await resumeFullBackfill(tracker,{retryMs:0,maxStalledPasses:2});
  assert.equal(result.reason,'no-progress');assert.ok(result.passes<=3);assert.equal(coverage(s).historyComplete,false);
  assert.match(s.lastError,/confirm archival retention/);assert.ok(result.sources.every(c=>c.historyComplete===false));
});
test('elapsed session limit bounds continuing activity without pretending it is full history',async()=>{
  const s=incompleteState();let tick=0,n=0;const seen=[];
  const tracker={load:()=>s,async refresh(opts){seen.push(opts);tick+=1000;s.entries[`e${++n}`]={at:SINCE+1,skip:'fixture'};}};
  const result=await resumeFullBackfill(tracker,{now:()=>tick,wait:async()=>{},maxRuntimeMs:2500,budgetMs:45000,retryMs:0});
  assert.equal(result.reason,'time-limit');assert.equal(result.passes,2);
  assert.equal(seen[0].budgetMs,2500);assert.equal(seen[1].budgetMs,1500);assert.equal(coverage(s).historyComplete,false);
});
test('an already-aborted full run does not issue an RPC pass',async()=>{
  const f=retryFixture(),controller=new AbortController();controller.abort();
  const result=await resumeFullBackfill(f.tracker,{...f.driver,signal:controller.signal});
  assert.equal(result.reason,'interrupted');assert.equal(result.passes,0);assert.equal(f.calls.length,0);
});
test('an interrupt after a bounded pass preserves pending state for resumption',async()=>{
  const f=retryFixture(Infinity),controller=new AbortController(),refresh=f.tracker.refresh;
  f.tracker.refresh=async opts=>{await refresh(opts);controller.abort();};
  const result=await resumeFullBackfill(f.tracker,{...f.driver,signal:controller.signal});
  assert.equal(result.reason,'interrupted');assert.equal(result.passes,1);assert.ok(f.s.pending.buy);
});
test('accounting review cases finish retrieval without endlessly rescanning parsed history',async()=>{
  const s=fixture();s.entries.buy.review=['ambiguous exchange'];let calls=0;
  const result=await resumeFullBackfill({load:()=>s,refresh:async()=>{calls++;}},{retryMs:0});
  assert.equal(result.reason,'retrieval-complete-review-required');assert.equal(calls,1);assert.equal(coverage(s).complete,false);
});
test('full run exits 2 for partial data without requiring --strict; prices remain independent',()=>{
  const v={complete:false,lastError:'',validation:{rangeCovered:false,closedDays:false,usdComplete:false,expectedTransactionsPass:true},backfill:{reason:'persistent-pending'}};
  assert.equal(auditExitCode(v,{full:true}),2);
  v.complete=true;v.validation.rangeCovered=true;v.backfill.reason='retrieval-complete';
  assert.equal(auditExitCode(v,{full:true}),0);assert.equal(auditExitCode(v,{full:true,strict:true}),2);
  assert.equal(auditExitCode(v,{unavailable:true}),2);v.backfill.reason='interrupted';assert.equal(auditExitCode(v,{full:true}),130);
});
test('pending diagnostics redact URLs and credentials, and expose only a bounded example list',()=>{
  const s=incompleteState();
  for(let i=0;i<30;i++)s.pending[`sig${i}`]={at:SINCE,attempts:3,error:'failed https://rpc.example/private?api-key=SECRET'};
  const d=backfillDetails(s);assert.equal(d.pendingExamples.length,20);
  assert.ok(!JSON.stringify(d).includes('SECRET'));assert.ok(!JSON.stringify(d).includes('rpc.example'));
});
test('driver options are validated before importing a Solana SDK',()=>{
  const result=spawnSync(process.execPath,[cli,'--full','--max-runtime-ms=-1','--json'],{encoding:'utf8',timeout:10000});
  assertStatus(result,1);assert.match(result.stderr,/--max-runtime-ms must be an integer of at least 1000/);
  const noFull=run(['--retry-ms','100','--json']);assertStatus(noFull,1);assert.match(noFull.stderr,/options require --full/);
});
test('no full-backfill result changes missing historical prices into zero-dollar buys',async()=>{
  const s=fixture(RWA),tracker={load:()=>s,refresh:async()=>{}};
  const result=await resumeFullBackfill(tracker,{retryMs:0});assert.equal(result.reason,'retrieval-complete');
  const v=report(s,priceOracle(),{until:SINCE+86400,now:SINCE+2*86400});
  assert.equal(v.totals.buys,1);assert.equal(v.totals.unpricedBuys,1);assert.equal(v.totals.boughtUsdComplete,false);
});
