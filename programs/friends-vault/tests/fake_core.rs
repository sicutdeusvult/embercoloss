//! A stand-in for Metaplex Core's `TransferV1`, for the runtime tests: the same account order and data bytes as the real
//! instruction ([asset w][collection][payer s w][authority s][new owner][system program][log wrapper], data [14, 0]), the owner
//! bytes of an AssetV1 ([key u8 = 1][owner 32][update authority tag u8][pubkey 32]) and the Royalties plugin's program allowlist
//! modelled on the owner programs of the authority and of the new owner. The real program is exercised by the local e2e against a
//! mainnet dump of mpl-core (docs/LAUNCH.md); this file only has to agree with it on what friends_vault relies on.
use friends_vault::{CORE_KEY_ASSET_V1, CORE_KEY_COLLECTION_V1, CORE_TRANSFER_V1, MPL_CORE_ID};
use solana_program::{account_info::{next_account_info, AccountInfo}, entrypoint::ProgramResult, program_error::ProgramError, pubkey::Pubkey};

pub const ROYALTY_BLOCKED: u32 = 7777;

/// Collection bytes: [key u8 = 5][update authority 32][allowlist count u8][count * 32 program ids]. An empty allowlist = RuleSet::None.
pub fn collection_data(allowlist: &[Pubkey]) -> Vec<u8> {
    let mut d = vec![CORE_KEY_COLLECTION_V1]; d.extend([1u8; 32]); d.push(allowlist.len() as u8); for p in allowlist { d.extend(p.as_ref()); } d
}

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    if program_id != &MPL_CORE_ID || data != CORE_TRANSFER_V1 { return Err(ProgramError::InvalidInstructionData); }
    let it = &mut accounts.iter();
    let asset = next_account_info(it)?; let collection = next_account_info(it)?; let payer = next_account_info(it)?; let authority = next_account_info(it)?; let new_owner = next_account_info(it)?;
    if asset.owner != program_id || !asset.is_writable { return Err(ProgramError::IllegalOwner); }
    if !payer.is_signer || !authority.is_signer { return Err(ProgramError::MissingRequiredSignature); }
    let mut d = asset.try_borrow_mut_data()?;
    if d.len() < 66 || d[0] != CORE_KEY_ASSET_V1 { return Err(ProgramError::InvalidAccountData); }
    if &d[1..33] != authority.key.as_ref() { return Err(ProgramError::InvalidArgument); }
    if d[33] == 2 { if &d[34..66] != collection.key.as_ref() || collection.owner != program_id { return Err(ProgramError::InvalidArgument); } }
    /* the Royalties rule set on the collection */
    let cd = collection.try_borrow_data()?; if cd.first() != Some(&CORE_KEY_COLLECTION_V1) { return Err(ProgramError::InvalidAccountData); }
    let n = cd[33] as usize; if n > 0 {
        let allowed = (0..n).any(|i| { let o = 34 + i * 32; let p = Pubkey::new_from_array(cd[o..o + 32].try_into().unwrap()); &p == authority.owner || &p == new_owner.owner });
        if !allowed { return Err(ProgramError::Custom(ROYALTY_BLOCKED)); }
    }
    d[1..33].copy_from_slice(new_owner.key.as_ref());
    Ok(())
}
