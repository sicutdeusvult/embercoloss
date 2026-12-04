/** DBC account fields/masks, kept SDK-independent for regression tests.
 * Source: Meteora DBC PoolState, programs/dynamic-bonding-curve/src/state/virtual_pool.rs.
 */
export const PARTNER_MIGRATION_MASK = 0b100;
export const CREATOR_MIGRATION_MASK = 0b010;
export const PARTNER_CREATION_MASK = 0b10;
export function migrationFeePolicy(config, state) {
  const percent = Number(config.migrationFeePercentage ?? config.migrationFee?.feePercentage);
  const creatorPercent = Number(config.creatorMigrationFeePercentage ?? config.migrationFee?.creatorFeePercentage);
  if (![percent, creatorPercent].every(v => Number.isInteger(v) && v >= 0 && v <= 100)) throw new Error('Unknown on-chain migration-fee percentage layout');
  const status = Number(state.migrationFeeWithdrawStatus);
  if (!Number.isInteger(status) || status < 0 || status > 255) throw new Error('Unknown migration fee withdrawal status');
  return { percent, creatorPercent, partnerClaimable: percent > 0 && creatorPercent < 100 && !(status & PARTNER_MIGRATION_MASK), creatorClaimable: percent > 0 && creatorPercent > 0 && !(status & CREATOR_MIGRATION_MASK) };
}
export function partnerCreationFeeUnclaimed(state) {
  if (state.creationFeeBits !== undefined) return !(Number(state.creationFeeBits) & PARTNER_CREATION_MASK);
  // Unknown layouts are simulated by the SDK rather than guessed as already claimed.
  return true;
}
