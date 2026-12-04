/** Local sample demo. No .env file, platform key, API key or funded wallet is used. */
import { fileURLToPath } from 'node:url';
import { demoEnvironment, replaceEnvironment } from './demo-env.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const port = process.env.EMBER_API_PORT || process.env.PORT || '4173';
process.chdir(root);
replaceEnvironment(demoEnvironment(root, port));
console.log('\nEmber local demo: sample data, no transactions. Keeper OFF.');
console.log('For both hackathon desks with test fixtures: npm run start:fixtures.\n');
await import('../server.mjs');
