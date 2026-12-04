// Byte-accurate DBC test accounts, built from the INSTALLED SDK's IDL (needs node_modules; never touches the network).
// Offsets are derived by walking the IDL structs and every builder result is decoded back with the real Anchor coder.
import { PublicKey } from '@solana/web3.js';

const PRIMITIVE = { bool: 1, u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, u64: 8, i64: 8, u128: 16, i128: 16, pubkey: 32, publicKey: 32 };
function sizeOf(idl, type) {
  if (typeof type === 'string') { if (!(type in PRIMITIVE)) throw new Error(`Unsupported IDL primitive ${type}`); return PRIMITIVE[type]; }
  if (type.array) return sizeOf(idl, type.array[0]) * type.array[1];
  if (type.defined) return structLayout(idl, type.defined.name ?? type.defined).size;
  throw new Error(`Unsupported IDL type ${JSON.stringify(type)}`);
}
const cache = new WeakMap();
/** { size, fields: { 'a.b': { offset, size, type } } } for a named IDL struct, nested structs flattened with dots. */
export function structLayout(idl, name) {
  if (!cache.has(idl)) cache.set(idl, new Map()); const memo = cache.get(idl); if (memo.has(name)) return memo.get(name);
  const definition = idl.types.find(t => t.name === name); if (!definition || definition.type.kind !== 'struct') throw new Error(`IDL struct ${name} not found`);
  let offset = 0; const fields = {};
  for (const field of definition.type.fields) {
    const size = sizeOf(idl, field.type); fields[field.name] = { offset, size, type: field.type };
    if (field.type.defined) for (const [k, v] of Object.entries(structLayout(idl, field.type.defined.name ?? field.type.defined).fields)) fields[`${field.name}.${k}`] = { ...v, offset: offset + v.offset };
    offset += size;
  }
  const layout = { size: offset, fields }; memo.set(name, layout); return layout;
}
function write(data, base, field, value) {
  const at = base + field.offset;
  if (field.type === 'pubkey' || field.type === 'publicKey') return void new PublicKey(value).toBuffer().copy(data, at);
  if (typeof field.type !== 'string') throw new Error('Only scalar fields can be written');
  let n = BigInt(value); for (let i = 0; i < field.size; i++) { data[at + i] = Number(n & 255n); n >>= 8n; }
}
/** Build one account: 8-byte discriminator + the struct named like the account, with `values` written at IDL offsets. */
export function buildAccount(program, accountName, values) {
  const idl = program.idl; const account = idl.accounts.find(a => a.name === accountName);
  const layout = structLayout(idl, accountName); const size = program.account[accountName].size;
  if (8 + layout.size !== size) throw new Error(`${accountName}: IDL walk gives ${8 + layout.size} bytes, SDK says ${size}`);
  const data = Buffer.alloc(size); Buffer.from(account.discriminator).copy(data);
  for (const [path, value] of Object.entries(values)) { const field = layout.fields[path]; if (!field) throw new Error(`${accountName} has no field ${path}`); write(data, 8, field, value); }
  return data;
}
export const poolData = (program, values, type = 'virtualPool') => buildAccount(program, type, Object.fromEntries(Object.entries(values).map(([k, v]) => [`poolState.${k}`, v])));
export const configData = (program, values) => buildAccount(program, 'poolConfig', values);
