// ⚖️ Puts Parity's settings into .env.example, once. An operator's checkout keeps its own .env.example, so a release never ships a
// whole one over it: this adds the block of docs/parity.env.example to the end of the file when it is not there yet, creates the
// file when there is none, and changes nothing otherwise. It writes names and comments only: no value, no key.
//   npm run parity:env            add the block (or say that it is there)
//   npm run parity:env -- --check exit 1 when .env.example does not name COINGECKO_API_KEY (what `npm run parity:doctor` warns about)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = f => fileURLToPath(new URL(`../${f}`, import.meta.url)); const target = at('.env.example'); const block = readFileSync(at('docs/parity.env.example'), 'utf8').trimEnd();
const has = existsSync(target); const current = has ? readFileSync(target, 'utf8') : ''; const named = /^\s*#?\s*COINGECKO_API_KEY\s*=/m.test(current);
if (/CG-[A-Za-z0-9]{16,}/.test(current)) { console.error('.env.example holds what looks like a real Coingecko key (CG-...). Take it out before this file is committed: an example file carries names, never values.'); process.exit(1); }
if (process.argv.includes('--check')) { console.log(named ? '.env.example names COINGECKO_API_KEY.' : has ? '.env.example does not name COINGECKO_API_KEY: run `npm run parity:env`.' : 'There is no .env.example: run `npm run parity:env`.'); process.exit(named ? 0 : 1); }
if (named) { console.log('.env.example already names COINGECKO_API_KEY: nothing to do.'); process.exit(0); }
const head = '# Ember: the settings the server reads. Copy this file to .env and fill in the values. Never commit .env or a real key.\n# The local demo (`npm run start:demo`) needs none of them; with COINGECKO_API_KEY set it shows the live Parity desk, read-only.\n';
writeFileSync(target, `${has ? `${current.trimEnd()}\n\n` : `${head}\n`}${block}\n`);
console.log(has ? '.env.example: Parity\'s settings added at the end. Commit the file.' : '.env.example created with Parity\'s settings. Commit the file (it holds names and comments, no value).');
