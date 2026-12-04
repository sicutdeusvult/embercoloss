/** Dependency-free packaging checks. This supplements, never replaces, tsc. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(join(root, path), 'utf8');
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
assert.equal(lock.lockfileVersion, 3, 'Use the supplied npm lockfile.');
assert.equal(lock.name, pkg.name);
assert.equal(lock.version, pkg.version);
assert.equal(lock.packages[''].version, pkg.version);
for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'engines']) {
  assert.deepEqual(lock.packages[''][key] || {}, pkg[key] || {}, `package.json and lockfile disagree: ${key}`);
}
assert.match(read('.npmrc'), /^legacy-peer-deps=true$/m, 'Keep the lockfile install policy.');
for (const [name, value] of Object.entries(pkg.dependencies || {})) {
  if (!value.startsWith('file:')) continue;
  const local = value.slice(5);
  assert.ok(existsSync(join(root, local, 'package.json')), `Missing vendored package: ${name}`);
  assert.equal(JSON.parse(read(`${local}/package.json`)).name, name);
  assert.equal(lock.packages[`node_modules/${name}`]?.link, true);
}
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}
const files = ['src', 'solana', 'scripts', 'tests'].flatMap(dir => walk(join(root, dir)))
  .concat(join(root, 'server.mjs'), join(root, 'vite.config.ts'));
let references = 0, syntax = 0;
const failures = [];
for (const file of files) {
  if (!/\.(mjs|ts|tsx|js|jsx)$/.test(file)) continue;
  const text = readFileSync(file, 'utf8');
  // Static import/export statements and literal dynamic imports only.
  const imports = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"](\.[^'"\n]+)['"]/g;
  for (const match of file === join(root, 'scripts', 'test-modules.mjs') ? [] : text.matchAll(imports)) { /* ui.239: EVERY walked file resolves its relative imports, not just src/ (test-modules.mjs excepted: it PINS source snippets as string literals, which read like imports to a regex; its real imports run in the same gate anyway). an ops script once shipped two releases importing a './env.mjs' that never existed anywhere; node --check is syntax only, so the whole ops bench was broken on any fresh checkout and nothing here noticed. */
    const spec = match[1].split('?')[0];
    const target = resolve(dirname(file), spec);
    const options = [target, ...['.ts', '.tsx', '.mjs', '.js', '.json', '/index.ts', '/index.tsx'].map(x => target + x)];
    if (!options.some(p => existsSync(p))) failures.push(`${relative(root, file)}: missing ${spec}`);
    references++;
  }
  if (extname(file) === '.mjs') {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8', timeout: 10000 });
    if (result.status !== 0) failures.push(`${relative(root, file)}: ${result.stderr || result.error || 'syntax check failed'}`);
    syntax++;
  }
}
const assets = ['brand/ember-32.png', 'brand/ember-64.png', 'brand/ember-192.png', 'quote-logos/sol.svg', 'quote-logos/usdc.svg',
  ...['apple', 'nvidia', 'tesla', 'microsoft', 'google', 'amazon', 'meta', 'coinbase', 'robinhood', 'spy', 'bitcoin', 'ethereum'].map(x => `quote-logos/stocks/${x}.svg`)];
for (const asset of assets) {
  assert.ok(existsSync(join(root, 'public', asset)), `Missing local artwork: ${asset}`);
  if (asset.endsWith('.svg')) assert.match(read(`public/${asset}`), /<svg[\s>]/);
}
for (const name of ['dev.mjs', 'local-server.mjs', 'check-source.mjs', 'smoke-local.mjs']) {
  assert.ok(existsSync(join(root, 'scripts', name)), `Missing script: ${name}`);
}
assert.ok(existsSync(join(root, 'tests/ui-logic.test.mjs')));
assert.match(read('index.html'), /"__EMBER_RUNTIME_JSON__"/);
assert.match(read('src/main.tsx'), /styles\/redesign\.css/);
assert.match(read('src/App.tsx'), /ErrorBoundary/);
assert.deepEqual(failures, [], 'Source preflight failed.');
console.log(`PASS: package/lock metadata, vendored dependency, ${references} local imports, ${syntax} JavaScript syntax checks, ${assets.length} local graphics, runtime hook, and redesign entrypoints.`);
console.log('TypeScript correctness is checked separately by npm run check / npm run build.');
