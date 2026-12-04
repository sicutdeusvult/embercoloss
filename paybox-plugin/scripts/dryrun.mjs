#!/usr/bin/env node
// The mainnet dry run: drives dist/plugin.mjs over stdio against a LIVE Ember (EMBER_API: your local `node server.mjs` with the
// production .env, or https://embercurve.fun once ui.321 is deployed) and, for each reference token, researches it, quotes it, has
// the plugin build the BUY, the SELL, the SEND and a SWAP as PayBox would receive them, and SIMULATES every transaction on mainnet
// through your RPC with signature checks off: no key, no signature, nothing is sent. A buy is simulated for --sender (your own PayBox
// wallet address, which must hold a little SOL); a sell and a send are simulated from the token's largest ordinary holder, so they
// prove the path even when your wallet holds none of the token. Exit 1 on the first failure, with the simulation logs.
//
//   SOLANA_RPC_URL=https://... EMBER_API=http://localhost:4321 node scripts/dryrun.mjs --sender <yourPayBoxWallet> [--amount 0.01] [--mints a,b,c]
import { spawn } from "node:child_process";
import { Connection, PublicKey, VersionedTransaction } from "@solana/web3.js";
const args = process.argv.slice(2); const val = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const EMBER_API = process.env.EMBER_API || "http://localhost:4321"; const RPC = process.env.SOLANA_RPC_URL || process.env.RPC_URL || "";
const SENDER = val("--sender", ""); const AMOUNT = val("--amount", "0.01");
const MINTS = (val("--mints", "") || "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn,4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R,6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx,Ai66LHZG9MCzg1WKdawwqduVAXpNDUuV8M3uyq5ppump,C5xph2yL6gMdxmuLGxJBkGpmuDFfyi5fqkBNhvL6pump,oreoU2P8bN6jkk3jbaiVxYnG1dCXcYxwhwyK9jSybcp").split(",").map((s) => s.trim()).filter(Boolean);
if (!RPC) { console.error("SOLANA_RPC_URL is needed (the same endpoint the server uses): the dry run simulates every transaction through it"); process.exit(2); }
if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(SENDER)) { console.error("--sender <your PayBox wallet address> is needed: buys are simulated for it (it should hold a little SOL)"); process.exit(2); }
const conn = new Connection(RPC, "confirmed");
const TOKEN = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"), TOKEN22 = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"), ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

// ---- the plugin over stdio, as PayBox drives it
const child = spawn(process.execPath, ["dist/plugin.mjs"], { env: { ...process.env, EMBER_API, EMBER_TIMEOUT_MS: process.env.EMBER_TIMEOUT_MS || "6000" }, stdio: ["pipe", "pipe", "pipe"] }); /* 6 s, as the published plugin has it: a read that is too slow here is too slow for PayBox */
let buf = ""; const waiters = new Map(); let seq = 0; const stderr = []; let done = false;
child.stdout.on("data", (d) => { buf += d.toString("utf8"); let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; let j; try { j = JSON.parse(line); } catch { fail(`stdout is not JSON: ${line.slice(0, 120)}`); } if (j.id !== undefined && waiters.has(j.id)) { const w = waiters.get(j.id); waiters.delete(j.id); w(j); } } });
child.stderr.on("data", (d) => stderr.push(d.toString("utf8")));
child.on("exit", (code) => { if (!done) fail(`the plugin exited early (${code}) ${stderr.join("").slice(0, 400)}`); });
const fail = (m) => { console.error(`\nDRY RUN FAILED: ${m}`); try { child.kill(); } catch {} process.exit(1); };
const CLAIM = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "dryrun", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} }; /* PayBox's modern opening (MCP 2026-07-28): no initialize, every request carries the claim */
const send = (method, params) => new Promise((resolve) => { const id = ++seq; const msg = { jsonrpc: "2.0", id, method, params: { ...params, _meta: CLAIM } }; waiters.set(id, resolve); setTimeout(() => { if (waiters.has(id)) fail(`${method} took over 20 s`); }, 20_000); child.stdin.write(JSON.stringify(msg) + "\n"); });
const call = async (name, a) => { const r = await send("tools/call", { name, arguments: a }); if (r.error) fail(`${name}: ${JSON.stringify(r.error).slice(0, 300)}`); if (r.result?.resultType !== "complete") fail(`${name}: resultType must be complete (MCP 2026-07-28), got ${r.result?.resultType}`); return r.result; };
const ok = (c, m) => { if (!c) fail(m); console.log(`  ✅ ${m}`); };
const warn = (m) => console.log(`  ⚠️  ${m}`);
const proposalOf = (r, what) => { if (r.isError) fail(`${what}: ${r.content?.[0]?.text}`); const pr = r.structuredContent?.["io.paybox/transactionProposal"]; if (!pr?.transaction?.transactionBase64) fail(`${what}: no transaction proposal in the result`); const bytes = Buffer.from(pr.transaction.transactionBase64, "base64").length; if (bytes > 1232) fail(`${what}: ${bytes} bytes, over PayBox's 1,232-byte cap`); return pr.transaction.transactionBase64; };
const bytesOf = (b64) => Buffer.from(b64, "base64").length;

// ---- simulation: the unsigned transaction as PayBox would see it, with a fresh blockhash and no signature check
async function simulate(b64, what) {
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  const r = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "processed" });
  const err = r.value.err; const logs = r.value.logs || [];
  if (err) { const text = JSON.stringify(err); const all = text + " " + logs.join(" "); const soft = /insufficient|InsufficientFunds|custom program error: 0x1\b|"Custom":1\b|0x1788|"Custom":6024|debit an account but found no record/i.test(all); const slip = /0x1771|"Custom":6001|SlippageToleranceExceeded/i.test(all); return { ok: false, soft, slip, err: text + (slip ? " (Jupiter: slippage exceeded; the quote moved between the build and the simulation)" : soft ? " (the wallet cannot cover it)" : ""), logs, units: r.value.unitsConsumed }; }
  return { ok: true, err: null, logs, units: r.value.unitsConsumed };
}
/** The largest ordinary holder of a mint: an on-curve owner whose token account is its ATA (not a pool vault, not a PDA). */
async function bigHolder(mint, program) {
  const pk = new PublicKey(mint); const largest = await conn.getTokenLargestAccounts(pk);
  for (const v of largest.value) {
    const info = await conn.getParsedAccountInfo(v.address); const owner = info.value?.data?.parsed?.info?.owner; if (!owner) continue;
    const o = new PublicKey(owner); if (!PublicKey.isOnCurve(o.toBytes())) continue;
    const [ata] = PublicKey.findProgramAddressSync([o.toBuffer(), program.toBuffer(), pk.toBuffer()], ATA_PROGRAM); if (!ata.equals(v.address)) continue;
    return { owner, amount: info.value.data.parsed.info.tokenAmount.uiAmountString };
  }
  return null;
}

const first = await send("tools/list", {}); const info = first.result?._meta?.["io.modelcontextprotocol/serverInfo"];
ok(info?.version && first.result?.resultType === "complete", `plugin ${info?.name} ${info?.version} over stdio, MCP 2026-07-28 (${first.result?.tools?.length} tools)`);
const pg = await call("ember_ping", {}); ok(pg.structuredContent?.ok === true, `Ember answers at ${EMBER_API} (agent API v${pg.structuredContent.version})`);
if (String(pg.structuredContent.version) < "2") fail("this Ember does not have the any-token agent API yet (ui.321): point EMBER_API at a server that does");
const solBal = await conn.getBalance(new PublicKey(SENDER)); ok(solBal > 0, `${SENDER} holds ${(solBal / 1e9).toFixed(4)} SOL on mainnet (buys are simulated for it)`);
let failures = 0, soft = 0;
/** A read that may fail on a live server is reported in words, never crashes the run; `view` only runs when the tool answered. */
const read = async (name, args, view) => { const t0 = Date.now(); const r = await call(name, args); const ms = Date.now() - t0; if (r.isError || !r.structuredContent) { failures++; warn(`${name} (${ms} ms): ${r.content?.[0]?.text?.slice(0, 300) || "no answer"}`); return null; } ok(true, `${name} (${ms} ms): ${view(r.structuredContent)}`); return r.structuredContent; };
await read("ember_wallet", { address: SENDER }, (w) => `${w.sol.amount.toFixed(4)} SOL, ${w.tokens.length} tokens (${w.tokens.slice(0, 6).map((t) => `${t.amount} ${t.symbol}`).join(", ")}${w.tokens.length > 6 ? ", …" : ""}), about $${Math.round(w.totalUsd)}`);
const hist = await read("ember_history", { address: SENDER, limit: 5 }, (h) => `${h.rows.length} recent transactions (${h.rows.map((r) => r.kind).join(", ") || "none"})`);
if (hist && hist.rows.length === 0) { const mine = await conn.getSignaturesForAddress(new PublicKey(SENDER), { limit: 5 }).catch(() => null); if (mine && mine.length) { soft++; warn(`your RPC lists ${mine.length} recent signatures for ${SENDER.slice(0, 6)}… while Ember's history read found none: the server's RPC pool answered getSignaturesForAddress from an endpoint without history (check SOLANA_RPC_URL / SOLANA_RPC_URLS roles), or the read hit its bound`); } }
await read("ember_receive", { address: SENDER, token: "USDC" }, (r) => r.solanaPay);

for (const mint of MINTS) {
  console.log(`\n== ${mint}`);
  const t0 = Date.now(); const sheet = await call("ember_token", { token: mint }); if (sheet.isError || !sheet.structuredContent) { warn(`ember_token (${Date.now() - t0} ms): ${sheet.content?.[0]?.text?.slice(0, 300)}`); failures++; continue; }
  const t = sheet.structuredContent.token, m = sheet.structuredContent.market; const program = t.program === "token2022" ? TOKEN22 : TOKEN;
  ok(true, `${t.symbol} (${t.name}) · ${t.program}${sheet.structuredContent.chain?.extensions?.length ? ` [${sheet.structuredContent.chain.extensions.join(", ")}]` : ""}${sheet.structuredContent.chain?.transferFeeBps ? ` · transfer fee ${sheet.structuredContent.chain.transferFeeBps / 100}%` : ""} · ${t.decimals} dp · $${m.priceUsd} · liq $${Math.round(m.liquidityUsd).toLocaleString("en-US")} · ${Date.now() - t0} ms · ${sheet.structuredContent.warnings.length} warning(s)${sheet.structuredContent.warnings.length ? `: ${sheet.structuredContent.warnings.join(" | ").slice(0, 240)}` : ""}`);
  const q = await call("ember_quote", { coin: mint, side: "buy", amount: AMOUNT, pay_with: "SOL" }); if (q.isError || !q.structuredContent) { warn(`quote: ${q.content?.[0]?.text?.slice(0, 300)}`); failures++; continue; }
  ok(true, `quote: ${AMOUNT} SOL buys ${q.structuredContent.quote.amountOut} ${t.symbol} on ${q.structuredContent.venue}${q.structuredContent.quote.route ? ` via ${q.structuredContent.quote.route.join(" → ")}` : ""}`);
  // BUY for the user's wallet
  const buy = await call("ember_buy", { sender: SENDER, coin: mint, amount: AMOUNT, pay_with: "SOL" }); if (buy.isError) { warn(`ember_buy: ${buy.content[0].text.slice(0, 200)}`); failures++; }
  else { const b64 = proposalOf(buy, "ember_buy"); const sim = await simulate(b64, "buy"); if (sim.ok) ok(true, `BUY simulated for ${SENDER.slice(0, 6)}…: ${AMOUNT} SOL → ${buy.structuredContent.quote.amountOut} ${t.symbol} via ${(buy.structuredContent.quote.route || []).join(" → ")} (${bytesOf(b64)} bytes, ${sim.units} CU${buy.structuredContent.quote.platformFeeBps ? `, fee ${buy.structuredContent.quote.platformFeeBps} bps` : ""})`); else if (sim.soft) { soft++; warn(`BUY built, simulation says the wallet cannot afford it (${sim.err}); top up ${SENDER.slice(0, 6)}… or lower --amount`); } else if (sim.slip) { soft++; warn(`BUY built; the simulation hit slippage (the price moved while we looked): ${sim.err}`); } else { failures++; warn(`BUY simulation failed: ${sim.err}\n${sim.logs.slice(-6).join("\n")}`); } }
  // SELL and SEND from a real holder
  const h = await bigHolder(mint, program).catch(() => null);
  if (!h) warn("no ordinary holder found to simulate a sell from (only pools or program accounts hold it)");
  else {
    const sellAmt = Number(Math.min(Math.max(Number(h.amount) / 1000, 10 ** -Math.min(6, t.decimals)), 1000).toFixed(Math.min(6, t.decimals))).toString(); /* a thousandth of the holder's stack, at most 1,000 units: enough to prove the route, small enough to clear slippage */
    const sell = await call("ember_sell", { sender: h.owner, coin: mint, amount: sellAmt }); if (sell.isError) { warn(`ember_sell: ${sell.content[0].text.slice(0, 200)}`); failures++; }
    else { const sim = await simulate(proposalOf(sell, "ember_sell"), "sell"); if (sim.ok) ok(true, `SELL simulated from holder ${h.owner.slice(0, 6)}…: ${sellAmt} ${t.symbol} → ${sell.structuredContent.quote.amountOut} SOL`); else if (sim.slip) { soft++; warn(`SELL built; the simulation hit slippage (the price moved while we looked): ${sim.err}`); } else { failures++; warn(`SELL simulation failed: ${sim.err}\n${sim.logs.slice(-6).join("\n")}`); } }
    const sendAmt = sellAmt; const sendR = await call("ember_send", { sender: h.owner, to: SENDER, token: mint, amount: sendAmt, memo: "dry run" }); if (sendR.isError) { warn(`ember_send: ${sendR.content[0].text.slice(0, 200)}`); failures++; }
    else { const sim = await simulate(proposalOf(sendR, "ember_send"), "send"); if (sim.ok) ok(true, `SEND simulated: ${sendAmt} ${t.symbol} from the holder to ${SENDER.slice(0, 6)}… (${sendR.structuredContent.createsAccount ? "creates" : "reuses"} the token account${sendR.structuredContent.feeBps ? `, ${sendR.structuredContent.feeBps / 100}% transfer fee` : ""})`); else { failures++; warn(`SEND simulation failed: ${sim.err}\n${sim.logs.slice(-6).join("\n")}`); } }
  }
}
// SWAP token → token, from a RAY holder
console.log("\n== swap RAY → USDC");
const ray = await bigHolder("4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", TOKEN).catch(() => null);
if (ray) { const sw = await call("ember_swap", { sender: ray.owner, from: "RAY", to: "USDC", amount: "1" }); if (sw.isError) { warn(`ember_swap: ${sw.content[0].text.slice(0, 200)}`); failures++; } else { const sim = await simulate(proposalOf(sw, "ember_swap"), "swap"); if (sim.ok) ok(true, `SWAP simulated: 1 RAY → ${sw.structuredContent.quote.amountOut} USDC via ${sw.structuredContent.quote.route.join(" → ")}`); else { failures++; warn(`SWAP simulation failed: ${sim.err}`); } } }
// SEND SOL to SNS names: bonfida.sns must resolve (the SDK's effective owner) and simulate; bonfida.sol either still resolves (before SNS's cutoff slot) or is refused with the .sns twin's address
console.log("\n== SNS names");
const nm = await call("ember_send", { sender: SENDER, to: "bonfida.sns", amount: "0.001", memo: "dry run" });
if (nm.isError) { failures++; warn(`ember_send to bonfida.sns: ${nm.content?.[0]?.text?.slice(0, 300)}`); }
else { ok(nm.structuredContent.toName === "bonfida.sns" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(nm.structuredContent.to), `ember_send to bonfida.sns resolves to ${nm.structuredContent.to}`); const simName = await simulate(proposalOf(nm, "ember_send SOL"), "send sol"); if (simName.ok || simName.soft) ok(true, `SEND SOL simulated for ${SENDER.slice(0, 6)}… → bonfida.sns (${simName.ok ? "ok" : simName.err})`); else { failures++; warn(`SEND SOL simulation failed: ${simName.err}`); } }
const legacy = await call("ember_send", { sender: SENDER, to: "bonfida.sol", amount: "0.001" });
if (!legacy.isError) ok(legacy.structuredContent.toName === "bonfida.sol", `bonfida.sol still resolves (before SNS's cutoff slot) to ${legacy.structuredContent.to}`);
else if (/paused while SNS upgrades/.test(legacy.content?.[0]?.text || "")) ok(true, `bonfida.sol is refused as paused, with the .sns twin offered: ${legacy.content[0].text.slice(0, 220)}`);
else { failures++; warn(`bonfida.sol: ${legacy.content?.[0]?.text?.slice(0, 300)}`); }

// 📈 Jupiter Perps: the markets and your positions are read live; an OPEN is built and simulated for --sender (a SOL long, PERP_COLLATERAL SOL at
// PERP_LEVERAGE x, default 0.05 SOL at 2x: it needs that much SOL in the wallet, nothing is sent); TP/SL, a partial close, a collateral change and
// a cancel are built and simulated only when the wallet already holds a position or an order, else they are reported as skipped.
console.log("\n== Jupiter Perps");
const PERP_COLLATERAL = val("--perp-collateral", "0.05"), PERP_LEVERAGE = Number(val("--perp-leverage", "2"));
const pmk = await read("ember_perp_markets", {}, (m) => `${m.markets.map((x) => `${x.symbol} $${x.markUsd} (open ${x.openFeeBps} bps, borrow ${x.borrowRateHourlyPct.long}%/h)`).join(", ")}`);
const ppos = await read("ember_perp_positions", { wallet: SENDER }, (v) => `${v.positions.length} position(s), ${v.pending.length} pending${v.positions.length ? `: ${v.positions.map((p) => `${p.side} ${p.market} $${p.sizeUsd} PnL $${p.pnlUsd} liq $${p.liquidationUsd}${p.takeProfit ? ` TP ${p.takeProfit}` : ""}${p.stopLoss ? ` SL ${p.stopLoss}` : ""}`).join("; ")}` : ""}`);
if (pmk) {
  const sol = pmk.markets.find((m) => m.symbol === "SOL");
  const op = await call("ember_perp_open", { sender: SENDER, market: "SOL", side: "long", collateral: PERP_COLLATERAL, pay_with: "SOL", leverage: PERP_LEVERAGE, take_profit: Math.round(sol.markUsd * 1.2), stop_loss: Math.round(sol.markUsd * 0.85) });
  if (op.isError) { if (/does not hold enough|insufficient/i.test(op.content[0].text)) { soft++; warn(`perp open: ${op.content[0].text.slice(0, 200)} (fund ${SENDER.slice(0, 6)}… with ${PERP_COLLATERAL} SOL plus fees to prove it)`); } else { failures++; warn(`ember_perp_open: ${op.content[0].text.slice(0, 300)}`); } }
  else { const sim = await simulate(proposalOf(op, "ember_perp_open"), "perp open"); if (sim.ok) ok(true, `PERP OPEN simulated for ${SENDER.slice(0, 6)}…: long SOL, ${PERP_COLLATERAL} SOL at ${PERP_LEVERAGE}x = $${op.structuredContent.detail.sizeUsd}, liq about $${op.structuredContent.detail.estimatedLiquidationUsd} (${bytesOf(op.structuredContent["io.paybox/transactionProposal"].transaction.transactionBase64)} bytes, ${sim.units} CU, server-simulated ${op.structuredContent.detail.simulated})`); else if (sim.soft) { soft++; warn(`perp open: ${sim.err} (fund ${SENDER.slice(0, 6)}… with ${PERP_COLLATERAL} SOL plus fees to prove it)`); } else { failures++; warn(`perp open failed in simulation: ${sim.err}\n${sim.logs.slice(-8).join("\n")}`); } }
  const bad = await call("ember_perp_open", { sender: SENDER, market: "SOL", side: "long", collateral: PERP_COLLATERAL, leverage: PERP_LEVERAGE, take_profit: Math.round(sol.markUsd * 0.5) }); ok(bad.isError && /wrong side/.test(bad.content[0].text), "a take profit under the mark on a long is refused before anything is built");
  const pos = ppos?.positions?.[0];
  if (pos) {
    const tp = pos.side === "long" ? Math.round(pos.markUsd * 1.15) : Math.round(pos.markUsd * 0.85), sl = pos.side === "long" ? Math.max(Math.round(pos.markUsd * 0.9), Math.ceil(pos.liquidationUsd * 1.02)) : Math.min(Math.round(pos.markUsd * 1.1), Math.floor(pos.liquidationUsd * 0.98));
    const t = await call("ember_perp_tpsl", { sender: SENDER, market: pos.market, side: pos.side, take_profit: tp, stop_loss: sl }); if (t.isError) { failures++; warn(`ember_perp_tpsl: ${t.content[0].text.slice(0, 300)}`); } else { const sim = await simulate(proposalOf(t, "ember_perp_tpsl"), "tpsl"); if (sim.ok) ok(true, `TP/SL simulated on the ${pos.side} ${pos.market}: TP ${tp}, SL ${sl} (oracle ${String(t.structuredContent.detail.oracle).slice(0, 6)}…, replaces ${t.structuredContent.detail.replaced.length})`); else { failures++; warn(`tpsl failed in simulation: ${sim.err}\n${sim.logs.slice(-8).join("\n")}`); } }
    const c = await call("ember_perp_close", { sender: SENDER, market: pos.market, side: pos.side, pct: 25 }); if (c.isError) { failures++; warn(`ember_perp_close: ${c.content[0].text.slice(0, 300)}`); } else { const sim = await simulate(proposalOf(c, "ember_perp_close"), "close"); if (sim.ok) ok(true, `CLOSE 25% simulated on the ${pos.side} ${pos.market}: about $${c.structuredContent.detail.expectedUsd} back in ${c.structuredContent.detail.receive}`); else { failures++; warn(`close failed in simulation: ${sim.err}\n${sim.logs.slice(-8).join("\n")}`); } }
    const col = await call("ember_perp_collateral", { sender: SENDER, market: pos.market, side: pos.side, add: "0.01", pay_with: "SOL" }); if (col.isError) { failures++; warn(`ember_perp_collateral: ${col.content[0].text.slice(0, 300)}`); } else { const sim = await simulate(proposalOf(col, "ember_perp_collateral"), "collateral"); if (sim.ok) ok(true, `ADD COLLATERAL simulated: 0.01 SOL, leverage ${col.structuredContent.detail.leverage.before}x → ${col.structuredContent.detail.leverage.after}x`); else if (sim.soft) { soft++; warn(`add collateral: ${sim.err}`); } else { failures++; warn(`add collateral failed in simulation: ${sim.err}\n${sim.logs.slice(-8).join("\n")}`); } }
    const order = pos.orders[0] || ppos.pending[0]; if (order) { const x = await call("ember_perp_cancel", { sender: SENDER, request: order.request }); if (x.isError) { failures++; warn(`ember_perp_cancel: ${x.content[0].text.slice(0, 300)}`); } else { const sim = await simulate(proposalOf(x, "ember_perp_cancel"), "cancel"); if (sim.ok) ok(true, `CANCEL simulated: the ${order.kind} ${order.request.slice(0, 6)}… (nothing is sent)`); else { failures++; warn(`cancel failed in simulation: ${sim.err}\n${sim.logs.slice(-8).join("\n")}`); } } } else warn("no order to cancel: skipped");
  } else warn(`${SENDER.slice(0, 6)}… holds no Jupiter Perps position: TP/SL, close, collateral and cancel are skipped (open one on jup.ag/perps or through PayBox, then run again)`);
}
done = true; child.kill();
console.log(`\ndry run finished: ${failures} failure(s), ${soft} soft (unfunded) case(s) across ${MINTS.length} tokens against ${EMBER_API}`);
process.exit(failures ? 1 : 0);
