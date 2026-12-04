import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
export function loadProjectEnv(candidates=['.env']) { const explicit=process.env.BASE_ENV_FILE||process.env.npm_config_env_file; const files=explicit?[explicit]:candidates; for(const file of files){const path=resolve(file);if(existsSync(path)){loadEnvFile(path);return path;}} return null; }
export function redact(url){try{const parsed=new URL(url);return `${parsed.protocol}//${parsed.host}${parsed.pathname==='/'?'/':'/…'}`;}catch{return '[invalid RPC URL]';}}
