// A local publication guard. Reports filenames and categories only, never matched text.
// This is a conservative pattern check, not a guarantee or replacement for reviewing a staged diff.
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const skip = new Set(['.git','node_modules','dist','.data','.data-demo','.cache','target','coverage']);
const ignoredFiles = new Set(['.DS_Store','Thumbs.db']);
const allowedEnv = new Set(['.env.example','docs/parity.env.example']);
const textExt = /\.(?:mjs|js|ts|tsx|mts|json|yaml|yml|md|txt|toml|rs|css|html|py|lock|svg|webmanifest)$/i;
const patterns = [
 ['private PEM',/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/g],
 ['JWT',/eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}/g],
 ['provider token',/(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{15,}|xox[baprs]-[A-Za-z0-9-]{15,}|AKIA[A-Z0-9]{16}|sbp_[a-z0-9]{30,}|rk_live_[A-Za-z0-9]{15,})/g],
 ['CoinGecko-shaped token',/CG-[A-Za-z0-9_-]{16,}/g],
 ['URL credential',/https?:\/\/[^\s'"`<>]+[?&](?:api[-_]?key|token|key|access_token|auth|secret)=[A-Za-z0-9_.-]{10,}/gi],
 ['URL userinfo',/https?:\/\/[^/\s'"<>:@]+:[^/\s'"<>@]+@/g],
 ['literal byte-array key candidate',/\[(?:\s*\d{1,3}\s*,){31,63}\s*\d{1,3}\s*\]/g],
 ['secret assignment',/\b(?:[\w-]*(?:api[_-]?key|secret[_-]?key|private[_-]?key|keypair|mnemonic|seed[_-]?phrase|access[_-]?token|auth[_-]?token|admin[_-]?token|keeper[_-]?token|client[_-]?secret|jwt|password)[\w-]*)['"`]?\s*[:=]\s*['"`]([A-Za-z0-9_./+\-=]{12,})['"`]/gi]
];
// Reviewed exceptions are existing synthetic fixtures or vendor names, not usable credentials.
const exceptions = new Map([
 ['tests/coingecko.test.mjs',new Set(['CoinGecko-shaped token'])],
 ['tests/helpers/parity-fixtures.mjs',new Set(['CoinGecko-shaped token'])],
 ['tests/helpers/lens-fixtures.mjs',new Set(['CoinGecko-shaped token'])],
 ['tests/block0-doctor.test.mjs',new Set(['URL credential'])],
 ['tests/parity.test.mjs',new Set(['secret assignment'])],
 ['scripts/test-modules.mjs',new Set(['secret assignment'])],
 ['vendor/rise/lib/index.js',new Set(['secret assignment'])],
]);
let files=0, textFiles=0; const findings=[]; const excluded = [];
function inspect(p){const rel=relative(root,p).replaceAll('\\','/');const name=rel.split('/').pop();if(lstatSync(p).isSymbolicLink()){findings.push(`${rel}: symbolic link`);return;}files++;
 if((/^\.env(?:\.|$)/i.test(name)||/\.env$/i.test(name))&&!allowedEnv.has(rel))findings.push(`${rel}: environment file`);
 if(/\.(?:pem|key|p12|pfx|keystore|sqlite\d*|db|log|zip|tgz)$/i.test(name)||/^(?:id\.json|id_rsa.*|id_ed25519.*|(?:basis|parity)-capture\.json|basis-doctor\.json|fomo-traders\.json)$/i.test(name)||/(?:private[-_]key|secret[-_]key|keyring|keypair).*\.json$/i.test(name))findings.push(`${rel}: private/generated file candidate`);
 if(!textExt.test(rel)&&!allowedEnv.has(rel))return;textFiles++;
 if(rel==='scripts/release-check.mjs')return;
 const source=readFileSync(p,'utf8');
 if(allowedEnv.has(rel))for(const line of source.split(/\r?\n/)){const m=line.match(/^\s*([A-Z0-9_]*(?:KEY|TOKEN|SECRET|SEED|PASSWORD|JWT|KEYPAIR)[A-Z0-9_]*)\s*=\s*(\S.*)$/);if(m)findings.push(`${rel}: nonempty sensitive example setting ${m[1]}`);}
 for(const [label,re] of patterns){re.lastIndex=0;if(!re.test(source))continue;if(exceptions.get(rel)?.has(label)){excluded.push(`${rel}: ${label} (reviewed fixture/identifier)`);continue;}findings.push(`${rel}: ${label}`);}
}
function walk(dir){for(const e of readdirSync(dir,{withFileTypes:true})){if(skip.has(e.name)||ignoredFiles.has(e.name))continue;const p=join(dir,e.name);if(e.isDirectory())walk(p);else inspect(p);}}
walk(root);
// If a Git index exists, fail if anything normally ignored was force-staged.
const staged=spawnSync('git',['ls-files','-z','-ci','--exclude-standard'],{cwd:root,encoding:'utf8'});if(staged.status===0&&staged.stdout)for(const p of staged.stdout.split('\0').filter(Boolean))findings.push(`${p}: ignored file tracked by Git`);
if(findings.length){console.error('REVIEW REQUIRED (matched values intentionally omitted):\n'+findings.join('\n'));process.exitCode=1;}
else console.log(`PASS: ${files} files checked; ${textFiles} text candidates; ${excluded.length} reviewed fixture/identifier exceptions. No unmatched high-confidence pattern or forbidden file found.`);
console.log('Public addresses, synthetic fixture strings, and SDK identifiers are not private keys. Review binary assets, Git history and all staged files manually before publishing.');
