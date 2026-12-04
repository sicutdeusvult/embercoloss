// The Solana mobile wallet adapter drags React-19 type stubs into nested node_modules, which breaks JSX typing on React 18.
// Remove nested @types/react copies so TypeScript resolves the single root version pinned in package.json.
import { rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const nested = ['@solana/wallet-adapter-react', '@solana-mobile/mobile-wallet-adapter-protocol-web3js', '@solana-mobile/wallet-standard-mobile', '@solana-mobile/wallet-adapter-mobile', 'react-native', '@react-native/virtualized-lists'];
let n = 0; for (const p of nested) { const d = join('node_modules', p, 'node_modules', '@types', 'react'); if (existsSync(d)) { rmSync(d, { recursive: true, force: true }); n++; } }
if (n) console.log(`dedupe-react-types: removed ${n} nested @types/react`);
