// A fresh demo process never reads deployment .env files or inherits operator credentials.
import { resolve } from 'node:path';
const system = /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|TEMP|TMP|TMPDIR|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|LANG|LC_ALL|TZ|TERM|COLORTERM)$/i;
export function cleanEnvironment(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => system.test(name)));
}
export function demoEnvironment(root, port = '4173', fixture = {}) {
  const n = Number(port);
  if (!/^\d+$/.test(String(port)) || !Number.isInteger(n) || n < 1024 || n > 65535) throw new Error('Use an API port from 1024 to 65535.');
  const data = resolve(root, '.data-demo');
  return { ...cleanEnvironment(), EMBER_NO_ENV_FILE: '1',
    SOLANA_DEMO: '1', SOLANA_DEMO_FALLBACK: '0', SOLANA_READ_ONLY: '1',
    SOLANA_KEEPER_ENABLED: '0', SOLANA_PLATFORM_KEYPAIR: '', SOLANA_PLATFORM_PUBKEY: '',
    SOLANA_RPC_URL: '', SOLANA_RPC_URLS: '', SOLANA_RPC_WS_URL: '',
    EMERGENCY_FEES_ENABLED: '0', EMERGENCY_FEES_AUTO_EXECUTE: '0',
    EMBER_RINGS_SIM: '1', EMBER_RINGS_LIVE: '0', EMBER_RINGS_SEED: '',
    EMBER_AGENT_PRIVATE: '0', EMBER_DLMM_PRO: '0', EMBER_WINDOW: '0',
    EMERGENCY_FEES_DIR: resolve(data, 'emergency-fees'), DATA_DIR: data,
    IMAGE_DIR: resolve(data, 'images'), SOLANA_LAUNCHES_FILE: resolve(data, 'launches.json'),
    FOMO_TRADERS_FILE: resolve(data, 'fomo-traders.json'),
    PINATA_JWT: '', PUBLIC_BASE_URL: '', POLY_AGENT_KEY: '', COINGECKO_API_KEY: '', PYTH_API_KEY: '',
    PARITY_RPC_URL: 'off', PARITY_SAMPLE_SEC: '0', EMBER_PERP_API: 'http://127.0.0.1:9', EMBER_BASIS_JUPITER: '0',
    WATCH_PUSH: '0', EXPO_ACCESS_TOKEN: '',
    HOST: '127.0.0.1', PORT: String(n), ...fixture };
}
export function replaceEnvironment(env) {
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, env);
}
