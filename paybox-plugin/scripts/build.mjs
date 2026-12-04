// Bundle src/plugin.ts and every dependency into one dist/plugin.mjs (ESM, Node 22+, no minification: the reviewers read it).
// Deterministic: the same sources and versions give the same bytes (no timestamp, no source map, no hashed names).
import { build } from "esbuild";
import { statSync, mkdirSync } from "node:fs";
mkdirSync("dist", { recursive: true });
await build({
  entryPoints: ["src/plugin.ts"], outfile: "dist/plugin.mjs", bundle: true, platform: "node", format: "esm", target: ["node22"],
  minify: false, sourcemap: false, treeShaking: true, legalComments: "none", logLevel: "warning", charset: "utf8",
  banner: { js: "// Ember for PayBox · an MCP plugin · built from paybox-plugin/src (esbuild). Reads embercurve.fun, proposes transactions PayBox signs.\nimport { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  define: { "process.env.NODE_ENV": '"production"' },
});
const bytes = statSync("dist/plugin.mjs").size;
if (bytes > 10 * 1024 * 1024) { console.error(`dist/plugin.mjs is ${bytes} bytes, over PayBox's 10 MiB limit`); process.exit(1); }
console.error(`built dist/plugin.mjs · ${(bytes / 1024).toFixed(0)} KiB`);
