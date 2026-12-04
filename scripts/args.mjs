// Argument parsing shared by the perp tools:  npm run perp:x -- <coin> [--flag] [--option value]
// `valued` names the options that take a value, so that value is never mistaken for the coin, wherever it appears.
export function parseArgs(argv, valued = []) {
  const args = argv.slice(2); const skip = new Set(); for (const n of valued) { const i = args.indexOf(`--${n}`); if (i >= 0) skip.add(i + 1); }
  return { args, id: args.find((a, i) => !a.startsWith('--') && !skip.has(i)), flag: n => args.includes(`--${n}`), opt: n => { const i = args.indexOf(`--${n}`); return i >= 0 ? String(args[i + 1] ?? '') : ''; } };
}
