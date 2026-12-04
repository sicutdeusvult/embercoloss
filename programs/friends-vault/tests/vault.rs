//! The vault against the real Solana runtime (solana-program-test), the real Token-2022 program with a 4% transfer fee on the coin,
//! and a stand-in Core program that implements `TransferV1` the way Core does for what this program relies on: the asset's owner and
//! collection bytes, the owner signing, the Royalties program allowlist (the owner programs of the authority and of the new owner).
//! Run with `cargo test` in programs/friends-vault. The real Core program is exercised by `npm run local:e2e` on a machine with the
//! Solana CLI (mainnet dump of mpl-core + this program built with cargo build-sbf), see docs/LAUNCH.md.
mod fake_core;

use friends_vault::*;
use solana_program::{program_pack::Pack, pubkey::Pubkey, system_instruction};
use solana_program_test::{processor, tokio, BanksClient, ProgramTest, ProgramTestContext};
use solana_sdk::{account::Account, instruction::{AccountMeta, Instruction}, signature::{Keypair, Signer}, transaction::{Transaction, TransactionError}, instruction::InstructionError};
use spl_token_2022::{extension::{transfer_fee::TransferFeeAmount, BaseStateWithExtensions, ExtensionType, StateWithExtensions}, state::{Account as TokenAccount, Mint}};

const UNIT: u64 = 1_500_000_000_000;
const DEPOSIT: u64 = 1_562_500_000_000;
const TOTAL: u16 = 7;
const DELAY: u8 = 2;
const DECIMALS: u8 = 6;

struct World { ctx: ProgramTestContext, program_id: Pubkey, coin: Keypair, config: Pubkey, escrow: Pubkey, registry: Pubkey, collection: Pubkey, assets: Vec<Pubkey>, vault: Pubkey, treasury: Pubkey, user: Keypair, user_ata: Pubkey }

fn fake_asset(owner: &Pubkey, collection: &Pubkey) -> Vec<u8> { let mut d = vec![CORE_KEY_ASSET_V1]; d.extend(owner.as_ref()); d.push(CORE_UA_COLLECTION); d.extend(collection.as_ref()); d.extend([0u8; 24]); d }

async fn world(allowlist: Vec<Pubkey>) -> World {
    let program_id = Pubkey::new_unique();
    let mut pt = ProgramTest::new("friends_vault", program_id, processor!(process_instruction));
    pt.add_program("fake_core", MPL_CORE_ID, processor!(fake_core::process));
    let coin = Keypair::new(); let user = Keypair::new(); let treasury = Pubkey::new_unique();
    let (config, _) = config_pda(&program_id, &coin.pubkey()); let (escrow, _) = escrow_pda(&program_id, &config); let (registry, _) = registry_pda(&program_id, &config);
    let collection = Pubkey::new_unique(); pt.add_account(collection, Account { lamports: 10_000_000, data: fake_core::collection_data(&allowlist), owner: MPL_CORE_ID, executable: false, rent_epoch: 0 });
    let assets: Vec<Pubkey> = (0..TOTAL).map(|_| Pubkey::new_unique()).collect();
    for a in &assets { pt.add_account(*a, Account { lamports: 10_000_000, data: fake_asset(&escrow, &collection), owner: MPL_CORE_ID, executable: false, rent_epoch: 0 }); }
    pt.add_account(user.pubkey(), Account { lamports: 100_000_000_000, data: vec![], owner: solana_program::system_program::ID, executable: false, rent_epoch: 0 });
    pt.add_account(treasury, Account { lamports: 1_000_000_000, data: vec![], owner: solana_program::system_program::ID, executable: false, rent_epoch: 0 }); /* a funded wallet, as in production (a fee cannot create an account below rent) */
    pt.add_account(escrow, Account { lamports: 5_000, data: vec![], owner: solana_program::system_program::ID, executable: false, rent_epoch: 0 }); /* someone sent dust to the escrow address before initialize: it must still be creatable */
    let mut ctx = pt.start_with_context().await;
    let payer = ctx.payer.insecure_clone();
    /* the coin: Token-2022, 6 decimals, a 4% transfer fee withheld to an authority (Ember's toll), 1B minted to the user */
    let space = ExtensionType::try_calculate_account_len::<Mint>(&[ExtensionType::TransferFeeConfig]).unwrap();
    let rent = ctx.banks_client.get_rent().await.unwrap().minimum_balance(space);
    let ixs = vec![
        system_instruction::create_account(&payer.pubkey(), &coin.pubkey(), rent, space as u64, &TOKEN_2022_ID),
        spl_token_2022::extension::transfer_fee::instruction::initialize_transfer_fee_config(&TOKEN_2022_ID, &coin.pubkey(), Some(&payer.pubkey()), Some(&payer.pubkey()), 400, u64::MAX).unwrap(),
        spl_token_2022::instruction::initialize_mint2(&TOKEN_2022_ID, &coin.pubkey(), &payer.pubkey(), None, DECIMALS).unwrap(),
    ];
    send(&mut ctx, ixs, &[&coin]).await.unwrap();
    let user_ata = spl_associated_token_account::get_associated_token_address_with_program_id(&user.pubkey(), &coin.pubkey(), &TOKEN_2022_ID);
    let vault = vault_ata(&escrow, &coin.pubkey());
    send(&mut ctx, vec![
        spl_associated_token_account::instruction::create_associated_token_account_idempotent(&payer.pubkey(), &user.pubkey(), &coin.pubkey(), &TOKEN_2022_ID),
        spl_associated_token_account::instruction::create_associated_token_account_idempotent(&payer.pubkey(), &escrow, &coin.pubkey(), &TOKEN_2022_ID),
        spl_token_2022::instruction::mint_to(&TOKEN_2022_ID, &coin.pubkey(), &user_ata, &payer.pubkey(), &[], 1_000_000_000 * 1_000_000).unwrap(),
    ], &[]).await.unwrap();
    World { ctx, program_id, coin, config, escrow, registry, collection, assets, vault, treasury, user, user_ata }
}

/// Every transaction gets a distinct compute-unit limit, so two identical calls in a row are two transactions (the banks client
/// answers a repeated signature with the first result instead of running it again).
static SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
fn unique(mut ixs: Vec<Instruction>) -> Vec<Instruction> { let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed); ixs.insert(0, solana_sdk::compute_budget::ComputeBudgetInstruction::set_compute_unit_limit(400_000 + n)); ixs }
async fn send(ctx: &mut ProgramTestContext, ixs: Vec<Instruction>, signers: &[&Keypair]) -> Result<(), TransactionError> {
    let payer = ctx.payer.insecure_clone(); let bh = ctx.banks_client.get_latest_blockhash().await.unwrap();
    let mut all: Vec<&Keypair> = vec![&payer]; all.extend_from_slice(signers);
    let tx = Transaction::new_signed_with_payer(&unique(ixs), Some(&payer.pubkey()), &all, bh);
    ctx.banks_client.process_transaction(tx).await.map_err(|e| e.unwrap())
}
async fn send_as(ctx: &mut ProgramTestContext, ixs: Vec<Instruction>, payer: Keypair) -> Result<(), TransactionError> {
    let bh = ctx.banks_client.get_latest_blockhash().await.unwrap();
    let tx = Transaction::new_signed_with_payer(&unique(ixs), Some(&payer.pubkey()), &[&payer], bh);
    ctx.banks_client.process_transaction(tx).await.map_err(|e| e.unwrap())
}
/// Build the instructions first (an immutable look at the world), then send (a mutable one): the borrow checker's order.
macro_rules! run { ($wd:expr, [$($ix:expr),* $(,)?]) => {{ let ixs = vec![$($ix),*]; send(&mut $wd.ctx, ixs, &[]) }} }
macro_rules! run_as { ($wd:expr, [$($ix:expr),* $(,)?], $signer:expr) => {{ let ixs = vec![$($ix),*]; let s = $signer; send_as(&mut $wd.ctx, ixs, s) }} }
fn custom(e: TransactionError) -> Option<u32> { match e { TransactionError::InstructionError(_, InstructionError::Custom(c)) => Some(c), _ => None } }
async fn data(bc: &mut BanksClient, key: &Pubkey) -> Vec<u8> { bc.get_account(*key).await.unwrap().map(|a| a.data).unwrap_or_default() }
async fn token_amount(bc: &mut BanksClient, key: &Pubkey) -> (u64, u64) { let d = data(bc, key).await; let st = StateWithExtensions::<TokenAccount>::unpack(&d).unwrap(); let withheld = st.get_extension::<TransferFeeAmount>().map(|w| u64::from(w.withheld_amount)).unwrap_or(0); (st.base.amount, withheld) }
async fn asset_owner(bc: &mut BanksClient, asset: &Pubkey) -> Pubkey { core_asset(&data(bc, asset).await).unwrap().0 }
async fn config_of(w: &mut World) -> Config { Config::unpack(&data(&mut w.ctx.banks_client, &w.config).await).unwrap() }
async fn available_list(w: &mut World) -> Vec<u16> { let mut d = data(&mut w.ctx.banks_client, &w.registry).await; let reg = Registry::open(&mut d).unwrap(); (0..reg.count()).map(|p| reg.available_at(p)).collect() }

fn ix(program_id: &Pubkey, data: Vec<u8>, metas: Vec<AccountMeta>) -> Instruction { Instruction { program_id: *program_id, accounts: metas, data } }
fn r(k: Pubkey) -> AccountMeta { AccountMeta::new_readonly(k, false) }
fn w(k: Pubkey) -> AccountMeta { AccountMeta::new(k, false) }
fn s(k: Pubkey) -> AccountMeta { AccountMeta::new(k, true) }
fn sr(k: Pubkey) -> AccountMeta { AccountMeta::new_readonly(k, true) }

fn initialize_ix(wd: &World, authority: &Pubkey, total: u16) -> Instruction {
    ix(&wd.program_id, VaultInstruction::Initialize { unit: UNIT, deposit: DEPOSIT, total, delay_slots: DELAY, stake_fee: 0, unstake_fee: 0, reroll_fee: 1_000 }.pack(),
       vec![s(*authority), w(wd.config), w(wd.registry), w(wd.escrow), r(wd.coin.pubkey()), r(wd.collection), r(wd.vault), r(wd.treasury), r(solana_program::system_program::ID)])
}
fn traits_of(index: u16) -> [u8; TRAITS] { let i = index as u8; [i, i + 1, i + 2, 0, 1, NO_TRAIT, NO_TRAIT, NO_TRAIT] }
fn register_ix(wd: &World, authority: &Pubkey, index: u16, asset: &Pubkey) -> Instruction {
    ix(&wd.program_id, VaultInstruction::RegisterAsset { index, traits: traits_of(index) }.pack(), vec![s(*authority), w(wd.config), w(wd.registry), w(slot_pda(&wd.program_id, &wd.config, asset).0), r(*asset), r(wd.escrow), r(solana_program::system_program::ID)])
}
fn atlas_create_ix(wd: &World, authority: &Pubkey, size: u32) -> Instruction {
    ix(&wd.program_id, VaultInstruction::CreateAtlas { size }.pack(), vec![s(*authority), w(wd.config), w(atlas_pda(&wd.program_id, &wd.config).0), r(solana_program::system_program::ID)])
}
fn atlas_write_ix(wd: &World, authority: &Pubkey, offset: u32, data: Vec<u8>) -> Instruction {
    ix(&wd.program_id, VaultInstruction::WriteAtlas { offset, data }.pack(), vec![sr(*authority), w(wd.config), w(atlas_pda(&wd.program_id, &wd.config).0)])
}
fn atlas_seal_ix(wd: &World, authority: &Pubkey) -> Instruction {
    ix(&wd.program_id, VaultInstruction::SealAtlas.pack(), vec![sr(*authority), w(wd.config), w(atlas_pda(&wd.program_id, &wd.config).0)])
}
fn stake_ix(wd: &World, nonce: u64) -> Instruction {
    ix(&wd.program_id, VaultInstruction::StakeRequest { nonce }.pack(), vec![s(wd.user.pubkey()), w(wd.config), w(ticket_pda(&wd.program_id, &wd.config, &wd.user.pubkey(), nonce).0), w(wd.user_ata), w(wd.vault), r(wd.coin.pubkey()), r(TOKEN_2022_ID), w(wd.treasury), r(solana_program::system_program::ID)])
}
fn fulfill_ix(wd: &World, cranker: &Pubkey, ticket: &Pubkey, owner: &Pubkey, asset: &Pubkey) -> Instruction {
    ix(&wd.program_id, VaultInstruction::Fulfill.pack(), vec![s(*cranker), w(wd.config), w(wd.registry), w(*ticket), w(*owner), w(slot_pda(&wd.program_id, &wd.config, asset).0), w(*asset), r(wd.collection), r(wd.escrow), r(SLOT_HASHES_ID), r(MPL_CORE_ID), r(solana_program::system_program::ID)])
}
fn unstake_ix(wd: &World, asset: &Pubkey) -> Instruction {
    ix(&wd.program_id, VaultInstruction::Unstake.pack(), vec![s(wd.user.pubkey()), w(wd.config), w(wd.registry), w(slot_pda(&wd.program_id, &wd.config, asset).0), w(*asset), r(wd.collection), r(wd.escrow), w(wd.vault), w(wd.user_ata), r(wd.coin.pubkey()), r(TOKEN_2022_ID), r(MPL_CORE_ID), w(wd.treasury), r(solana_program::system_program::ID)])
}
fn reroll_ix(wd: &World, asset: &Pubkey, nonce: u64) -> Instruction {
    ix(&wd.program_id, VaultInstruction::Reroll { nonce }.pack(), vec![s(wd.user.pubkey()), w(wd.config), w(wd.registry), w(slot_pda(&wd.program_id, &wd.config, asset).0), w(*asset), r(wd.collection), r(wd.escrow), w(ticket_pda(&wd.program_id, &wd.config, &wd.user.pubkey(), nonce).0), w(wd.treasury), r(MPL_CORE_ID), r(solana_program::system_program::ID)])
}
fn admin_ix(wd: &World, authority: &Pubkey, data: Vec<u8>) -> Instruction { ix(&wd.program_id, data, vec![sr(*authority), w(wd.config)]) }

/// What the keeper does off chain: the draw for a ticket from the SlotHashes sysvar and the registry, so the right asset is passed.
async fn expected_draw(wd: &mut World, ticket: &Pubkey) -> Pubkey {
    let tk = Ticket::unpack(&data(&mut wd.ctx.banks_client, ticket).await).unwrap();
    let sh = data(&mut wd.ctx.banks_client, &SLOT_HASHES_ID).await;
    let hash = draw_hash(&sh, tk.request_slot, DELAY).expect("a slot hash after the request");
    let mut reg_data = data(&mut wd.ctx.banks_client, &wd.registry).await; let reg = Registry::open(&mut reg_data).unwrap();
    let pos = draw_position(&hash, ticket, reg.count()); reg.asset(reg.available_at(pos))
}
async fn warp(wd: &mut World, by: u64) { let slot = wd.ctx.banks_client.get_root_slot().await.unwrap(); wd.ctx.warp_to_slot(slot + by).unwrap(); }

#[tokio::test]
async fn the_whole_life_of_a_friend() {
    let allow = |p: Pubkey| vec![solana_program::system_program::ID, p];
    let mut wd = world(vec![]).await; let program_id = wd.program_id; let mut wd = { drop(wd); world(allow(program_id)).await }; /* the allowlist needs the program id, known only after it is picked */
    let _ = program_id; let authority = wd.ctx.payer.insecure_clone();
    // -------- initialize: 7 Friends, the deposit covers the unit after the 4% fee
    run!(wd, [initialize_ix(&wd, &authority.pubkey(), TOTAL)]).await.unwrap();
    let cfg = config_of(&mut wd).await; assert_eq!((cfg.unit, cfg.deposit, cfg.total, cfg.available, cfg.decimals, cfg.delay_slots), (UNIT, DEPOSIT, TOTAL, 0, DECIMALS, DELAY)); assert_eq!(cfg.authority, Some(authority.pubkey())); assert_eq!(cfg.vault, wd.vault);
    assert_eq!(data(&mut wd.ctx.banks_client, &wd.escrow).await, vec![VERSION], "the escrow is a 1-byte account owned by the program");
    assert_eq!(custom(run!(wd, [initialize_ix(&wd, &authority.pubkey(), TOTAL)]).await.unwrap_err()), Some(VaultError::AlreadyInitialized as u32));
    // -------- register the 7 (a second registration of an index or an asset is refused; an asset not in the escrow is refused)
    let assets = wd.assets.clone();
    for (i, a) in assets.iter().enumerate() { run!(wd, [register_ix(&wd, &authority.pubkey(), i as u16, a)]).await.unwrap(); }
    assert_eq!(config_of(&mut wd).await.available, TOTAL); assert_eq!(available_list(&mut wd).await, (0..TOTAL).collect::<Vec<_>>());
    let s5 = Slot::unpack(&data(&mut wd.ctx.banks_client, &slot_pda(&wd.program_id, &wd.config, &assets[5]).0).await).unwrap(); assert_eq!((s5.index, s5.traits), (5, traits_of(5)), "the slot carries the Friend's 8 trait indices");
    assert_eq!(custom(run!(wd, [register_ix(&wd, &authority.pubkey(), 0, &assets[0])]).await.unwrap_err()), Some(VaultError::IndexTaken as u32));
    assert_eq!(custom(run!(wd, [register_ix(&wd, &authority.pubkey(), 7, &assets[0])]).await.unwrap_err()), Some(VaultError::IndexOutOfRange as u32));
    // -------- stake: 1,562,500 leave the user, 1,500,000 land, 62,500 withheld as the toll; a ticket waits for the draw
    let (ua0, _) = token_amount(&mut wd.ctx.banks_client, &wd.user_ata).await;
    run_as!(wd, [stake_ix(&wd, 1)], wd.user.insecure_clone()).await.unwrap();
    let (ua1, _) = token_amount(&mut wd.ctx.banks_client, &wd.user_ata).await; assert_eq!(ua0 - ua1, DEPOSIT);
    let (v1, wh1) = token_amount(&mut wd.ctx.banks_client, &wd.vault).await; assert_eq!(v1, UNIT, "exactly the unit landed"); assert_eq!(wh1, DEPOSIT - UNIT, "the toll is withheld in the vault for Ember's keeper to harvest");
    let ticket1 = ticket_pda(&wd.program_id, &wd.config, &wd.user.pubkey(), 1).0; let tk = Ticket::unpack(&data(&mut wd.ctx.banks_client, &ticket1).await).unwrap(); assert_eq!((tk.kind, tk.owner, tk.nonce), (TICKET_STAKE, wd.user.pubkey(), 1));
    let cfg = config_of(&mut wd).await; assert_eq!((cfg.pending, cfg.stakes), (1, 1));
    // -------- too early, then the draw: the keeper computes the asset off chain; the wrong asset is refused; the right one moves
    let any = assets[3];
    assert_eq!(custom(run!(wd, [fulfill_ix(&wd, &authority.pubkey(), &ticket1, &wd.user.pubkey(), &any)]).await.unwrap_err()), Some(VaultError::TooEarly as u32));
    warp(&mut wd, 3).await;
    let drawn = expected_draw(&mut wd, &ticket1).await; let wrong = *assets.iter().find(|a| **a != drawn).unwrap();
    assert_eq!(custom(run!(wd, [fulfill_ix(&wd, &authority.pubkey(), &ticket1, &wd.user.pubkey(), &wrong)]).await.unwrap_err()), Some(VaultError::WrongAsset as u32));
    let lamports_before = wd.ctx.banks_client.get_balance(wd.user.pubkey()).await.unwrap();
    run!(wd, [fulfill_ix(&wd, &authority.pubkey(), &ticket1, &wd.user.pubkey(), &drawn)]).await.unwrap();
    assert_eq!(asset_owner(&mut wd.ctx.banks_client, &drawn).await, wd.user.pubkey(), "the Friend is in the user's wallet");
    assert!(wd.ctx.banks_client.get_account(ticket1).await.unwrap().is_none(), "the ticket is closed"); assert!(wd.ctx.banks_client.get_balance(wd.user.pubkey()).await.unwrap() > lamports_before, "its rent went back to the user");
    let cfg = config_of(&mut wd).await; assert_eq!((cfg.available, cfg.staked, cfg.pending), (TOTAL - 1, 1, 0)); assert_eq!(available_list(&mut wd).await.len(), (TOTAL - 1) as usize);
    let sl = Slot::unpack(&data(&mut wd.ctx.banks_client, &slot_pda(&wd.program_id, &wd.config, &drawn).0).await).unwrap(); assert_eq!((sl.state, sl.times_staked, sl.last_owner), (SLOT_STAKED, 1, wd.user.pubkey()));
    // -------- unstake: the Friend goes back, 1,500,000 leave the vault, 1,440,000 arrive (the toll again)
    run_as!(wd, [unstake_ix(&wd, &drawn)], wd.user.insecure_clone()).await.unwrap();
    assert_eq!(asset_owner(&mut wd.ctx.banks_client, &drawn).await, wd.escrow);
    let (v2, _) = token_amount(&mut wd.ctx.banks_client, &wd.vault).await; assert_eq!(v2, 0); let (ua2, _) = token_amount(&mut wd.ctx.banks_client, &wd.user_ata).await; assert_eq!(ua2 - ua1, UNIT - UNIT * 400 / 10_000);
    let cfg = config_of(&mut wd).await; assert_eq!((cfg.available, cfg.staked, cfg.unstakes), (TOTAL, 0, 1)); assert_eq!(available_list(&mut wd).await.len(), TOTAL as usize);
    assert_eq!(custom(run_as!(wd, [unstake_ix(&wd, &drawn)], wd.user.insecure_clone()).await.unwrap_err()), Some(VaultError::SlotNotStaked as u32), "cannot unstake what is not staked");
    // -------- reroll: stake again, then swap the Friend for another random one without moving coins (the reroll fee goes to the treasury)
    run_as!(wd, [stake_ix(&wd, 2)], wd.user.insecure_clone()).await.unwrap(); warp(&mut wd, 3).await;
    let t2 = ticket_pda(&wd.program_id, &wd.config, &wd.user.pubkey(), 2).0; let d2 = expected_draw(&mut wd, &t2).await; run!(wd, [fulfill_ix(&wd, &authority.pubkey(), &t2, &wd.user.pubkey(), &d2)]).await.unwrap();
    let treasury_before = wd.ctx.banks_client.get_balance(wd.treasury).await.unwrap();
    run_as!(wd, [reroll_ix(&wd, &d2, 3)], wd.user.insecure_clone()).await.unwrap();
    assert_eq!(wd.ctx.banks_client.get_balance(wd.treasury).await.unwrap() - treasury_before, 1_000, "the reroll fee");
    assert_eq!(asset_owner(&mut wd.ctx.banks_client, &d2).await, wd.escrow); let cfg = config_of(&mut wd).await; assert_eq!((cfg.available, cfg.staked, cfg.pending), (TOTAL, 0, 1));
    let (v3, _) = token_amount(&mut wd.ctx.banks_client, &wd.vault).await; assert_eq!(v3, UNIT, "the coins stay in the vault through a reroll");
    warp(&mut wd, 3).await; let t3 = ticket_pda(&wd.program_id, &wd.config, &wd.user.pubkey(), 3).0; let d3 = expected_draw(&mut wd, &t3).await;
    run!(wd, [fulfill_ix(&wd, &authority.pubkey(), &t3, &wd.user.pubkey(), &d3)]).await.unwrap();
    assert_eq!(asset_owner(&mut wd.ctx.banks_client, &d3).await, wd.user.pubkey()); let cfg = config_of(&mut wd).await; assert_eq!((cfg.available, cfg.staked, cfg.pending, cfg.rerolls), (TOTAL - 1, 1, 0, 1));
    // -------- the reserve: six more stakes take every remaining Friend; the next one is refused before any coin moves
    for n in 10..16u64 { run_as!(wd, [stake_ix(&wd, n)], wd.user.insecure_clone()).await.unwrap(); }
    let (ua3, _) = token_amount(&mut wd.ctx.banks_client, &wd.user_ata).await;
    assert_eq!(custom(run_as!(wd, [stake_ix(&wd, 16)], wd.user.insecure_clone()).await.unwrap_err()), Some(VaultError::NoneAvailable as u32));
    let (ua4, _) = token_amount(&mut wd.ctx.banks_client, &wd.user_ata).await; assert_eq!(ua3, ua4, "a refused stake moves nothing");
    warp(&mut wd, 3).await;
    for n in 10..16u64 { let t = ticket_pda(&wd.program_id, &wd.config, &wd.user.pubkey(), n).0; let d = expected_draw(&mut wd, &t).await; run!(wd, [fulfill_ix(&wd, &authority.pubkey(), &t, &wd.user.pubkey(), &d)]).await.unwrap(); }
    let cfg = config_of(&mut wd).await; assert_eq!((cfg.available, cfg.staked, cfg.pending), (0, TOTAL, 0)); assert!(available_list(&mut wd).await.is_empty());
    let (v4, _) = token_amount(&mut wd.ctx.banks_client, &wd.vault).await; assert_eq!(v4, UNIT * TOTAL as u64, "every Friend out is backed by its unit");
    for a in &assets { assert_eq!(asset_owner(&mut wd.ctx.banks_client, a).await, wd.user.pubkey()); }
    // -------- pause: staking and rerolling stop, unstaking never does; the authority can hand over and renounce
    run!(wd, [admin_ix(&wd, &authority.pubkey(), VaultInstruction::SetPaused { paused: true }.pack())]).await.unwrap();
    run_as!(wd, [unstake_ix(&wd, &assets[0])], wd.user.insecure_clone()).await.unwrap();
    assert_eq!(custom(run_as!(wd, [stake_ix(&wd, 20)], wd.user.insecure_clone()).await.unwrap_err()), Some(VaultError::Paused as u32));
    assert_eq!(custom(run_as!(wd, [reroll_ix(&wd, &assets[1], 21)], wd.user.insecure_clone()).await.unwrap_err()), Some(VaultError::Paused as u32));
    run!(wd, [admin_ix(&wd, &authority.pubkey(), VaultInstruction::SetPaused { paused: false }.pack())]).await.unwrap();
    run!(wd, [admin_ix(&wd, &authority.pubkey(), VaultInstruction::SetFees { stake_fee: 5, unstake_fee: 6, reroll_fee: 7 }.pack())]).await.unwrap(); let cfg = config_of(&mut wd).await; assert_eq!((cfg.stake_fee, cfg.unstake_fee, cfg.reroll_fee), (5, 6, 7));
    assert_eq!(custom(run_as!(wd, [admin_ix(&wd, &wd.user.pubkey(), VaultInstruction::SetPaused { paused: true }.pack())], wd.user.insecure_clone()).await.unwrap_err()), Some(VaultError::Unauthorized as u32));
    run!(wd, [admin_ix(&wd, &authority.pubkey(), VaultInstruction::SetAuthority { authority: None }.pack())]).await.unwrap();
    assert_eq!(config_of(&mut wd).await.authority, None);
    assert_eq!(custom(run!(wd, [admin_ix(&wd, &authority.pubkey(), VaultInstruction::SetPaused { paused: true }.pack())]).await.unwrap_err()), Some(VaultError::Unauthorized as u32), "renounced for good");
    // -------- after renouncing, the holders' side still works in full
    run_as!(wd, [unstake_ix(&wd, &assets[1])], wd.user.insecure_clone()).await.unwrap();
    let cfg = config_of(&mut wd).await; assert_eq!((cfg.available, cfg.staked), (2, TOTAL - 2));
}

#[tokio::test]
async fn the_atlas_is_written_in_chunks_then_sealed_for_good() {
    let mut wd = world(vec![]).await; let authority = wd.ctx.payer.insecure_clone(); let atlas = atlas_pda(&wd.program_id, &wd.config).0;
    assert!(custom(run!(wd, [atlas_create_ix(&wd, &authority.pubkey(), 100)]).await.unwrap_err()).is_some(), "no vault yet: refused");
    run!(wd, [initialize_ix(&wd, &authority.pubkey(), TOTAL)]).await.unwrap();
    assert_eq!(custom(run!(wd, [atlas_create_ix(&wd, &authority.pubkey(), 0)]).await.unwrap_err()), Some(VaultError::BadParams as u32));
    assert_eq!(custom(run!(wd, [atlas_create_ix(&wd, &authority.pubkey(), MAX_ATLAS_LEN + 1)]).await.unwrap_err()), Some(VaultError::BadParams as u32));
    assert_eq!(custom(run_as!(wd, [atlas_create_ix(&wd, &wd.user.pubkey(), 100)], wd.user.insecure_clone()).await.unwrap_err()), Some(VaultError::Unauthorized as u32));
    run!(wd, [atlas_create_ix(&wd, &authority.pubkey(), 2_000)]).await.unwrap();
    let d = data(&mut wd.ctx.banks_client, &atlas).await; assert_eq!(d.len(), ATLAS_HEADER_LEN + 2_000); let h = AtlasHeader::unpack(&d).unwrap(); assert_eq!((h.sealed, h.len), (false, 0));
    assert_eq!(custom(run!(wd, [atlas_create_ix(&wd, &authority.pubkey(), 2_000)]).await.unwrap_err()), Some(VaultError::AlreadyInitialized as u32));
    /* chunks in any order; the length follows the highest byte written; out of range and empty writes are refused; a stranger is refused */
    run!(wd, [atlas_write_ix(&wd, &authority.pubkey(), 900, vec![2u8; 900])]).await.unwrap();
    run!(wd, [atlas_write_ix(&wd, &authority.pubkey(), 0, vec![1u8; 900])]).await.unwrap();
    run!(wd, [atlas_write_ix(&wd, &authority.pubkey(), 1_800, vec![3u8; 200])]).await.unwrap();
    assert_eq!(custom(run!(wd, [atlas_write_ix(&wd, &authority.pubkey(), 1_801, vec![9u8; 200])]).await.unwrap_err()), Some(VaultError::AtlasRange as u32));
    assert_eq!(custom(run!(wd, [atlas_write_ix(&wd, &authority.pubkey(), 10, vec![])]).await.unwrap_err()), Some(VaultError::AtlasRange as u32));
    assert_eq!(custom(run_as!(wd, [atlas_write_ix(&wd, &wd.user.pubkey(), 0, vec![7])], wd.user.insecure_clone()).await.unwrap_err()), Some(VaultError::Unauthorized as u32));
    let d = data(&mut wd.ctx.banks_client, &atlas).await; let h = AtlasHeader::unpack(&d).unwrap(); assert_eq!((h.sealed, h.len), (false, 2_000));
    assert!(d[8..908].iter().all(|b| *b == 1) && d[908..1808].iter().all(|b| *b == 2) && d[1808..].iter().all(|b| *b == 3));
    /* a byte can be rewritten before the seal; after the seal nothing moves, not even for the authority; a second seal is refused */
    run!(wd, [atlas_write_ix(&wd, &authority.pubkey(), 5, vec![42])]).await.unwrap(); assert_eq!(data(&mut wd.ctx.banks_client, &atlas).await[13], 42);
    assert_eq!(custom(run_as!(wd, [atlas_seal_ix(&wd, &wd.user.pubkey())], wd.user.insecure_clone()).await.unwrap_err()), Some(VaultError::Unauthorized as u32));
    run!(wd, [atlas_seal_ix(&wd, &authority.pubkey())]).await.unwrap();
    let h = AtlasHeader::unpack(&data(&mut wd.ctx.banks_client, &atlas).await).unwrap(); assert_eq!((h.sealed, h.len), (true, 2_000));
    assert_eq!(custom(run!(wd, [atlas_write_ix(&wd, &authority.pubkey(), 0, vec![9])]).await.unwrap_err()), Some(VaultError::AtlasSealed as u32));
    assert_eq!(custom(run!(wd, [atlas_seal_ix(&wd, &authority.pubkey())]).await.unwrap_err()), Some(VaultError::AtlasSealed as u32));
    assert_eq!(data(&mut wd.ctx.banks_client, &atlas).await[13], 42, "sealed bytes stay");
    /* an empty atlas cannot be sealed */
    let mut wd2 = world(vec![]).await; let auth2 = wd2.ctx.payer.insecure_clone(); run!(wd2, [initialize_ix(&wd2, &auth2.pubkey(), TOTAL)]).await.unwrap(); run!(wd2, [atlas_create_ix(&wd2, &auth2.pubkey(), 50)]).await.unwrap();
    assert_eq!(custom(run!(wd2, [atlas_seal_ix(&wd2, &auth2.pubkey())]).await.unwrap_err()), Some(VaultError::AtlasRange as u32));
}

#[tokio::test]
async fn the_royalty_allowlist_must_name_the_program() {
    /* a Royalties allowlist without this program: the escrow cannot move a Friend to a staker (the stand-in Core models the check on the owner programs of the authority and the new owner) */
    let mut wd = world(vec![Pubkey::new_unique()]).await; let authority = wd.ctx.payer.insecure_clone();
    run!(wd, [initialize_ix(&wd, &authority.pubkey(), TOTAL)]).await.unwrap();
    let assets = wd.assets.clone(); for (i, a) in assets.iter().enumerate() { run!(wd, [register_ix(&wd, &authority.pubkey(), i as u16, a)]).await.unwrap(); }
    run_as!(wd, [stake_ix(&wd, 1)], wd.user.insecure_clone()).await.unwrap(); warp(&mut wd, 3).await;
    let t = ticket_pda(&wd.program_id, &wd.config, &wd.user.pubkey(), 1).0; let d = expected_draw(&mut wd, &t).await;
    assert_eq!(custom(run!(wd, [fulfill_ix(&wd, &authority.pubkey(), &t, &wd.user.pubkey(), &d)]).await.unwrap_err()), Some(fake_core::ROYALTY_BLOCKED));
}

#[tokio::test]
async fn a_deposit_that_does_not_cover_the_unit_is_refused_at_initialize() {
    let mut wd = world(vec![]).await; let authority = wd.ctx.payer.insecure_clone();
    let bad = ix(&wd.program_id, VaultInstruction::Initialize { unit: UNIT, deposit: UNIT, total: TOTAL, delay_slots: DELAY, stake_fee: 0, unstake_fee: 0, reroll_fee: 0 }.pack(),
        vec![s(authority.pubkey()), w(wd.config), w(wd.registry), w(wd.escrow), r(wd.coin.pubkey()), r(wd.collection), r(wd.vault), r(wd.treasury), r(solana_program::system_program::ID)]);
    assert_eq!(custom(run!(wd, [bad]).await.unwrap_err()), Some(VaultError::DepositShort as u32), "1,500,000 sent through a 4% toll leaves 1,440,000: not a unit");
}

#[tokio::test]
async fn unit_test_vectors_for_the_js_mirror() {
    /* the vectors `vault/layout.test.mjs` checks against: fixed keys, fixed numbers, byte-exact */
    let program_id = Pubkey::new_from_array([11u8; 32]); let coin = Pubkey::new_from_array([12u8; 32]);
    let (config, _) = config_pda(&program_id, &coin); let (escrow, _) = escrow_pda(&program_id, &config);
    let cfg = Config { version: VERSION, bump: 1, escrow_bump: 2, registry_bump: 3, paused: false, decimals: 6, authority: Some(Pubkey::new_from_array([7u8; 32])), coin_mint: coin, collection: Pubkey::new_from_array([2u8; 32]), treasury: Pubkey::new_from_array([3u8; 32]), vault: vault_ata(&escrow, &coin), unit: UNIT, deposit: DEPOSIT, total: 666, available: 600, staked: 60, pending: 6, delay_slots: 2, stake_fee: 0, unstake_fee: 0, reroll_fee: 10_000_000, stakes: 100, unstakes: 40, rerolls: 5, created_at: 1_800_000_000 };
    let mut buf = vec![0u8; CONFIG_LEN]; cfg.pack(&mut buf).unwrap();
    let vectors = serde_vectors(&program_id, &coin, &config, &escrow, &buf);
    std::fs::write(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/vectors.json"), vectors).unwrap();
}

fn serde_vectors(program_id: &Pubkey, coin: &Pubkey, config: &Pubkey, escrow: &Pubkey, config_bytes: &[u8]) -> String {
    let hex = |b: &[u8]| b.iter().map(|x| format!("{:02x}", x)).collect::<String>();
    let (registry, _) = registry_pda(program_id, config); let asset = Pubkey::new_from_array([9u8; 32]); let (slot, _) = slot_pda(program_id, config, &asset); let owner = Pubkey::new_from_array([5u8; 32]); let (ticket, _) = ticket_pda(program_id, config, &owner, 42);
    let sh = { let mut v = 3u64.to_le_bytes().to_vec(); for (s, b) in [(110u64, 10u8), (109, 9), (108, 8)] { v.extend(s.to_le_bytes()); v.extend([b; 32]); } v };
    let hash = draw_hash(&sh, 106, 2).unwrap(); let pos = draw_position(&hash, &ticket, 600);
    let ix_init = VaultInstruction::Initialize { unit: UNIT, deposit: DEPOSIT, total: 666, delay_slots: 2, stake_fee: 0, unstake_fee: 0, reroll_fee: 10_000_000 }.pack();
    let ix_auth = VaultInstruction::SetAuthority { authority: Some(Pubkey::new_from_array([6u8; 32])) }.pack();
    let ix_reg = VaultInstruction::RegisterAsset { index: 665, traits: [0, 3, 1, 7, 2, NO_TRAIT, NO_TRAIT, NO_TRAIT] }.pack();
    let ix_atlas = VaultInstruction::WriteAtlas { offset: 900, data: vec![1, 2, 3] }.pack();
    let (atlas, _) = atlas_pda(program_id, config);
    let sl = Slot { version: VERSION, bump: 250, index: 665, state: SLOT_STAKED, asset, times_staked: 3, staked_at: 1_800_000_100, last_owner: owner, traits: [0, 3, 1, 7, 2, NO_TRAIT, NO_TRAIT, NO_TRAIT] }; let mut slot_bytes = vec![0u8; SLOT_LEN]; sl.pack(&mut slot_bytes).unwrap();
    let ah = AtlasHeader { version: VERSION, bump: 7, sealed: true, len: 1234 }; let mut atlas_bytes = vec![0u8; ATLAS_HEADER_LEN]; ah.pack(&mut atlas_bytes).unwrap();
    let core = core_asset(&{ let mut d = vec![CORE_KEY_ASSET_V1]; d.extend(owner.as_ref()); d.push(CORE_UA_COLLECTION); d.extend(Pubkey::new_from_array([2u8; 32]).as_ref()); d }).unwrap();
    format!("{{\"programId\":\"{}\",\"coin\":\"{}\",\"config\":\"{}\",\"escrow\":\"{}\",\"registry\":\"{}\",\"asset\":\"{}\",\"slot\":\"{}\",\"owner\":\"{}\",\"ticket\":\"{}\",\"vault\":\"{}\",\"configHex\":\"{}\",\"configLen\":{},\"slotLen\":{},\"ticketLen\":{},\"registryLen666\":{},\"drawHashHex\":\"{}\",\"drawPosition\":{},\"ixInitHex\":\"{}\",\"ixSetAuthorityHex\":\"{}\",\"ixFulfillHex\":\"{}\",\"coreOwner\":\"{}\",\"coreCollection\":\"{}\",\"coreTransferHex\":\"{}\",\"atlas\":\"{}\",\"ixRegisterHex\":\"{}\",\"ixWriteAtlasHex\":\"{}\",\"slotHex\":\"{}\",\"atlasHeaderHex\":\"{}\",\"maxAtlas\":{},\"atlasHeaderLen\":{}}}",
        program_id, coin, config, escrow, registry, asset, slot, owner, ticket, vault_ata(escrow, coin), hex(config_bytes), CONFIG_LEN, SLOT_LEN, TICKET_LEN, registry_len(666), hex(&hash), pos, hex(&ix_init), hex(&ix_auth), hex(&VaultInstruction::Fulfill.pack()), core.0, core.1.unwrap(), hex(&CORE_TRANSFER_V1), atlas, hex(&ix_reg), hex(&ix_atlas), hex(&slot_bytes), hex(&atlas_bytes), MAX_ATLAS_LEN, ATLAS_HEADER_LEN)
}
