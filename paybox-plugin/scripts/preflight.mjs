#!/usr/bin/env node
// The portal's preflight, run locally: what developer.paybox.sh does to an upload before it shows "Checks passed". It mirrors the
// starter's conformance (scripts/conformance.mjs, PayBox starter 1.0.2) minus the Node-24-only guard, so it also runs on Node 22:
//   artifact   dist/plugin.mjs, UTF-8, 1 byte to 10 MiB
//   opening    a fresh process per operation, ONE request, MCP 2026-07-28 claim in _meta, no initialize (the hosted runtime's contract)
//   version    `_meta["io.modelcontextprotocol/serverInfo"].version` on the result must be SemVer — the portal's `declared_version`;
//              a 2025-era SDK never stamps it, which is exactly the "Set the version in your MCP server info" failure
//   catalog    tools/list pages (≤16), ≤256 tools, unique names ≤128 bytes, no x-mcp-header, input+output schema ≤64 KiB per tool,
//              every schema compiles as self-contained JSON Schema 2020-12 (Ajv, strict off, formats off), resultType "complete"
//   limits     stdout ≤256 KiB and stderr ≤16 KiB per operation, 10 s per operation
//   sample     the paybox-plugin.json sample call, arguments and structuredContent validated against the declared schemas
//              (the hosted preflight does not call tools; this one does, like `pnpm conformance`, so EMBER_API must be reachable)
// Exit 0 with one JSON report on a pass, 1 with the failure code and message otherwise.   EMBER_API=http://localhost:4321 node scripts/preflight.mjs
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { dirname, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";

const PROTOCOL_VERSION = "2026-07-28";
const LIMITS = { artifact: 10 * 1024 * 1024, stdout: 256 * 1024, stderr: 16 * 1024, tools: 256, schema: 64 * 1024, name: 128, cursor: 1024, args: 64 * 1024, content: 128, pages: 16, ms: 10_000 };
const root = process.cwd(); const artifact = resolve(root, "dist/plugin.mjs");
class Fail extends Error { constructor(message, code = "protocol_invalid") { super(message); this.code = code; } }
const fail = (m, c) => { throw new Fail(m, c); };
const object = (v, label, code = "protocol_invalid") => { if (v === null || typeof v !== "object" || Array.isArray(v)) fail(`${label} must be an object`, code); return v; };
const compile = (schema) => { try { const v = new Ajv2020({ strict: false, validateFormats: false, logger: false }).compile(schema); if (v.$async) throw new Error("async"); return v; } catch { fail("Tool schema must be valid, self-contained JSON Schema 2020-12", "schema_invalid"); } };
const containsKey = (v, key) => Array.isArray(v) ? v.some((e) => containsKey(e, key)) : v && typeof v === "object" ? Object.entries(v).some(([k, e]) => k === key || containsKey(e, key)) : false;

/** One operation = one fresh process, one request carrying the 2026-07-28 claim, one response: the hosted runtime's shape. */
async function operation(method, params) {
  const env = { HOME: process.env.HOME || "/tmp", NODE_ENV: "production", NO_COLOR: "1", PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", ...(process.env.EMBER_API ? { EMBER_API: process.env.EMBER_API } : {}) };
  const child = spawn(process.execPath, [artifact], { cwd: dirname(artifact), env, stdio: ["pipe", "pipe", "pipe"] });
  let stdoutBytes = 0, stderrBytes = 0, stopped = null; const stop = (m, c) => { if (!stopped) stopped = new Fail(m, c); try { child.kill("SIGKILL"); } catch {} };
  child.stdout.on("data", (d) => { stdoutBytes += d.byteLength; if (stdoutBytes > LIMITS.stdout) stop(`plugin stdout exceeded ${LIMITS.stdout} bytes`, "limit_exceeded"); });
  child.stderr.on("data", (d) => { stderrBytes += d.byteLength; if (stderrBytes > LIMITS.stderr) stop(`plugin stderr exceeded ${LIMITS.stderr} bytes`, "limit_exceeded"); });
  const timer = setTimeout(() => stop(`Process exceeded ${LIMITS.ms} ms`, "timeout"), LIMITS.ms);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION, "io.modelcontextprotocol/clientInfo": { name: "ember-preflight", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } })}\n`);
    for await (const line of lines) {
      if (stopped) throw stopped;
      let message; try { message = JSON.parse(line); } catch { fail("plugin stdout contained non-JSON output"); }
      if (message?.jsonrpc !== "2.0" || typeof message !== "object" || Array.isArray(message)) fail("plugin returned an invalid JSON-RPC message");
      if (!("id" in message)) continue;
      if (message.id !== 2) fail("plugin response id did not match request");
      if (("result" in message) === ("error" in message)) fail("plugin response must contain exactly one of result or error");
      if ("error" in message) fail(`plugin returned a JSON-RPC error: ${JSON.stringify(message.error).slice(0, 200)}`, "tool_failed");
      if (message.result?.resultType !== "complete") fail("MCP 2026-07-28 resultType must be complete");
      return message;
    }
    if (stopped) throw stopped; fail("plugin exited before returning an MCP response", "startup_failed");
  } finally { clearTimeout(timer); lines.close(); try { child.kill("SIGKILL"); } catch {} }
}

async function run() {
  const t0 = performance.now();
  let bytes; try { bytes = await readFile(artifact); } catch { fail("Build dist/plugin.mjs first", "artifact_invalid"); }
  if (bytes.length === 0 || bytes.length > LIMITS.artifact) fail(`plugin.mjs must be between 1 and ${LIMITS.artifact} bytes`, "artifact_invalid");
  if (!Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes)) fail("plugin.mjs must be valid UTF-8", "artifact_invalid");
  // the catalog, page by page, each page its own process
  const tools = []; const names = new Set(); const cursors = new Set(); let cursor; let declared = null; let serverName = "";
  for (let page = 0; ; page += 1) {
    if (page >= LIMITS.pages) fail("tools/list exceeded 16 pages", "limit_exceeded");
    const r = await operation("tools/list", cursor === undefined ? {} : { cursor }); const result = object(r.result, "tools/list result", "tool_catalog_invalid");
    const info = result._meta?.["io.modelcontextprotocol/serverInfo"]; if (page === 0) { declared = info?.version ?? null; serverName = info?.name ?? ""; }
    if (!Array.isArray(result.tools)) fail("tools/list result must contain a tools array", "tool_catalog_invalid");
    if (tools.length + result.tools.length > LIMITS.tools) fail(`tools/list returned more than ${LIMITS.tools} tools`, "limit_exceeded");
    for (const value of result.tools) {
      const tool = object(value, "tool definition", "tool_catalog_invalid");
      if (typeof tool.name !== "string" || !tool.name || names.has(tool.name)) fail("tool names must be non-empty and unique", "tool_catalog_invalid");
      if (Buffer.byteLength(tool.name) > LIMITS.name) fail(`tool name exceeds ${LIMITS.name} bytes`, "limit_exceeded");
      for (const f of ["title", "description"]) if (tool[f] != null && typeof tool[f] !== "string") fail(`tool ${f} must be a string`, "tool_catalog_invalid");
      names.add(tool.name);
      const input = object(tool.inputSchema, "tool input schema", "tool_catalog_invalid"); if (containsKey(input, "x-mcp-header")) fail("tool uses unsupported x-mcp-header", "tool_catalog_invalid");
      const schemaBytes = Buffer.byteLength(JSON.stringify(input)) + (tool.outputSchema === undefined ? 0 : Buffer.byteLength(JSON.stringify(tool.outputSchema)));
      if (schemaBytes > LIMITS.schema) fail(`tool schemas exceed ${LIMITS.schema} bytes (${tool.name})`, "limit_exceeded");
      compile(input); if (tool.outputSchema !== undefined) compile(tool.outputSchema);
      tools.push(tool);
    }
    if (result.nextCursor == null) break;
    if (typeof result.nextCursor !== "string" || !result.nextCursor || cursors.has(result.nextCursor)) fail("tools/list cursors must be non-empty and unique", "tool_catalog_invalid");
    if (Buffer.byteLength(result.nextCursor) > LIMITS.cursor) fail(`tool cursor exceeds ${LIMITS.cursor} bytes`, "limit_exceeded");
    cursors.add(result.nextCursor); cursor = result.nextCursor;
  }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(String(declared ?? ""))) fail(`Set the version in your MCP server info to a SemVer value such as 1.0.0 (declared_version: ${JSON.stringify(declared)})`, "plugin_version_invalid");
  // the sample call, as `pnpm conformance` runs it (needs a reachable Ember: EMBER_API)
  let config; try { config = JSON.parse(await readFile(resolve(root, "paybox-plugin.json"), "utf8")); } catch { fail("Read a valid paybox-plugin.json with tool and arguments", "config_invalid"); }
  object(config, "sample configuration", "config_invalid"); if (typeof config.tool !== "string" || !config.tool) fail("Set the sample tool name", "config_invalid"); object(config.arguments, "sample arguments", "config_invalid");
  if (Buffer.byteLength(JSON.stringify(config.arguments)) > LIMITS.args) fail(`sample arguments exceed ${LIMITS.args} bytes`, "limit_exceeded");
  const selected = tools.find((t) => t.name === config.tool); if (!selected) fail("sample tool was not returned by tools/list", "config_invalid");
  if (!compile(selected.inputSchema)(config.arguments)) fail("Sample arguments do not match the tool input schema", "arguments_invalid");
  let sample = { status: "skipped", reason: "set SKIP_SAMPLE=0 or leave it unset to call the sample tool" };
  if (process.env.SKIP_SAMPLE !== "1") {
    const call = await operation("tools/call", { name: config.tool, arguments: config.arguments }); const result = object(call.result, "tools/call result");
    if (!Array.isArray(result.content)) fail("tools/call result must contain a content array"); if (result.content.length > LIMITS.content) fail(`tools/call returned more than ${LIMITS.content} content items`, "limit_exceeded");
    if (result.isError === true) fail(`sample tools/call returned isError: true (${result.content?.[0]?.text?.slice(0, 160)})`, "tool_failed");
    if (selected.outputSchema !== undefined && (!("structuredContent" in result) || !compile(selected.outputSchema)(result.structuredContent))) fail("Sample structuredContent does not match the declared output schema", "result_invalid");
    sample = { tool: config.tool, status: "passed" };
  }
  return { status: "passed", declaredVersion: declared, serverName, protocolVersion: PROTOCOL_VERSION, discoveredToolCount: tools.length, artifact: { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }, sampleCall: sample, durationMs: Math.round(performance.now() - t0) };
}

try { const report = await run(); process.stdout.write(`${JSON.stringify({ reportVersion: 1, toolchain: { node: process.versions.node, platform: process.platform }, ...report })}\n`); }
catch (e) { process.exitCode = 1; process.stdout.write(`${JSON.stringify({ reportVersion: 1, status: "failed", code: e instanceof Fail ? e.code : "local_check_failed", message: e.message })}\n`); }
