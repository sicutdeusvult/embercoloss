//! Ember Curve Guard: a Token-2022 transfer hook for Meteora DBC coins (dynamic-bonding-curve 0.2, `create_config_with_transfer_hook`).
//!
//! Token-2022 calls `Execute` on every transfer of a mint whose TransferHook extension points here. The guard allows exactly two kinds of
//! transfer while it is armed: the curve's vault to a wallet (a buy; the wallet's balance after the transfer must stay within the cap)
//! and a wallet to the curve's vault (a sell). Anything else, in particular a transfer between two wallets, is refused. The DBC program
//! revokes the hook on the mint inside the swap that completes the curve (process_swap.rs `revoke_transfer_hook`), so after graduation
//! this program is never called again for that mint and the token moves freely.
//!
//! Accounts and data:
//!   InitializeExtraAccountMetaList (SPL transfer-hook interface discriminator) · data: disc(8) + max_bps u16 LE
//!     0 extra-account-metas PDA (writable)  seeds ["extra-account-metas", mint]
//!     1 mint (Token-2022, TransferHook = this program)
//!     2 guard PDA (writable)                seeds ["guard", mint]
//!     3 payer (signer, writable)
//!     4 system program
//!     Permissionless, once per mint. max_raw = mint.supply × max_bps / 10_000 at that moment. The launcher puts this instruction in the
//!     launch transaction right after DBC's pool initialization (which creates the mint and mints the supply to the vault), so a coin's cap
//!     is set before anyone can act on the mint and can never be changed.
//!   Execute (SPL transfer-hook interface) · data: disc(8) + amount u64 LE
//!     0 source  1 mint  2 destination  3 owner/delegate  4 extra-account-metas PDA  5 guard PDA (resolved from the list)
//!
//! Guard record (12 bytes): [version u8 = 1][max_raw u64 LE][max_bps u16 LE][bump u8].
#![allow(clippy::arithmetic_side_effects)]
use solana_program::{
    account_info::{next_account_info, AccountInfo},
    entrypoint::ProgramResult,
    msg,
    program::invoke_signed,
    program_error::ProgramError,
    pubkey,
    pubkey::Pubkey,
    rent::Rent,
    system_instruction,
    sysvar::Sysvar,
};
use spl_tlv_account_resolution::{
    account::ExtraAccountMeta, seeds::Seed, state::ExtraAccountMetaList,
};
use spl_token_2022::{
    extension::{
        transfer_hook::{TransferHook, TransferHookAccount},
        BaseStateWithExtensions, StateWithExtensions,
    },
    state::{Account, Mint},
};
use spl_transfer_hook_interface::{
    collect_extra_account_metas_signer_seeds, get_extra_account_metas_address,
    get_extra_account_metas_address_and_bump_seed, instruction::ExecuteInstruction,
};

#[cfg(not(feature = "no-entrypoint"))]
solana_program::entrypoint!(process_instruction);

/// The DBC program's pool authority: the owner of every curve vault (mainnet and devnet share the program id, so the PDA is the same).
pub const DBC_POOL_AUTHORITY: Pubkey = pubkey!("FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM");
/// sha256("spl-transfer-hook-interface:execute")[..8]
pub const EXECUTE_DISCRIMINATOR: [u8; 8] = [105, 37, 101, 197, 75, 251, 102, 26];
/// sha256("spl-transfer-hook-interface:initialize-extra-account-metas")[..8]
pub const INITIALIZE_DISCRIMINATOR: [u8; 8] = [43, 34, 13, 49, 167, 88, 235, 235];
pub const GUARD_SEED: &[u8] = b"guard";
pub const GUARD_LEN: usize = 12;
pub const GUARD_VERSION: u8 = 1;

/// Program errors (the number is what a wallet or explorer shows as `custom program error: 0x…`).
#[repr(u32)]
pub enum GuardError {
    /// 0: the receiving wallet would hold more than the cap
    OverCap = 0,
    /// 1: a transfer between two wallets while the coin is on its curve
    WalletToWallet = 1,
    /// 2: Execute was not called by Token-2022 inside a transfer
    NotTransferring = 2,
    /// 3: an account is not the one the program expects
    WrongAccount = 3,
    /// 4: the mint is not a Token-2022 mint whose transfer hook is this program
    WrongMint = 4,
    /// 5: the guard of this mint already exists
    AlreadyArmed = 5,
    /// 6: max_bps is not between 1 and 10000
    BadCap = 6,
}
impl From<GuardError> for ProgramError {
    fn from(e: GuardError) -> Self {
        ProgramError::Custom(e as u32)
    }
}

pub fn process_instruction(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    input: &[u8],
) -> ProgramResult {
    if input.len() < 8 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let (disc, rest) = input.split_at(8);
    if disc == EXECUTE_DISCRIMINATOR {
        if rest.len() < 8 {
            return Err(ProgramError::InvalidInstructionData);
        }
        let amount = u64::from_le_bytes(rest[..8].try_into().unwrap());
        process_execute(program_id, accounts, input, amount)
    } else if disc == INITIALIZE_DISCRIMINATOR {
        if rest.len() < 2 {
            return Err(ProgramError::InvalidInstructionData);
        }
        let max_bps = u16::from_le_bytes(rest[..2].try_into().unwrap());
        process_initialize(program_id, accounts, max_bps)
    } else {
        Err(ProgramError::InvalidInstructionData)
    }
}

/// The guard record of a mint, as stored in its PDA.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Guard {
    pub max_raw: u64,
    pub max_bps: u16,
    pub bump: u8,
}
impl Guard {
    pub fn unpack(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() < GUARD_LEN || data[0] != GUARD_VERSION {
            return Err(ProgramError::InvalidAccountData);
        }
        Ok(Guard {
            max_raw: u64::from_le_bytes(data[1..9].try_into().unwrap()),
            max_bps: u16::from_le_bytes(data[9..11].try_into().unwrap()),
            bump: data[11],
        })
    }
    pub fn pack(&self, out: &mut [u8]) {
        out[0] = GUARD_VERSION;
        out[1..9].copy_from_slice(&self.max_raw.to_le_bytes());
        out[9..11].copy_from_slice(&self.max_bps.to_le_bytes());
        out[11] = self.bump;
    }
}
pub fn guard_address(mint: &Pubkey, program_id: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[GUARD_SEED, mint.as_ref()], program_id)
}
/// The cap in raw units for a supply and a share in basis points. Pure, no overflow for any u64 supply.
pub fn max_raw_for(supply: u64, max_bps: u16) -> u64 {
    ((supply as u128) * (max_bps as u128) / 10_000u128) as u64
}

fn transferring(account: &StateWithExtensions<Account>) -> bool {
    match account.get_extension::<TransferHookAccount>() {
        Ok(ext) => bool::from(ext.transferring),
        Err(_) => false,
    }
}

fn process_execute(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    input: &[u8],
    amount: u64,
) -> ProgramResult {
    let ai = &mut accounts.iter();
    let source = next_account_info(ai)?;
    let mint = next_account_info(ai)?;
    let destination = next_account_info(ai)?;
    let _owner = next_account_info(ai)?;
    let extra_metas = next_account_info(ai)?;
    let guard = next_account_info(ai)?;
    // the extra-account-meta list of this mint, and the accounts Token-2022 resolved from it, must be exactly ours
    if *extra_metas.key != get_extra_account_metas_address(mint.key, program_id) {
        return Err(GuardError::WrongAccount.into());
    }
    if extra_metas.owner != program_id {
        return Err(GuardError::WrongAccount.into());
    }
    ExtraAccountMetaList::check_account_infos::<ExecuteInstruction>(
        accounts,
        input,
        program_id,
        &extra_metas.try_borrow_data()?,
    )?;
    let (guard_key, _) = guard_address(mint.key, program_id);
    if *guard.key != guard_key || guard.owner != program_id {
        return Err(GuardError::WrongAccount.into());
    }
    let g = Guard::unpack(&guard.try_borrow_data()?)?;
    // Only Token-2022 mid-transfer may call this: both token accounts carry the `transferring` flag then
    let src_data = source.try_borrow_data()?;
    let dst_data = destination.try_borrow_data()?;
    let src = StateWithExtensions::<Account>::unpack(&src_data)?;
    let dst = StateWithExtensions::<Account>::unpack(&dst_data)?;
    if !transferring(&src) || !transferring(&dst) {
        return Err(GuardError::NotTransferring.into());
    }
    if src.base.mint != *mint.key || dst.base.mint != *mint.key {
        return Err(GuardError::WrongMint.into());
    }
    if src.base.owner == DBC_POOL_AUTHORITY {
        // a buy: the curve's vault pays the wallet; the balance Token-2022 already credited must stay within the cap
        if dst.base.amount > g.max_raw {
            msg!(
                "curve guard: {} would hold {} > cap {} ({} bps of the supply)",
                dst.base.owner,
                dst.base.amount,
                g.max_raw,
                g.max_bps
            );
            return Err(GuardError::OverCap.into());
        }
        return Ok(());
    }
    if dst.base.owner == DBC_POOL_AUTHORITY {
        return Ok(());
    } // a sell: the wallet pays the curve's vault
    msg!(
        "curve guard: {} of {} may not move between wallets while the coin is on its curve",
        amount,
        mint.key
    );
    Err(GuardError::WalletToWallet.into())
}

fn process_initialize(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    max_bps: u16,
) -> ProgramResult {
    let ai = &mut accounts.iter();
    let extra_metas = next_account_info(ai)?;
    let mint = next_account_info(ai)?;
    let guard = next_account_info(ai)?;
    let payer = next_account_info(ai)?;
    let system_program = next_account_info(ai)?;
    if !(1..=10_000).contains(&max_bps) {
        return Err(GuardError::BadCap.into());
    }
    if !payer.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if *system_program.key != solana_program::system_program::id() {
        return Err(GuardError::WrongAccount.into());
    }
    // the mint: Token-2022, its transfer hook is this program, and its supply is what the cap is a share of
    if *mint.owner != spl_token_2022::id() {
        return Err(GuardError::WrongMint.into());
    }
    let supply = {
        let data = mint.try_borrow_data()?;
        let m = StateWithExtensions::<Mint>::unpack(&data)?;
        let hook = m
            .get_extension::<TransferHook>()
            .map_err(|_| ProgramError::from(GuardError::WrongMint))?;
        if Option::<Pubkey>::from(hook.program_id) != Some(*program_id) {
            return Err(GuardError::WrongMint.into());
        }
        m.base.supply
    };
    let (metas_key, metas_bump) =
        get_extra_account_metas_address_and_bump_seed(mint.key, program_id);
    if *extra_metas.key != metas_key {
        return Err(GuardError::WrongAccount.into());
    }
    let (guard_key, guard_bump) = guard_address(mint.key, program_id);
    if *guard.key != guard_key {
        return Err(GuardError::WrongAccount.into());
    }
    if !extra_metas.data_is_empty() || !guard.data_is_empty() {
        return Err(GuardError::AlreadyArmed.into());
    }
    let rent = Rent::get()?;
    // 1) the extra-account-meta list: one entry, the guard PDA, found by Token-2022 from the seeds ["guard", mint]
    let metas = [ExtraAccountMeta::new_with_seeds(
        &[
            Seed::Literal {
                bytes: GUARD_SEED.to_vec(),
            },
            Seed::AccountKey { index: 1 },
        ],
        false,
        false,
    )?];
    let metas_len = ExtraAccountMetaList::size_of(metas.len())?;
    let bump_seed = [metas_bump];
    let metas_seeds = collect_extra_account_metas_signer_seeds(mint.key, &bump_seed);
    invoke_signed(
        &system_instruction::create_account(
            payer.key,
            extra_metas.key,
            rent.minimum_balance(metas_len),
            metas_len as u64,
            program_id,
        ),
        &[payer.clone(), extra_metas.clone(), system_program.clone()],
        &[&metas_seeds],
    )?;
    ExtraAccountMetaList::init::<ExecuteInstruction>(
        &mut extra_metas.try_borrow_mut_data()?,
        &metas,
    )?;
    // 2) the guard record
    let guard_bump_seed = [guard_bump];
    let guard_seeds: &[&[u8]] = &[GUARD_SEED, mint.key.as_ref(), &guard_bump_seed];
    invoke_signed(
        &system_instruction::create_account(
            payer.key,
            guard.key,
            rent.minimum_balance(GUARD_LEN),
            GUARD_LEN as u64,
            program_id,
        ),
        &[payer.clone(), guard.clone(), system_program.clone()],
        &[guard_seeds],
    )?;
    let g = Guard {
        max_raw: max_raw_for(supply, max_bps),
        max_bps,
        bump: guard_bump,
    };
    g.pack(&mut guard.try_borrow_mut_data()?);
    msg!(
        "curve guard armed: cap {} ({} bps of supply {})",
        g.max_raw,
        max_bps,
        supply
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn discriminators_match_the_interface() {
        let h = |s: &str| solana_program::hash::hashv(&[s.as_bytes()]).to_bytes()[..8].to_vec();
        assert_eq!(
            h("spl-transfer-hook-interface:execute"),
            EXECUTE_DISCRIMINATOR.to_vec()
        );
        assert_eq!(
            h("spl-transfer-hook-interface:initialize-extra-account-metas"),
            INITIALIZE_DISCRIMINATOR.to_vec()
        );
    }
    #[test]
    fn cap_math() {
        assert_eq!(max_raw_for(1_000_000_000_000_000, 200), 20_000_000_000_000);
        assert_eq!(max_raw_for(u64::MAX, 10_000), u64::MAX);
        assert_eq!(max_raw_for(0, 500), 0);
    }
    #[test]
    fn guard_record_round_trips() {
        let g = Guard {
            max_raw: 12345678901234,
            max_bps: 500,
            bump: 254,
        };
        let mut buf = [0u8; GUARD_LEN];
        g.pack(&mut buf);
        assert_eq!(Guard::unpack(&buf).unwrap(), g);
        assert!(Guard::unpack(&buf[..11]).is_err());
        buf[0] = 2;
        assert!(Guard::unpack(&buf).is_err());
    }
}
