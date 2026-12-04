//! Ember Friends vault: a fungible coin paired with a fixed collection of Metaplex Core NFTs. One program, one vault per coin
//! (every PDA hangs off ["config", coin_mint]), so Ember's Friends module runs every collection it launches on this one deployment.
//!
//! The Friends are minted ONCE into the escrow. After that nothing is minted or burned: every Friend is either in a wallet, where it
//! is the deed to `unit` coins locked in the vault, or in the escrow, where it waits for the next staker. The coin is an ordinary Ember
//! toll coin (Token-2022 with a transfer fee, 4% on every transfer, written by Meteora at launch); this program never touches the fee
//! and never holds a power over anyone's wallet. Holders can ALWAYS unstake, even while staking is paused.
//!
//! The art lives on chain too (👾 the Friends module): the collection's ATLAS, every trait layer's pixels and palette in the module's
//! compact encoding (see solana/friends-art.mjs), sits in ["atlas", config], written in chunks by the authority and then sealed for
//! good; each Friend's slot carries its 8 trait indices. Image = atlas + traits, deterministic, so anyone can redraw every Friend
//! from the chain alone; the URL in the Core asset is a mirror of that, never the source.
//!
//!   StakeRequest  the user sends `deposit` coins to the vault (`deposit` is `unit` grossed up for the toll, so `unit` lands) and gets a
//!                 ticket; the escrow reserves one Friend for the ticket (available - pending >= 1).
//!   Fulfill       permissionless, from the keeper or the user: after `delay_slots`, a Friend is drawn from the available ones with the
//!                 hash of the slot `request_slot + delay_slots` (unknown when the ticket was taken, so it cannot be sniped) and
//!                 transferred to the ticket's owner through Core `TransferV1`, the escrow PDA signing as the owner.
//!   Unstake       the holder hands the Friend back (Core transfer, the holder signing) and the vault pays `unit` coins out
//!                 (the toll takes its 4% on the way, as on every transfer of the coin).
//!   Reroll        the holder hands the Friend back and takes a new ticket without moving coins: the next draw gives another Friend.
//!   RegisterAsset once per Friend after the collection is minted into the escrow: the asset joins the registry and gets its slot
//!                 record, with its 8 trait indices (0xff = no trait in that layer).
//!   CreateAtlas / WriteAtlas / SealAtlas  the authority stores the collection's art bytes once (any offset, any order, before the seal)
//!                 and seals them; a sealed atlas never changes again. Reads need no instruction.
//!   Initialize, SetFees, SetAuthority (None = renounced), SetPaused: the authority's three dials; it can never move a coin or a Friend.
//!
//! Accounts (PDAs on this program):
//!   config    ["config", coin_mint]                  CONFIG_LEN bytes
//!   escrow    ["escrow", config]                     1 byte (version), owned by this program: owns the Friends in the escrow and the vault token account
//!   registry  ["registry", config]                   [version u8][total u16][count u16][assets total*32][available total*2]
//!   slot      ["slot", config, asset]                SLOT_LEN bytes (the 8 trait indices at the end)
//!   ticket    ["ticket", config, owner, nonce u64]   TICKET_LEN bytes
//!   atlas     ["atlas", config]                      [version u8][bump u8][sealed u8][reserved u8][len u32][bytes size]
//!   vault     the escrow's associated token account of the coin (Token-2022), created by the client before Initialize
//!
//! Instruction data (little-endian), first byte = tag:
//!   0 Initialize   [unit u64][deposit u64][total u16][delay_slots u8][stake_fee u64][unstake_fee u64][reroll_fee u64]
//!   1 RegisterAsset[index u16][traits 8 x u8]
//!   2 StakeRequest [nonce u64]
//!   3 Fulfill
//!   4 Unstake
//!   5 Reroll       [nonce u64]
//!   6 SetFees      [stake_fee u64][unstake_fee u64][reroll_fee u64]
//!   7 SetAuthority [tag u8][pubkey 32 when tag = 1]
//!   8 SetPaused    [paused u8]
//!   9 CreateAtlas  [size u32]                 authority(s w) config atlas(w) system
//!  10 WriteAtlas   [offset u32][bytes...]     authority(s) config atlas(w)
//!  11 SealAtlas    []                         authority(s) config atlas(w)
//! `solana/friends-vault.mjs` (Ember) mirrors every layout and encoding byte for byte (tested against the vectors in `tests/`).
#![allow(clippy::arithmetic_side_effects)]
use solana_program::{
    account_info::{next_account_info, AccountInfo},
    clock::Clock,
    entrypoint::ProgramResult,
    hash::hashv,
    instruction::{AccountMeta, Instruction},
    msg,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey,
    pubkey::Pubkey,
    rent::Rent,
    system_instruction, system_program,
    sysvar::Sysvar,
};
use spl_token_2022::{
    extension::{transfer_fee::TransferFeeConfig, BaseStateWithExtensions, StateWithExtensions},
    state::{Account as TokenAccount, Mint},
};

#[cfg(not(feature = "no-entrypoint"))]
solana_program::entrypoint!(process_instruction);

/// Metaplex Core (the NFT program; not a token program, so this program can move a Friend by CPI with the escrow PDA as the owner).
pub const MPL_CORE_ID: Pubkey = pubkey!("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
pub const TOKEN_2022_ID: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
pub const ATA_PROGRAM_ID: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
pub const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");

pub const CONFIG_SEED: &[u8] = b"config";
pub const ESCROW_SEED: &[u8] = b"escrow";
pub const REGISTRY_SEED: &[u8] = b"registry";
pub const SLOT_SEED: &[u8] = b"slot";
pub const TICKET_SEED: &[u8] = b"ticket";
pub const ATLAS_SEED: &[u8] = b"atlas";

pub const VERSION: u8 = 1;
pub const MAX_TOTAL: u16 = 2000;
/// The atlas: at most this many art bytes (an 8-layer 32x32 collection is well under 40 KB in the module's encoding).
pub const MAX_ATLAS_LEN: u32 = 65_536;
pub const ATLAS_HEADER_LEN: usize = 8;
pub const TRAITS: usize = 8;
pub const NO_TRAIT: u8 = 0xff;
/// Core `TransferV1`: discriminator 14, then `Option<CompressionProof>` = None (0).
pub const CORE_TRANSFER_V1: [u8; 2] = [14, 0];
/// Core account keys (first byte of an account's data).
pub const CORE_KEY_ASSET_V1: u8 = 1;
pub const CORE_KEY_COLLECTION_V1: u8 = 5;
/// Core `UpdateAuthority` tags: 0 None, 1 Address(pubkey), 2 Collection(pubkey).
pub const CORE_UA_COLLECTION: u8 = 2;

// ------------------------------------------------------------------------------------------------ layouts
pub const CONFIG_LEN: usize = 1 + 1 + 1 + 1 + 1 + 1 + 1 + 32 + 32 + 32 + 32 + 32 + 8 + 8 + 2 + 2 + 2 + 2 + 1 + 8 + 8 + 8 + 8 + 8 + 8 + 8;
pub const SLOT_LEN: usize = 1 + 1 + 2 + 1 + 32 + 4 + 8 + 32 + TRAITS;
pub const TICKET_LEN: usize = 1 + 1 + 1 + 32 + 8 + 8 + 8;
pub const REGISTRY_HEADER_LEN: usize = 1 + 2 + 2;
pub const fn registry_len(total: u16) -> usize { REGISTRY_HEADER_LEN + (total as usize) * 32 + (total as usize) * 2 }

/// Config: [version][bump][escrow_bump][registry_bump][paused][decimals][authority_tag][authority 32][coin_mint 32][collection 32]
///         [treasury 32][vault 32][unit u64][deposit u64][total u16][available u16][staked u16][pending u16][delay_slots u8]
///         [stake_fee u64][unstake_fee u64][reroll_fee u64][stakes u64][unstakes u64][rerolls u64][created_at i64]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub version: u8,
    pub bump: u8,
    pub escrow_bump: u8,
    pub registry_bump: u8,
    pub paused: bool,
    pub decimals: u8,
    pub authority: Option<Pubkey>,
    pub coin_mint: Pubkey,
    pub collection: Pubkey,
    pub treasury: Pubkey,
    pub vault: Pubkey,
    pub unit: u64,
    pub deposit: u64,
    pub total: u16,
    pub available: u16,
    pub staked: u16,
    pub pending: u16,
    pub delay_slots: u8,
    pub stake_fee: u64,
    pub unstake_fee: u64,
    pub reroll_fee: u64,
    pub stakes: u64,
    pub unstakes: u64,
    pub rerolls: u64,
    pub created_at: i64,
}

impl Config {
    pub fn pack(&self, out: &mut [u8]) -> Result<(), ProgramError> {
        if out.len() != CONFIG_LEN { return Err(VaultError::BadAccount.into()); }
        let mut w = Writer::new(out);
        w.u8(self.version); w.u8(self.bump); w.u8(self.escrow_bump); w.u8(self.registry_bump); w.u8(self.paused as u8); w.u8(self.decimals);
        match self.authority { Some(a) => { w.u8(1); w.key(&a); } None => { w.u8(0); w.key(&Pubkey::default()); } }
        w.key(&self.coin_mint); w.key(&self.collection); w.key(&self.treasury); w.key(&self.vault);
        w.u64(self.unit); w.u64(self.deposit); w.u16(self.total); w.u16(self.available); w.u16(self.staked); w.u16(self.pending); w.u8(self.delay_slots);
        w.u64(self.stake_fee); w.u64(self.unstake_fee); w.u64(self.reroll_fee); w.u64(self.stakes); w.u64(self.unstakes); w.u64(self.rerolls); w.i64(self.created_at);
        Ok(())
    }
    pub fn unpack(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() != CONFIG_LEN || data[0] != VERSION { return Err(VaultError::BadAccount.into()); }
        let mut r = Reader::new(data);
        let version = r.u8(); let bump = r.u8(); let escrow_bump = r.u8(); let registry_bump = r.u8(); let paused = r.u8() != 0; let decimals = r.u8();
        let tag = r.u8(); let key = r.key(); let authority = if tag == 1 { Some(key) } else { None };
        let coin_mint = r.key(); let collection = r.key(); let treasury = r.key(); let vault = r.key();
        let unit = r.u64(); let deposit = r.u64(); let total = r.u16(); let available = r.u16(); let staked = r.u16(); let pending = r.u16(); let delay_slots = r.u8();
        let stake_fee = r.u64(); let unstake_fee = r.u64(); let reroll_fee = r.u64(); let stakes = r.u64(); let unstakes = r.u64(); let rerolls = r.u64(); let created_at = r.i64();
        Ok(Self { version, bump, escrow_bump, registry_bump, paused, decimals, authority, coin_mint, collection, treasury, vault, unit, deposit, total, available, staked, pending, delay_slots, stake_fee, unstake_fee, reroll_fee, stakes, unstakes, rerolls, created_at })
    }
}

/// Slot: [version][bump][index u16][state u8: 0 available, 1 staked][asset 32][times_staked u32][staked_at i64][last_owner 32][traits 8 x u8]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Slot { pub version: u8, pub bump: u8, pub index: u16, pub state: u8, pub asset: Pubkey, pub times_staked: u32, pub staked_at: i64, pub last_owner: Pubkey, pub traits: [u8; TRAITS] }
pub const SLOT_AVAILABLE: u8 = 0;
pub const SLOT_STAKED: u8 = 1;
impl Slot {
    pub fn pack(&self, out: &mut [u8]) -> Result<(), ProgramError> {
        if out.len() != SLOT_LEN { return Err(VaultError::BadAccount.into()); }
        let mut w = Writer::new(out); w.u8(self.version); w.u8(self.bump); w.u16(self.index); w.u8(self.state); w.key(&self.asset); w.u32(self.times_staked); w.i64(self.staked_at); w.key(&self.last_owner); w.put(&self.traits); Ok(())
    }
    pub fn unpack(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() != SLOT_LEN || data[0] != VERSION { return Err(VaultError::BadAccount.into()); }
        let mut r = Reader::new(data); Ok(Self { version: r.u8(), bump: r.u8(), index: r.u16(), state: r.u8(), asset: r.key(), times_staked: r.u32(), staked_at: r.i64(), last_owner: r.key(), traits: r.take(TRAITS).try_into().unwrap() })
    }
}

/// The atlas header: [version][bump][sealed][reserved][len u32], then `size` bytes of art. `len` is the highest byte written + 1.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AtlasHeader { pub version: u8, pub bump: u8, pub sealed: bool, pub len: u32 }
impl AtlasHeader {
    pub fn pack(&self, out: &mut [u8]) -> Result<(), ProgramError> {
        if out.len() < ATLAS_HEADER_LEN { return Err(VaultError::BadAccount.into()); }
        let mut w = Writer::new(&mut out[..ATLAS_HEADER_LEN]); w.u8(self.version); w.u8(self.bump); w.u8(self.sealed as u8); w.u8(0); w.u32(self.len); Ok(())
    }
    pub fn unpack(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() < ATLAS_HEADER_LEN || data[0] != VERSION { return Err(VaultError::BadAccount.into()); }
        let mut r = Reader::new(data); let version = r.u8(); let bump = r.u8(); let sealed = r.u8() != 0; let _ = r.u8(); let len = r.u32();
        Ok(Self { version, bump, sealed, len })
    }
    /// The art bytes an account holds (its size is the account's length minus the header).
    pub fn size_of(data: &[u8]) -> u32 { data.len().saturating_sub(ATLAS_HEADER_LEN) as u32 }
}

/// Ticket: [version][bump][kind u8: 0 stake, 1 reroll][owner 32][request_slot u64][nonce u64][created_at i64]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ticket { pub version: u8, pub bump: u8, pub kind: u8, pub owner: Pubkey, pub request_slot: u64, pub nonce: u64, pub created_at: i64 }
pub const TICKET_STAKE: u8 = 0;
pub const TICKET_REROLL: u8 = 1;
impl Ticket {
    pub fn pack(&self, out: &mut [u8]) -> Result<(), ProgramError> {
        if out.len() != TICKET_LEN { return Err(VaultError::BadAccount.into()); }
        let mut w = Writer::new(out); w.u8(self.version); w.u8(self.bump); w.u8(self.kind); w.key(&self.owner); w.u64(self.request_slot); w.u64(self.nonce); w.i64(self.created_at); Ok(())
    }
    pub fn unpack(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() != TICKET_LEN || data[0] != VERSION { return Err(VaultError::BadAccount.into()); }
        let mut r = Reader::new(data); Ok(Self { version: r.u8(), bump: r.u8(), kind: r.u8(), owner: r.key(), request_slot: r.u64(), nonce: r.u64(), created_at: r.i64() })
    }
}

/// The registry, read and written in place: [version][total u16][count u16][assets total*32][available count*2 of indices into assets].
pub struct Registry<'a> { data: &'a mut [u8], pub total: u16 }
impl<'a> Registry<'a> {
    pub fn init(data: &'a mut [u8], total: u16) -> Result<Self, ProgramError> {
        if data.len() != registry_len(total) { return Err(VaultError::BadAccount.into()); }
        data[0] = VERSION; data[1..3].copy_from_slice(&total.to_le_bytes()); data[3..5].copy_from_slice(&0u16.to_le_bytes());
        Ok(Self { data, total })
    }
    pub fn open(data: &'a mut [u8]) -> Result<Self, ProgramError> {
        if data.len() < REGISTRY_HEADER_LEN || data[0] != VERSION { return Err(VaultError::BadAccount.into()); }
        let total = u16::from_le_bytes([data[1], data[2]]);
        if data.len() != registry_len(total) { return Err(VaultError::BadAccount.into()); }
        Ok(Self { data, total })
    }
    pub fn count(&self) -> u16 { u16::from_le_bytes([self.data[3], self.data[4]]) }
    fn set_count(&mut self, n: u16) { self.data[3..5].copy_from_slice(&n.to_le_bytes()); }
    fn asset_off(&self, i: u16) -> usize { REGISTRY_HEADER_LEN + (i as usize) * 32 }
    fn avail_off(&self, i: u16) -> usize { REGISTRY_HEADER_LEN + (self.total as usize) * 32 + (i as usize) * 2 }
    pub fn asset(&self, i: u16) -> Pubkey { let o = self.asset_off(i); Pubkey::new_from_array(self.data[o..o + 32].try_into().unwrap()) }
    pub fn set_asset(&mut self, i: u16, key: &Pubkey) { let o = self.asset_off(i); self.data[o..o + 32].copy_from_slice(key.as_ref()); }
    pub fn available_at(&self, pos: u16) -> u16 { let o = self.avail_off(pos); u16::from_le_bytes([self.data[o], self.data[o + 1]]) }
    fn set_available_at(&mut self, pos: u16, idx: u16) { let o = self.avail_off(pos); self.data[o..o + 2].copy_from_slice(&idx.to_le_bytes()); }
    pub fn push_available(&mut self, idx: u16) -> Result<(), ProgramError> {
        let n = self.count(); if n >= self.total { return Err(VaultError::Overflow.into()); }
        self.set_available_at(n, idx); self.set_count(n + 1); Ok(())
    }
    /// Remove the entry at `pos` by moving the last one into its place (order does not matter: the draw is uniform over positions).
    pub fn remove_available_at(&mut self, pos: u16) -> Result<u16, ProgramError> {
        let n = self.count(); if pos >= n { return Err(VaultError::BadAccount.into()); }
        let idx = self.available_at(pos); let last = self.available_at(n - 1); self.set_available_at(pos, last); self.set_count(n - 1); Ok(idx)
    }
    pub fn is_available(&self, idx: u16) -> bool { (0..self.count()).any(|p| self.available_at(p) == idx) }
}

// ------------------------------------------------------------------------------------------------ errors
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum VaultError {
    InvalidPda = 0,
    AlreadyInitialized = 1,
    Unauthorized = 2,
    WrongMint = 3,
    NotCoreAsset = 4,
    AssetNotInCollection = 5,
    AssetNotInEscrow = 6,
    IndexTaken = 7,
    IndexOutOfRange = 8,
    Paused = 9,
    NoneAvailable = 10,
    DepositShort = 11,
    TooEarly = 12,
    WrongAsset = 13,
    SlotNotStaked = 14,
    SlotNotAvailable = 15,
    NotOwner = 16,
    BadParams = 17,
    TicketMismatch = 18,
    Overflow = 19,
    BadAccount = 20,
    NotCollection = 21,
    WrongVault = 22,
    WrongProgram = 23,
    AtlasSealed = 24,
    AtlasRange = 25,
}
impl From<VaultError> for ProgramError { fn from(e: VaultError) -> Self { ProgramError::Custom(e as u32) } }

// ------------------------------------------------------------------------------------------------ instructions
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VaultInstruction {
    Initialize { unit: u64, deposit: u64, total: u16, delay_slots: u8, stake_fee: u64, unstake_fee: u64, reroll_fee: u64 },
    RegisterAsset { index: u16, traits: [u8; TRAITS] },
    StakeRequest { nonce: u64 },
    Fulfill,
    Unstake,
    Reroll { nonce: u64 },
    SetFees { stake_fee: u64, unstake_fee: u64, reroll_fee: u64 },
    SetAuthority { authority: Option<Pubkey> },
    SetPaused { paused: bool },
    CreateAtlas { size: u32 },
    WriteAtlas { offset: u32, data: Vec<u8> },
    SealAtlas,
}
impl VaultInstruction {
    pub fn pack(&self) -> Vec<u8> {
        let mut v = Vec::with_capacity(48);
        match self {
            Self::Initialize { unit, deposit, total, delay_slots, stake_fee, unstake_fee, reroll_fee } => { v.push(0); v.extend(unit.to_le_bytes()); v.extend(deposit.to_le_bytes()); v.extend(total.to_le_bytes()); v.push(*delay_slots); v.extend(stake_fee.to_le_bytes()); v.extend(unstake_fee.to_le_bytes()); v.extend(reroll_fee.to_le_bytes()); }
            Self::RegisterAsset { index, traits } => { v.push(1); v.extend(index.to_le_bytes()); v.extend(traits); }
            Self::StakeRequest { nonce } => { v.push(2); v.extend(nonce.to_le_bytes()); }
            Self::Fulfill => v.push(3),
            Self::Unstake => v.push(4),
            Self::Reroll { nonce } => { v.push(5); v.extend(nonce.to_le_bytes()); }
            Self::SetFees { stake_fee, unstake_fee, reroll_fee } => { v.push(6); v.extend(stake_fee.to_le_bytes()); v.extend(unstake_fee.to_le_bytes()); v.extend(reroll_fee.to_le_bytes()); }
            Self::SetAuthority { authority } => { v.push(7); match authority { Some(a) => { v.push(1); v.extend(a.as_ref()); } None => v.push(0) } }
            Self::SetPaused { paused } => { v.push(8); v.push(*paused as u8); }
            Self::CreateAtlas { size } => { v.push(9); v.extend(size.to_le_bytes()); }
            Self::WriteAtlas { offset, data } => { v.push(10); v.extend(offset.to_le_bytes()); v.extend(data); }
            Self::SealAtlas => v.push(11),
        }
        v
    }
    pub fn unpack(data: &[u8]) -> Result<Self, ProgramError> {
        let (&tag, rest) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?;
        let mut r = Reader::new(rest);
        let need = |n: usize| if rest.len() >= n { Ok(()) } else { Err(ProgramError::InvalidInstructionData) };
        Ok(match tag {
            0 => { need(8 + 8 + 2 + 1 + 24)?; Self::Initialize { unit: r.u64(), deposit: r.u64(), total: r.u16(), delay_slots: r.u8(), stake_fee: r.u64(), unstake_fee: r.u64(), reroll_fee: r.u64() } }
            1 => { need(2 + TRAITS)?; Self::RegisterAsset { index: r.u16(), traits: r.take(TRAITS).try_into().unwrap() } }
            2 => { need(8)?; Self::StakeRequest { nonce: r.u64() } }
            3 => Self::Fulfill,
            4 => Self::Unstake,
            5 => { need(8)?; Self::Reroll { nonce: r.u64() } }
            6 => { need(24)?; Self::SetFees { stake_fee: r.u64(), unstake_fee: r.u64(), reroll_fee: r.u64() } }
            7 => { need(1)?; let t = r.u8(); if t == 1 { need(33)?; Self::SetAuthority { authority: Some(r.key()) } } else { Self::SetAuthority { authority: None } } }
            8 => { need(1)?; Self::SetPaused { paused: r.u8() != 0 } }
            9 => { need(4)?; Self::CreateAtlas { size: r.u32() } }
            10 => { need(4)?; let offset = r.u32(); Self::WriteAtlas { offset, data: rest[4..].to_vec() } }
            11 => Self::SealAtlas,
            _ => return Err(ProgramError::InvalidInstructionData),
        })
    }
}

// ------------------------------------------------------------------------------------------------ pdas
pub fn config_pda(program_id: &Pubkey, coin_mint: &Pubkey) -> (Pubkey, u8) { Pubkey::find_program_address(&[CONFIG_SEED, coin_mint.as_ref()], program_id) }
pub fn escrow_pda(program_id: &Pubkey, config: &Pubkey) -> (Pubkey, u8) { Pubkey::find_program_address(&[ESCROW_SEED, config.as_ref()], program_id) }
pub fn registry_pda(program_id: &Pubkey, config: &Pubkey) -> (Pubkey, u8) { Pubkey::find_program_address(&[REGISTRY_SEED, config.as_ref()], program_id) }
pub fn slot_pda(program_id: &Pubkey, config: &Pubkey, asset: &Pubkey) -> (Pubkey, u8) { Pubkey::find_program_address(&[SLOT_SEED, config.as_ref(), asset.as_ref()], program_id) }
pub fn ticket_pda(program_id: &Pubkey, config: &Pubkey, owner: &Pubkey, nonce: u64) -> (Pubkey, u8) { Pubkey::find_program_address(&[TICKET_SEED, config.as_ref(), owner.as_ref(), &nonce.to_le_bytes()], program_id) }
pub fn atlas_pda(program_id: &Pubkey, config: &Pubkey) -> (Pubkey, u8) { Pubkey::find_program_address(&[ATLAS_SEED, config.as_ref()], program_id) }
/// An owner's associated token account of the coin (Token-2022): the vault is the escrow's, the payout goes to the holder's.
pub fn vault_ata(escrow: &Pubkey, coin_mint: &Pubkey) -> Pubkey { Pubkey::find_program_address(&[escrow.as_ref(), TOKEN_2022_ID.as_ref(), coin_mint.as_ref()], &ATA_PROGRAM_ID).0 }

// ------------------------------------------------------------------------------------------------ the draw
/// The slot hash the draw of a ticket uses: the hash of the newest slot at or before `request_slot + delay` that is still in the
/// SlotHashes sysvar. Unknown when the ticket was taken, so the draw cannot be aimed; the keeper fulfils within seconds, so the
/// fallback for a ticket older than the sysvar's window (the newest hash) is a convenience, not a lever.
/// Returns None while no slot after `request_slot` has a hash yet (fulfil later).
pub fn draw_hash(slot_hashes: &[u8], request_slot: u64, delay: u8) -> Option<[u8; 32]> {
    if slot_hashes.len() < 8 { return None; }
    let n = u64::from_le_bytes(slot_hashes[0..8].try_into().unwrap()) as usize;
    if n == 0 || slot_hashes.len() < 8 + n * 40 { return None; }
    let target = request_slot.saturating_add(delay as u64);
    let entry = |i: usize| -> (u64, [u8; 32]) { let o = 8 + i * 40; (u64::from_le_bytes(slot_hashes[o..o + 8].try_into().unwrap()), slot_hashes[o + 8..o + 40].try_into().unwrap()) };
    let (newest_slot, newest_hash) = entry(0);
    if newest_slot <= request_slot { return None; }
    /* entries are sorted newest first: the first one at or below the target is the draw */
    for i in 0..n { let (s, h) = entry(i); if s <= target { return if s > request_slot { Some(h) } else { None }; } }
    /* every entry is newer than the target: the ticket is older than the window */
    Some(newest_hash)
}
/// Position among the available Friends: uniform over the registry's available list.
pub fn draw_position(hash: &[u8; 32], ticket: &Pubkey, available: u16) -> u16 {
    let seed = hashv(&[hash, ticket.as_ref()]).to_bytes();
    (u64::from_le_bytes(seed[0..8].try_into().unwrap()) % (available as u64)) as u16
}

// ------------------------------------------------------------------------------------------------ core helpers
/// A Core asset's owner and collection, read from the account's bytes: [key u8 = 1][owner 32][update_authority tag u8][pubkey 32 when tag != 0].
pub fn core_asset(data: &[u8]) -> Result<(Pubkey, Option<Pubkey>), ProgramError> {
    if data.len() < 34 || data[0] != CORE_KEY_ASSET_V1 { return Err(VaultError::NotCoreAsset.into()); }
    let owner = Pubkey::new_from_array(data[1..33].try_into().unwrap());
    let collection = if data[33] == CORE_UA_COLLECTION { if data.len() < 66 { return Err(VaultError::NotCoreAsset.into()); } Some(Pubkey::new_from_array(data[34..66].try_into().unwrap())) } else { None };
    Ok((owner, collection))
}
fn check_asset(asset: &AccountInfo, expect_owner: &Pubkey, collection: &Pubkey) -> ProgramResult {
    if asset.owner != &MPL_CORE_ID { return Err(VaultError::NotCoreAsset.into()); }
    let (owner, coll) = core_asset(&asset.try_borrow_data()?)?;
    if coll != Some(*collection) { return Err(VaultError::AssetNotInCollection.into()); }
    if &owner != expect_owner { return Err(VaultError::NotOwner.into()); }
    Ok(())
}
/// Core `TransferV1`: [asset w][collection][payer s w][authority s][new_owner][system program][log wrapper = Core (none)], data [14, 0].
fn core_transfer_ix(asset: &Pubkey, collection: &Pubkey, payer: &Pubkey, authority: &Pubkey, new_owner: &Pubkey) -> Instruction {
    Instruction { program_id: MPL_CORE_ID, accounts: vec![AccountMeta::new(*asset, false), AccountMeta::new_readonly(*collection, false), AccountMeta::new(*payer, true), AccountMeta::new_readonly(*authority, true), AccountMeta::new_readonly(*new_owner, false), AccountMeta::new_readonly(system_program::ID, false), AccountMeta::new_readonly(MPL_CORE_ID, false)], data: CORE_TRANSFER_V1.to_vec() }
}

fn token_amount(acc: &AccountInfo) -> Result<u64, ProgramError> {
    let data = acc.try_borrow_data()?; let st = StateWithExtensions::<TokenAccount>::unpack(&data)?; Ok(st.base.amount)
}
/// What a transfer of `amount` of this mint leaves in the destination after the transfer fee, by the mint's current fee schedule.
pub fn net_after_fee(mint_data: &[u8], amount: u64, epoch: u64) -> Result<u64, ProgramError> {
    let st = StateWithExtensions::<Mint>::unpack(mint_data)?;
    let fee = match st.get_extension::<TransferFeeConfig>() { Ok(cfg) => cfg.calculate_epoch_fee(epoch, amount).ok_or(VaultError::Overflow)?, Err(_) => 0 };
    amount.checked_sub(fee).ok_or_else(|| VaultError::Overflow.into())
}

/// Create a PDA account. An address that already holds lamports (someone sent SOL to it) cannot be created with `create_account`,
/// so it is topped up to rent, allocated and assigned instead.
fn create_pda<'a>(payer: &AccountInfo<'a>, new: &AccountInfo<'a>, system: &AccountInfo<'a>, owner: &Pubkey, len: usize, seeds: &[&[u8]]) -> ProgramResult {
    let rent = Rent::get()?.minimum_balance(len);
    if new.lamports() == 0 { return invoke_signed(&system_instruction::create_account(payer.key, new.key, rent, len as u64, owner), &[payer.clone(), new.clone(), system.clone()], &[seeds]); }
    let need = rent.saturating_sub(new.lamports()); if need > 0 { invoke(&system_instruction::transfer(payer.key, new.key, need), &[payer.clone(), new.clone(), system.clone()])?; }
    invoke_signed(&system_instruction::allocate(new.key, len as u64), &[new.clone(), system.clone()], &[seeds])?;
    invoke_signed(&system_instruction::assign(new.key, owner), &[new.clone(), system.clone()], &[seeds])
}
fn pay_fee<'a>(from: &AccountInfo<'a>, to: &AccountInfo<'a>, system: &AccountInfo<'a>, lamports: u64) -> ProgramResult {
    if lamports == 0 { return Ok(()); }
    invoke(&system_instruction::transfer(from.key, to.key, lamports), &[from.clone(), to.clone(), system.clone()])
}
fn close_into<'a>(closing: &AccountInfo<'a>, to: &AccountInfo<'a>) -> ProgramResult {
    let lamports = closing.lamports(); **to.try_borrow_mut_lamports()? += lamports; **closing.try_borrow_mut_lamports()? = 0;
    closing.assign(&system_program::ID); closing.realloc(0, false)?; Ok(())
}
fn expect_key(info: &AccountInfo, key: &Pubkey, err: VaultError) -> ProgramResult { if info.key == key { Ok(()) } else { Err(err.into()) } }
fn expect_signer(info: &AccountInfo) -> ProgramResult { if info.is_signer { Ok(()) } else { Err(ProgramError::MissingRequiredSignature) } }
fn authority_of(config: &Config, signer: &AccountInfo) -> ProgramResult {
    expect_signer(signer)?; match config.authority { Some(a) if &a == signer.key => Ok(()), _ => Err(VaultError::Unauthorized.into()) }
}
fn load_config(program_id: &Pubkey, info: &AccountInfo) -> Result<Config, ProgramError> {
    if info.owner != program_id { return Err(VaultError::BadAccount.into()); }
    let cfg = Config::unpack(&info.try_borrow_data()?)?;
    let (pda, _) = config_pda(program_id, &cfg.coin_mint); if info.key != &pda { return Err(VaultError::InvalidPda.into()); }
    Ok(cfg)
}
fn save_config(info: &AccountInfo, cfg: &Config) -> ProgramResult { cfg.pack(&mut info.try_borrow_mut_data()?) }

// ------------------------------------------------------------------------------------------------ processor
pub fn process_instruction(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    match VaultInstruction::unpack(data)? {
        VaultInstruction::Initialize { unit, deposit, total, delay_slots, stake_fee, unstake_fee, reroll_fee } => initialize(program_id, accounts, unit, deposit, total, delay_slots, [stake_fee, unstake_fee, reroll_fee]),
        VaultInstruction::RegisterAsset { index, traits } => register_asset(program_id, accounts, index, traits),
        VaultInstruction::StakeRequest { nonce } => stake_request(program_id, accounts, nonce),
        VaultInstruction::Fulfill => fulfill(program_id, accounts),
        VaultInstruction::Unstake => unstake(program_id, accounts),
        VaultInstruction::Reroll { nonce } => reroll(program_id, accounts, nonce),
        VaultInstruction::SetFees { stake_fee, unstake_fee, reroll_fee } => set_fees(program_id, accounts, [stake_fee, unstake_fee, reroll_fee]),
        VaultInstruction::SetAuthority { authority } => set_authority(program_id, accounts, authority),
        VaultInstruction::SetPaused { paused } => set_paused(program_id, accounts, paused),
        VaultInstruction::CreateAtlas { size } => create_atlas(program_id, accounts, size),
        VaultInstruction::WriteAtlas { offset, data } => write_atlas(program_id, accounts, offset, &data),
        VaultInstruction::SealAtlas => seal_atlas(program_id, accounts),
    }
}

fn initialize(program_id: &Pubkey, accounts: &[AccountInfo], unit: u64, deposit: u64, total: u16, delay_slots: u8, fees: [u64; 3]) -> ProgramResult {
    let it = &mut accounts.iter();
    let authority = next_account_info(it)?; let config = next_account_info(it)?; let registry = next_account_info(it)?; let escrow = next_account_info(it)?;
    let coin_mint = next_account_info(it)?; let collection = next_account_info(it)?; let vault = next_account_info(it)?; let treasury = next_account_info(it)?; let system = next_account_info(it)?;
    expect_signer(authority)?; expect_key(system, &system_program::ID, VaultError::WrongProgram)?;
    if unit == 0 || deposit < unit || total == 0 || total > MAX_TOTAL { return Err(VaultError::BadParams.into()); }
    let (config_key, bump) = config_pda(program_id, coin_mint.key); expect_key(config, &config_key, VaultError::InvalidPda)?;
    let (escrow_key, escrow_bump) = escrow_pda(program_id, &config_key); expect_key(escrow, &escrow_key, VaultError::InvalidPda)?;
    let (registry_key, registry_bump) = registry_pda(program_id, &config_key); expect_key(registry, &registry_key, VaultError::InvalidPda)?;
    if !config.data_is_empty() || !registry.data_is_empty() || !escrow.data_is_empty() { return Err(VaultError::AlreadyInitialized.into()); }
    if coin_mint.owner != &TOKEN_2022_ID { return Err(VaultError::WrongMint.into()); }
    let decimals = { let d = coin_mint.try_borrow_data()?; let st = StateWithExtensions::<Mint>::unpack(&d)?; st.base.decimals };
    /* the deposit must leave at least `unit` in the vault after the coin's transfer fee, by the fee schedule on the mint today */
    let epoch = Clock::get()?.epoch; let net = net_after_fee(&coin_mint.try_borrow_data()?, deposit, epoch)?; if net < unit { msg!("deposit {} leaves {} after the transfer fee, under the unit {}", deposit, net, unit); return Err(VaultError::DepositShort.into()); }
    if collection.owner != &MPL_CORE_ID || collection.try_borrow_data()?.first().copied() != Some(CORE_KEY_COLLECTION_V1) { return Err(VaultError::NotCollection.into()); }
    /* the vault: the escrow's associated token account of the coin, created by the client */
    expect_key(vault, &vault_ata(&escrow_key, coin_mint.key), VaultError::WrongVault)?;
    if vault.owner != &TOKEN_2022_ID { return Err(VaultError::WrongVault.into()); }
    { let d = vault.try_borrow_data()?; let st = StateWithExtensions::<TokenAccount>::unpack(&d)?; if st.base.owner != escrow_key || &st.base.mint != coin_mint.key { return Err(VaultError::WrongVault.into()); } }
    create_pda(authority, config, system, program_id, CONFIG_LEN, &[CONFIG_SEED, coin_mint.key.as_ref(), &[bump]])?;
    create_pda(authority, registry, system, program_id, registry_len(total), &[REGISTRY_SEED, config_key.as_ref(), &[registry_bump]])?;
    create_pda(authority, escrow, system, program_id, 1, &[ESCROW_SEED, config_key.as_ref(), &[escrow_bump]])?; escrow.try_borrow_mut_data()?[0] = VERSION;
    Registry::init(&mut registry.try_borrow_mut_data()?, total)?;
    let cfg = Config { version: VERSION, bump, escrow_bump, registry_bump, paused: false, decimals, authority: Some(*authority.key), coin_mint: *coin_mint.key, collection: *collection.key, treasury: *treasury.key, vault: *vault.key, unit, deposit, total, available: 0, staked: 0, pending: 0, delay_slots, stake_fee: fees[0], unstake_fee: fees[1], reroll_fee: fees[2], stakes: 0, unstakes: 0, rerolls: 0, created_at: Clock::get()?.unix_timestamp };
    save_config(config, &cfg)?;
    msg!("friends vault: {} Friends, unit {}, deposit {}, delay {} slots", total, unit, deposit, delay_slots);
    Ok(())
}

fn register_asset(program_id: &Pubkey, accounts: &[AccountInfo], index: u16, traits: [u8; TRAITS]) -> ProgramResult {
    let it = &mut accounts.iter();
    let authority = next_account_info(it)?; let config = next_account_info(it)?; let registry = next_account_info(it)?; let slot = next_account_info(it)?; let asset = next_account_info(it)?; let escrow = next_account_info(it)?; let system = next_account_info(it)?;
    let mut cfg = load_config(program_id, config)?; authority_of(&cfg, authority)?; expect_key(system, &system_program::ID, VaultError::WrongProgram)?;
    expect_key(registry, &registry_pda(program_id, config.key).0, VaultError::InvalidPda)?;
    let (escrow_key, _) = escrow_pda(program_id, config.key); expect_key(escrow, &escrow_key, VaultError::InvalidPda)?;
    if index >= cfg.total { return Err(VaultError::IndexOutOfRange.into()); }
    check_asset(asset, &escrow_key, &cfg.collection).map_err(|e| if e == VaultError::NotOwner.into() { VaultError::AssetNotInEscrow.into() } else { e })?;
    let (slot_key, slot_bump) = slot_pda(program_id, config.key, asset.key); expect_key(slot, &slot_key, VaultError::InvalidPda)?;
    if !slot.data_is_empty() { return Err(VaultError::IndexTaken.into()); }
    {
        let mut rd = registry.try_borrow_mut_data()?; let mut reg = Registry::open(&mut rd)?;
        if reg.asset(index) != Pubkey::default() { return Err(VaultError::IndexTaken.into()); }
        reg.set_asset(index, asset.key); reg.push_available(index)?;
    }
    create_pda(authority, slot, system, program_id, SLOT_LEN, &[SLOT_SEED, config.key.as_ref(), asset.key.as_ref(), &[slot_bump]])?;
    Slot { version: VERSION, bump: slot_bump, index, state: SLOT_AVAILABLE, asset: *asset.key, times_staked: 0, staked_at: 0, last_owner: Pubkey::default(), traits }.pack(&mut slot.try_borrow_mut_data()?)?;
    cfg.available += 1; save_config(config, &cfg)?;
    Ok(())
}

fn stake_request(program_id: &Pubkey, accounts: &[AccountInfo], nonce: u64) -> ProgramResult {
    let it = &mut accounts.iter();
    let user = next_account_info(it)?; let config = next_account_info(it)?; let ticket = next_account_info(it)?; let user_ata = next_account_info(it)?; let vault = next_account_info(it)?;
    let coin_mint = next_account_info(it)?; let token_program = next_account_info(it)?; let treasury = next_account_info(it)?; let system = next_account_info(it)?;
    expect_signer(user)?; expect_key(system, &system_program::ID, VaultError::WrongProgram)?; expect_key(token_program, &TOKEN_2022_ID, VaultError::WrongProgram)?;
    let mut cfg = load_config(program_id, config)?;
    if cfg.paused { return Err(VaultError::Paused.into()); }
    expect_key(vault, &cfg.vault, VaultError::WrongVault)?; expect_key(coin_mint, &cfg.coin_mint, VaultError::WrongMint)?; expect_key(treasury, &cfg.treasury, VaultError::BadAccount)?;
    if cfg.available < cfg.pending + 1 { return Err(VaultError::NoneAvailable.into()); }
    let (ticket_key, bump) = ticket_pda(program_id, config.key, user.key, nonce); expect_key(ticket, &ticket_key, VaultError::InvalidPda)?;
    if !ticket.data_is_empty() { return Err(VaultError::AlreadyInitialized.into()); }
    let before = token_amount(vault)?;
    invoke(&spl_token_2022::instruction::transfer_checked(token_program.key, user_ata.key, coin_mint.key, vault.key, user.key, &[], cfg.deposit, cfg.decimals)?, &[user_ata.clone(), coin_mint.clone(), vault.clone(), user.clone(), token_program.clone()])?;
    let landed = token_amount(vault)?.checked_sub(before).ok_or(VaultError::Overflow)?;
    if landed < cfg.unit { msg!("{} landed in the vault, under the unit {}", landed, cfg.unit); return Err(VaultError::DepositShort.into()); }
    pay_fee(user, treasury, system, cfg.stake_fee)?;
    create_pda(user, ticket, system, program_id, TICKET_LEN, &[TICKET_SEED, config.key.as_ref(), user.key.as_ref(), &nonce.to_le_bytes(), &[bump]])?;
    let clock = Clock::get()?;
    Ticket { version: VERSION, bump, kind: TICKET_STAKE, owner: *user.key, request_slot: clock.slot, nonce, created_at: clock.unix_timestamp }.pack(&mut ticket.try_borrow_mut_data()?)?;
    cfg.pending += 1; cfg.stakes += 1; save_config(config, &cfg)?;
    msg!("stake ticket for {}: {} landed, draw after slot {}", user.key, landed, clock.slot + cfg.delay_slots as u64);
    Ok(())
}

fn fulfill(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let cranker = next_account_info(it)?; let config = next_account_info(it)?; let registry = next_account_info(it)?; let ticket = next_account_info(it)?; let ticket_owner = next_account_info(it)?;
    let slot = next_account_info(it)?; let asset = next_account_info(it)?; let collection = next_account_info(it)?; let escrow = next_account_info(it)?; let slot_hashes = next_account_info(it)?; let core = next_account_info(it)?; let system = next_account_info(it)?;
    expect_signer(cranker)?; expect_key(core, &MPL_CORE_ID, VaultError::WrongProgram)?; expect_key(system, &system_program::ID, VaultError::WrongProgram)?; expect_key(slot_hashes, &SLOT_HASHES_ID, VaultError::BadAccount)?;
    let mut cfg = load_config(program_id, config)?;
    expect_key(registry, &registry_pda(program_id, config.key).0, VaultError::InvalidPda)?; expect_key(collection, &cfg.collection, VaultError::NotCollection)?;
    let (escrow_key, _) = escrow_pda(program_id, config.key); expect_key(escrow, &escrow_key, VaultError::InvalidPda)?;
    if ticket.owner != program_id { return Err(VaultError::BadAccount.into()); }
    let tk = Ticket::unpack(&ticket.try_borrow_data()?)?;
    expect_key(ticket, &ticket_pda(program_id, config.key, &tk.owner, tk.nonce).0, VaultError::InvalidPda)?; expect_key(ticket_owner, &tk.owner, VaultError::TicketMismatch)?;
    let clock = Clock::get()?; if clock.slot < tk.request_slot + cfg.delay_slots as u64 + 1 { return Err(VaultError::TooEarly.into()); }
    let hash = draw_hash(&slot_hashes.try_borrow_data()?, tk.request_slot, cfg.delay_slots).ok_or(VaultError::TooEarly)?;
    let index = {
        let mut rd = registry.try_borrow_mut_data()?; let mut reg = Registry::open(&mut rd)?;
        let n = reg.count(); if n == 0 { return Err(VaultError::NoneAvailable.into()); }
        let pos = draw_position(&hash, ticket.key, n); let idx = reg.available_at(pos);
        if reg.asset(idx) != *asset.key { msg!("the draw is {} (position {} of {}), not the asset passed", reg.asset(idx), pos, n); return Err(VaultError::WrongAsset.into()); }
        reg.remove_available_at(pos)?; idx
    };
    check_asset(asset, &escrow_key, &cfg.collection).map_err(|e| if e == VaultError::NotOwner.into() { VaultError::AssetNotInEscrow.into() } else { e })?;
    expect_key(slot, &slot_pda(program_id, config.key, asset.key).0, VaultError::InvalidPda)?;
    let mut sl = Slot::unpack(&slot.try_borrow_data()?)?; if sl.state != SLOT_AVAILABLE || sl.index != index { return Err(VaultError::SlotNotAvailable.into()); }
    invoke_signed(&core_transfer_ix(asset.key, collection.key, cranker.key, &escrow_key, &tk.owner), &[asset.clone(), collection.clone(), cranker.clone(), escrow.clone(), ticket_owner.clone(), system.clone(), core.clone()], &[&[ESCROW_SEED, config.key.as_ref(), &[cfg.escrow_bump]]])?;
    sl.state = SLOT_STAKED; sl.times_staked += 1; sl.staked_at = clock.unix_timestamp; sl.last_owner = tk.owner; sl.pack(&mut slot.try_borrow_mut_data()?)?;
    cfg.available -= 1; cfg.pending -= 1; cfg.staked += 1; if tk.kind == TICKET_REROLL { cfg.rerolls += 1; } save_config(config, &cfg)?;
    close_into(ticket, ticket_owner)?;
    msg!("Friend #{} to {} ({})", index + 1, tk.owner, if tk.kind == TICKET_REROLL { "reroll" } else { "stake" });
    Ok(())
}

/// The holder's half of Unstake and Reroll: the Friend goes back to the escrow and its slot opens.
fn return_asset<'a>(program_id: &Pubkey, cfg: &mut Config, config: &AccountInfo<'a>, registry: &AccountInfo<'a>, slot: &AccountInfo<'a>, asset: &AccountInfo<'a>, collection: &AccountInfo<'a>, escrow: &AccountInfo<'a>, user: &AccountInfo<'a>, core: &AccountInfo<'a>, system: &AccountInfo<'a>) -> Result<u16, ProgramError> {
    expect_key(registry, &registry_pda(program_id, config.key).0, VaultError::InvalidPda)?; expect_key(collection, &cfg.collection, VaultError::NotCollection)?;
    let (escrow_key, _) = escrow_pda(program_id, config.key); expect_key(escrow, &escrow_key, VaultError::InvalidPda)?;
    expect_key(slot, &slot_pda(program_id, config.key, asset.key).0, VaultError::InvalidPda)?;
    if slot.owner != program_id { return Err(VaultError::BadAccount.into()); }
    let mut sl = Slot::unpack(&slot.try_borrow_data()?)?; if sl.state != SLOT_STAKED { return Err(VaultError::SlotNotStaked.into()); }
    check_asset(asset, user.key, &cfg.collection)?;
    invoke(&core_transfer_ix(asset.key, collection.key, user.key, user.key, &escrow_key), &[asset.clone(), collection.clone(), user.clone(), user.clone(), escrow.clone(), system.clone(), core.clone()])?;
    { let mut rd = registry.try_borrow_mut_data()?; let mut reg = Registry::open(&mut rd)?; if reg.asset(sl.index) != *asset.key { return Err(VaultError::WrongAsset.into()); } reg.push_available(sl.index)?; }
    sl.state = SLOT_AVAILABLE; sl.pack(&mut slot.try_borrow_mut_data()?)?;
    cfg.available += 1; cfg.staked -= 1;
    Ok(sl.index)
}

fn unstake(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter();
    let user = next_account_info(it)?; let config = next_account_info(it)?; let registry = next_account_info(it)?; let slot = next_account_info(it)?; let asset = next_account_info(it)?; let collection = next_account_info(it)?; let escrow = next_account_info(it)?;
    let vault = next_account_info(it)?; let user_ata = next_account_info(it)?; let coin_mint = next_account_info(it)?; let token_program = next_account_info(it)?; let core = next_account_info(it)?; let treasury = next_account_info(it)?; let system = next_account_info(it)?;
    expect_signer(user)?; expect_key(core, &MPL_CORE_ID, VaultError::WrongProgram)?; expect_key(system, &system_program::ID, VaultError::WrongProgram)?; expect_key(token_program, &TOKEN_2022_ID, VaultError::WrongProgram)?;
    let mut cfg = load_config(program_id, config)?; /* never paused: a holder can always redeem */
    expect_key(vault, &cfg.vault, VaultError::WrongVault)?; expect_key(coin_mint, &cfg.coin_mint, VaultError::WrongMint)?; expect_key(treasury, &cfg.treasury, VaultError::BadAccount)?;
    expect_key(user_ata, &vault_ata(user.key, coin_mint.key), VaultError::BadAccount)?; /* the coins go to the holder's own associated account, nowhere else */
    let index = return_asset(program_id, &mut cfg, config, registry, slot, asset, collection, escrow, user, core, system)?;
    invoke_signed(&spl_token_2022::instruction::transfer_checked(token_program.key, vault.key, coin_mint.key, user_ata.key, escrow.key, &[], cfg.unit, cfg.decimals)?, &[vault.clone(), coin_mint.clone(), user_ata.clone(), escrow.clone(), token_program.clone()], &[&[ESCROW_SEED, config.key.as_ref(), &[cfg.escrow_bump]]])?;
    pay_fee(user, treasury, system, cfg.unstake_fee)?;
    cfg.unstakes += 1; save_config(config, &cfg)?;
    msg!("Friend #{} back in the escrow, {} coins out to {}", index + 1, cfg.unit, user.key);
    Ok(())
}

fn reroll(program_id: &Pubkey, accounts: &[AccountInfo], nonce: u64) -> ProgramResult {
    let it = &mut accounts.iter();
    let user = next_account_info(it)?; let config = next_account_info(it)?; let registry = next_account_info(it)?; let slot = next_account_info(it)?; let asset = next_account_info(it)?; let collection = next_account_info(it)?; let escrow = next_account_info(it)?;
    let ticket = next_account_info(it)?; let treasury = next_account_info(it)?; let core = next_account_info(it)?; let system = next_account_info(it)?;
    expect_signer(user)?; expect_key(core, &MPL_CORE_ID, VaultError::WrongProgram)?; expect_key(system, &system_program::ID, VaultError::WrongProgram)?;
    let mut cfg = load_config(program_id, config)?;
    if cfg.paused { return Err(VaultError::Paused.into()); }
    expect_key(treasury, &cfg.treasury, VaultError::BadAccount)?;
    let (ticket_key, bump) = ticket_pda(program_id, config.key, user.key, nonce); expect_key(ticket, &ticket_key, VaultError::InvalidPda)?;
    if !ticket.data_is_empty() { return Err(VaultError::AlreadyInitialized.into()); }
    let index = return_asset(program_id, &mut cfg, config, registry, slot, asset, collection, escrow, user, core, system)?;
    pay_fee(user, treasury, system, cfg.reroll_fee)?;
    create_pda(user, ticket, system, program_id, TICKET_LEN, &[TICKET_SEED, config.key.as_ref(), user.key.as_ref(), &nonce.to_le_bytes(), &[bump]])?;
    let clock = Clock::get()?;
    Ticket { version: VERSION, bump, kind: TICKET_REROLL, owner: *user.key, request_slot: clock.slot, nonce, created_at: clock.unix_timestamp }.pack(&mut ticket.try_borrow_mut_data()?)?;
    cfg.pending += 1; save_config(config, &cfg)?;
    msg!("Friend #{} back in the escrow, reroll ticket for {}", index + 1, user.key);
    Ok(())
}

fn set_fees(program_id: &Pubkey, accounts: &[AccountInfo], fees: [u64; 3]) -> ProgramResult {
    let it = &mut accounts.iter(); let authority = next_account_info(it)?; let config = next_account_info(it)?;
    let mut cfg = load_config(program_id, config)?; authority_of(&cfg, authority)?;
    cfg.stake_fee = fees[0]; cfg.unstake_fee = fees[1]; cfg.reroll_fee = fees[2]; save_config(config, &cfg)
}
fn set_authority(program_id: &Pubkey, accounts: &[AccountInfo], new: Option<Pubkey>) -> ProgramResult {
    let it = &mut accounts.iter(); let authority = next_account_info(it)?; let config = next_account_info(it)?;
    let mut cfg = load_config(program_id, config)?; authority_of(&cfg, authority)?;
    cfg.authority = new; save_config(config, &cfg)?; msg!("authority: {}", match new { Some(a) => a.to_string(), None => "renounced".to_string() }); Ok(())
}
fn set_paused(program_id: &Pubkey, accounts: &[AccountInfo], paused: bool) -> ProgramResult {
    let it = &mut accounts.iter(); let authority = next_account_info(it)?; let config = next_account_info(it)?;
    let mut cfg = load_config(program_id, config)?; authority_of(&cfg, authority)?;
    cfg.paused = paused; save_config(config, &cfg)
}

/// The atlas account: `size` art bytes behind the header, paid by the authority, empty until written.
fn create_atlas(program_id: &Pubkey, accounts: &[AccountInfo], size: u32) -> ProgramResult {
    let it = &mut accounts.iter(); let authority = next_account_info(it)?; let config = next_account_info(it)?; let atlas = next_account_info(it)?; let system = next_account_info(it)?;
    let cfg = load_config(program_id, config)?; authority_of(&cfg, authority)?; expect_key(system, &system_program::ID, VaultError::WrongProgram)?;
    if size == 0 || size > MAX_ATLAS_LEN { return Err(VaultError::BadParams.into()); }
    let (atlas_key, bump) = atlas_pda(program_id, config.key); expect_key(atlas, &atlas_key, VaultError::InvalidPda)?;
    if !atlas.data_is_empty() { return Err(VaultError::AlreadyInitialized.into()); }
    create_pda(authority, atlas, system, program_id, ATLAS_HEADER_LEN + size as usize, &[ATLAS_SEED, config.key.as_ref(), &[bump]])?;
    AtlasHeader { version: VERSION, bump, sealed: false, len: 0 }.pack(&mut atlas.try_borrow_mut_data()?)?;
    msg!("atlas: {} bytes reserved", size);
    Ok(())
}
fn load_atlas<'a>(program_id: &Pubkey, config: &AccountInfo<'a>, atlas: &AccountInfo<'a>) -> Result<AtlasHeader, ProgramError> {
    expect_key(atlas, &atlas_pda(program_id, config.key).0, VaultError::InvalidPda)?;
    if atlas.owner != program_id { return Err(VaultError::BadAccount.into()); }
    AtlasHeader::unpack(&atlas.try_borrow_data()?)
}
/// Art bytes at `offset`, before the seal; any order, any size that fits the account.
fn write_atlas(program_id: &Pubkey, accounts: &[AccountInfo], offset: u32, bytes: &[u8]) -> ProgramResult {
    let it = &mut accounts.iter(); let authority = next_account_info(it)?; let config = next_account_info(it)?; let atlas = next_account_info(it)?;
    let cfg = load_config(program_id, config)?; authority_of(&cfg, authority)?;
    let mut h = load_atlas(program_id, config, atlas)?; if h.sealed { return Err(VaultError::AtlasSealed.into()); }
    let mut d = atlas.try_borrow_mut_data()?; let size = AtlasHeader::size_of(&d);
    let end = (offset as u64).checked_add(bytes.len() as u64).ok_or(VaultError::Overflow)?; if bytes.is_empty() || end > size as u64 { return Err(VaultError::AtlasRange.into()); }
    let o = ATLAS_HEADER_LEN + offset as usize; d[o..o + bytes.len()].copy_from_slice(bytes);
    if end as u32 > h.len { h.len = end as u32; }
    h.pack(&mut d)?;
    Ok(())
}
/// The seal: from here on the atlas is read-only, forever (the pixels every Friend is drawn from cannot drift under its holders).
fn seal_atlas(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let it = &mut accounts.iter(); let authority = next_account_info(it)?; let config = next_account_info(it)?; let atlas = next_account_info(it)?;
    let cfg = load_config(program_id, config)?; authority_of(&cfg, authority)?;
    let mut h = load_atlas(program_id, config, atlas)?; if h.sealed { return Err(VaultError::AtlasSealed.into()); }
    if h.len == 0 { return Err(VaultError::AtlasRange.into()); }
    h.sealed = true; h.pack(&mut atlas.try_borrow_mut_data()?)?;
    msg!("atlas sealed: {} bytes", h.len);
    Ok(())
}

// ------------------------------------------------------------------------------------------------ byte helpers
struct Writer<'a> { buf: &'a mut [u8], at: usize }
impl<'a> Writer<'a> {
    fn new(buf: &'a mut [u8]) -> Self { Self { buf, at: 0 } }
    fn put(&mut self, b: &[u8]) { self.buf[self.at..self.at + b.len()].copy_from_slice(b); self.at += b.len(); }
    fn u8(&mut self, v: u8) { self.put(&[v]); }
    fn u16(&mut self, v: u16) { self.put(&v.to_le_bytes()); }
    fn u32(&mut self, v: u32) { self.put(&v.to_le_bytes()); }
    fn u64(&mut self, v: u64) { self.put(&v.to_le_bytes()); }
    fn i64(&mut self, v: i64) { self.put(&v.to_le_bytes()); }
    fn key(&mut self, k: &Pubkey) { self.put(k.as_ref()); }
}
struct Reader<'a> { buf: &'a [u8], at: usize }
impl<'a> Reader<'a> {
    fn new(buf: &'a [u8]) -> Self { Self { buf, at: 0 } }
    fn take(&mut self, n: usize) -> &'a [u8] { let s = &self.buf[self.at..self.at + n]; self.at += n; s }
    fn u8(&mut self) -> u8 { self.take(1)[0] }
    fn u16(&mut self) -> u16 { u16::from_le_bytes(self.take(2).try_into().unwrap()) }
    fn u32(&mut self) -> u32 { u32::from_le_bytes(self.take(4).try_into().unwrap()) }
    fn u64(&mut self) -> u64 { u64::from_le_bytes(self.take(8).try_into().unwrap()) }
    fn i64(&mut self) -> i64 { i64::from_le_bytes(self.take(8).try_into().unwrap()) }
    fn key(&mut self) -> Pubkey { Pubkey::new_from_array(self.take(32).try_into().unwrap()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_config() -> Config {
        Config { version: VERSION, bump: 254, escrow_bump: 253, registry_bump: 252, paused: false, decimals: 6, authority: Some(Pubkey::new_from_array([7u8; 32])), coin_mint: Pubkey::new_from_array([1u8; 32]), collection: Pubkey::new_from_array([2u8; 32]), treasury: Pubkey::new_from_array([3u8; 32]), vault: Pubkey::new_from_array([4u8; 32]), unit: 1_500_000_000_000, deposit: 1_562_500_000_000, total: 666, available: 600, staked: 60, pending: 6, delay_slots: 2, stake_fee: 0, unstake_fee: 0, reroll_fee: 10_000_000, stakes: 100, unstakes: 40, rerolls: 5, created_at: 1_800_000_000 }
    }

    #[test]
    fn layouts_round_trip() {
        let cfg = sample_config(); let mut buf = vec![0u8; CONFIG_LEN]; cfg.pack(&mut buf).unwrap(); assert_eq!(Config::unpack(&buf).unwrap(), cfg);
        let mut none = cfg.clone(); none.authority = None; none.pack(&mut buf).unwrap(); assert_eq!(Config::unpack(&buf).unwrap(), none); assert_eq!(buf[6], 0);
        let sl = Slot { version: VERSION, bump: 250, index: 665, state: SLOT_STAKED, asset: Pubkey::new_from_array([9u8; 32]), times_staked: 3, staked_at: 1_800_000_100, last_owner: Pubkey::new_from_array([8u8; 32]), traits: [0, 3, 1, 7, NO_TRAIT, NO_TRAIT, NO_TRAIT, NO_TRAIT] };
        let mut sb = vec![0u8; SLOT_LEN]; sl.pack(&mut sb).unwrap(); assert_eq!(Slot::unpack(&sb).unwrap(), sl); assert_eq!(&sb[81..89], &[0, 3, 1, 7, 255, 255, 255, 255], "the traits are the last 8 bytes");
        let tk = Ticket { version: VERSION, bump: 251, kind: TICKET_REROLL, owner: Pubkey::new_from_array([5u8; 32]), request_slot: 123_456_789, nonce: 42, created_at: 1_800_000_200 };
        let mut tb = vec![0u8; TICKET_LEN]; tk.pack(&mut tb).unwrap(); assert_eq!(Ticket::unpack(&tb).unwrap(), tk);
        assert_eq!(CONFIG_LEN, 248); assert_eq!(SLOT_LEN, 89); assert_eq!(TICKET_LEN, 59); assert_eq!(registry_len(666), 5 + 666 * 34);
        let h = AtlasHeader { version: VERSION, bump: 249, sealed: true, len: 12_345 }; let mut hb = vec![0u8; ATLAS_HEADER_LEN + 20]; h.pack(&mut hb).unwrap(); assert_eq!(AtlasHeader::unpack(&hb).unwrap(), h); assert_eq!(AtlasHeader::size_of(&hb), 20); assert_eq!(&hb[..8], &[1, 249, 1, 0, 0x39, 0x30, 0, 0]);
        assert!(AtlasHeader::unpack(&hb[..7]).is_err());
    }

    #[test]
    fn instructions_round_trip() {
        let all = vec![
            VaultInstruction::Initialize { unit: 1_500_000_000_000, deposit: 1_562_500_000_000, total: 666, delay_slots: 2, stake_fee: 0, unstake_fee: 0, reroll_fee: 10_000_000 },
            VaultInstruction::RegisterAsset { index: 665, traits: [1, 2, 3, 4, 5, 6, 7, NO_TRAIT] }, VaultInstruction::StakeRequest { nonce: 7 }, VaultInstruction::Fulfill, VaultInstruction::Unstake, VaultInstruction::Reroll { nonce: 8 },
            VaultInstruction::SetFees { stake_fee: 1, unstake_fee: 2, reroll_fee: 3 }, VaultInstruction::SetAuthority { authority: Some(Pubkey::new_from_array([6u8; 32])) }, VaultInstruction::SetAuthority { authority: None }, VaultInstruction::SetPaused { paused: true },
            VaultInstruction::CreateAtlas { size: 40_000 }, VaultInstruction::WriteAtlas { offset: 900, data: vec![7u8; 900] }, VaultInstruction::WriteAtlas { offset: 0, data: vec![1] }, VaultInstruction::SealAtlas,
        ];
        for ix in all { let b = ix.pack(); assert_eq!(VaultInstruction::unpack(&b).unwrap(), ix); }
        assert_eq!(VaultInstruction::Fulfill.pack(), vec![3]); assert_eq!(VaultInstruction::StakeRequest { nonce: 1 }.pack(), vec![2, 1, 0, 0, 0, 0, 0, 0, 0]);
        assert_eq!(VaultInstruction::RegisterAsset { index: 1, traits: [9; 8] }.pack(), vec![1, 1, 0, 9, 9, 9, 9, 9, 9, 9, 9]); assert_eq!(VaultInstruction::SealAtlas.pack(), vec![11]);
        assert_eq!(VaultInstruction::WriteAtlas { offset: 258, data: vec![5, 6] }.pack(), vec![10, 2, 1, 0, 0, 5, 6]);
        assert!(VaultInstruction::unpack(&[12]).is_err()); assert!(VaultInstruction::unpack(&[2, 1]).is_err()); assert!(VaultInstruction::unpack(&[1, 1, 0]).is_err(), "a registration without its 8 trait bytes"); assert_eq!(VaultInstruction::unpack(&[10, 0, 0, 0, 0]).unwrap(), VaultInstruction::WriteAtlas { offset: 0, data: vec![] }, "an empty write parses (the handler refuses it)");
    }

    #[test]
    fn registry_ops() {
        let mut buf = vec![0u8; registry_len(5)];
        { let mut reg = Registry::init(&mut buf, 5).unwrap(); for i in 0..5u16 { reg.set_asset(i, &Pubkey::new_from_array([i as u8 + 1; 32])); reg.push_available(i).unwrap(); } assert_eq!(reg.count(), 5); assert!(reg.push_available(0).is_err()); }
        { let mut reg = Registry::open(&mut buf).unwrap(); assert_eq!(reg.remove_available_at(1).unwrap(), 1); assert_eq!(reg.count(), 4); assert_eq!(reg.available_at(1), 4, "the last entry moved into the hole"); assert!(!reg.is_available(1)); assert!(reg.is_available(4)); reg.push_available(1).unwrap(); assert_eq!(reg.available_at(4), 1); }
        assert!(Registry::open(&mut buf[..10]).is_err());
    }

    fn slot_hashes(entries: &[(u64, u8)]) -> Vec<u8> { let mut v = (entries.len() as u64).to_le_bytes().to_vec(); for (s, b) in entries { v.extend(s.to_le_bytes()); v.extend([*b; 32]); } v }

    #[test]
    fn the_draw() {
        let sh = slot_hashes(&[(110, 10), (109, 9), (108, 8), (107, 7), (106, 6)]);
        assert_eq!(draw_hash(&sh, 100, 2), Some([10u8; 32]), "an old ticket draws with the newest hash");
        assert_eq!(draw_hash(&sh, 106, 2), Some([8u8; 32]), "slot 108 exactly");
        assert_eq!(draw_hash(&sh, 106, 3), Some([9u8; 32]));
        assert_eq!(draw_hash(&sh, 107, 2), Some([9u8; 32]), "a skipped target slot falls back to the newest hash at or before it");
        assert_eq!(draw_hash(&sh, 110, 2), None, "no slot after the request has a hash yet");
        assert_eq!(draw_hash(&sh, 109, 2), Some([10u8; 32]), "only slot 110 is newer than the request: it is the draw");
        assert_eq!(draw_hash(&[], 1, 1), None); assert_eq!(draw_hash(&0u64.to_le_bytes(), 1, 1), None);
        let t = Pubkey::new_from_array([1u8; 32]); let pos = draw_position(&[10u8; 32], &t, 600); assert!(pos < 600); assert_eq!(pos, draw_position(&[10u8; 32], &t, 600));
        assert_ne!(draw_position(&[10u8; 32], &t, 600), draw_position(&[11u8; 32], &t, 600));
        assert_eq!(draw_position(&[10u8; 32], &t, 1), 0);
    }

    #[test]
    fn core_bytes() {
        let owner = Pubkey::new_from_array([3u8; 32]); let coll = Pubkey::new_from_array([4u8; 32]);
        let mut data = vec![CORE_KEY_ASSET_V1]; data.extend(owner.as_ref()); data.push(CORE_UA_COLLECTION); data.extend(coll.as_ref()); data.extend([0u8; 20]);
        assert_eq!(core_asset(&data).unwrap(), (owner, Some(coll)));
        data[33] = 1; assert_eq!(core_asset(&data).unwrap(), (owner, None)); data[0] = 5; assert!(core_asset(&data).is_err());
        let ix = core_transfer_ix(&owner, &coll, &owner, &coll, &owner); assert_eq!(ix.program_id, MPL_CORE_ID); assert_eq!(ix.data, vec![14, 0]); assert_eq!(ix.accounts.len(), 7); assert!(ix.accounts[2].is_signer && ix.accounts[2].is_writable); assert!(ix.accounts[3].is_signer && !ix.accounts[3].is_writable); assert_eq!(ix.accounts[6].pubkey, MPL_CORE_ID);
    }

    #[test]
    fn fee_math() {
        /* the Friends numbers: 1,500,000 coins (6 decimals) land when 1,562,500 are sent through a 4% toll */
        assert_eq!(1_562_500_000_000u64 * 400 / 10_000, 62_500_000_000); assert_eq!(1_562_500_000_000u64 - 62_500_000_000, 1_500_000_000_000);
        assert_eq!(666u64 * 1_500_000, 999_000_000);
    }
}
