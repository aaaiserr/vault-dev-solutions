//! Collect fees и close position: общие аккаунты и вывод ликвидности из позиции.
use anchor_lang::prelude::*;
use anchor_spl::memo::Memo;
use anchor_spl::token::{Token, TokenAccount};
use anchor_spl::token_2022::Token2022;
use raydium_clmm_cpi::{
    cpi,
    program::RaydiumClmm,
    states::{PersonalPositionState, PoolState},
};

use crate::constants::*;
use crate::errors::VaultError;
use crate::state::Vault;

#[derive(Accounts)]
pub struct ManagePosition<'info> {
    pub admin: Signer<'info>,

    #[account(mut, has_one = admin @ VaultError::Unauthorized, has_one = pool @ VaultError::WrongPool, has_one = token_a, has_one = token_b)]
    pub vault: Box<Account<'info, Vault>>,

    /// CHECK: PDA-владелец NFT позиции; сюда же Raydium вернёт ренту при закрытии
    #[account(mut, seeds = [AUTHORITY_SEED, vault.key().as_ref()], bump = vault.authority_bump)]
    pub authority: UncheckedAccount<'info>,

    #[account(mut)]
    pub token_a: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub token_b: Box<Account<'info, TokenAccount>>,

    // ─── Raydium ────────────────────────────────────────────────────────────
    #[account(mut)]
    pub pool: AccountLoader<'info, PoolState>,
    /// CHECK: NFT позиции — только тот, что записан в vault
    #[account(mut, address = vault.position_nft @ VaultError::NoPosition)]
    pub position_nft_mint: UncheckedAccount<'info>,
    /// CHECK: ATA authority с NFT, Raydium проверяет mint и владельца
    #[account(mut)]
    pub position_nft_account: UncheckedAccount<'info>,
    #[account(
        mut,
        constraint = personal_position.nft_mint == vault.position_nft @ VaultError::NoPosition,
        constraint = personal_position.pool_id == pool.key() @ VaultError::WrongPool,
    )]
    pub personal_position: Box<Account<'info, PersonalPositionState>>,
    /// CHECK: tick arrays позиции, Raydium сверяет с пулом
    #[account(mut)]
    pub tick_array_lower: UncheckedAccount<'info>,
    /// CHECK: см. выше
    #[account(mut)]
    pub tick_array_upper: UncheckedAccount<'info>,
    /// CHECK: хранилища пула, Raydium сверяет с пулом
    #[account(mut)]
    pub pool_vault_0: UncheckedAccount<'info>,
    /// CHECK: см. выше
    #[account(mut)]
    pub pool_vault_1: UncheckedAccount<'info>,
    /// CHECK: mint token_0 пула
    pub mint_0: UncheckedAccount<'info>,
    /// CHECK: mint token_1 пула
    pub mint_1: UncheckedAccount<'info>,

    pub clmm_program: Program<'info, RaydiumClmm>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub token_program_2022: Program<'info, Token2022>,
    pub memo_program: Program<'info, Memo>,
    // remaining_accounts: tick_array_bitmap_extension
}

/// CPI decrease_liquidity_v2: вывести `liquidity` (0 — только комиссии) на аккаунты vault.
fn decrease<'info>(a: &ManagePosition<'info>, remaining: &[AccountInfo<'info>], liquidity: u128, min_a: u64, min_b: u64) -> Result<()> {
    let a_is_0 = a.pool.load()?.token_mint_0 == a.vault.mint_a;
    let (to_0, to_1, min_0, min_1) = if a_is_0 {
        (&a.token_a, &a.token_b, min_a, min_b)
    } else {
        (&a.token_b, &a.token_a, min_b, min_a)
    };
    let vault_key = a.vault.key();
    let seeds: &[&[u8]] = &[AUTHORITY_SEED, vault_key.as_ref(), &[a.vault.authority_bump]];
    let signer = &[seeds];
    let cpi_ctx = CpiContext::new_with_signer(
        a.clmm_program.to_account_info(),
        cpi::accounts::DecreaseLiquidityV2 {
            nft_owner: a.authority.to_account_info(),
            nft_account: a.position_nft_account.to_account_info(),
            personal_position: a.personal_position.to_account_info(),
            pool_state: a.pool.to_account_info(),
            protocol_position: a.personal_position.to_account_info(), // устаревшее поле Raydium
            token_vault_0: a.pool_vault_0.to_account_info(),
            token_vault_1: a.pool_vault_1.to_account_info(),
            tick_array_lower: a.tick_array_lower.to_account_info(),
            tick_array_upper: a.tick_array_upper.to_account_info(),
            recipient_token_account_0: to_0.to_account_info(),
            recipient_token_account_1: to_1.to_account_info(),
            token_program: a.token_program.to_account_info(),
            token_program_2022: a.token_program_2022.to_account_info(),
            memo_program: a.memo_program.to_account_info(),
            vault_0_mint: a.mint_0.to_account_info(),
            vault_1_mint: a.mint_1.to_account_info(),
        },
        signer,
    )
    .with_remaining_accounts(remaining.to_vec());
    cpi::decrease_liquidity_v2(cpi_ctx, liquidity, min_0, min_1)
}

/// Забрать комиссии (ликвидность 0) и прибавить их к счётчикам vault.
fn collect<'info>(a: &mut ManagePosition<'info>, remaining: &[AccountInfo<'info>]) -> Result<(u64, u64)> {
    let (before_a, before_b) = (a.token_a.amount, a.token_b.amount);
    decrease(a, remaining, 0, 0, 0)?;
    a.token_a.reload()?;
    a.token_b.reload()?;
    let fee_a = a.token_a.amount.saturating_sub(before_a);
    let fee_b = a.token_b.amount.saturating_sub(before_b);
    a.vault.fees_a = a.vault.fees_a.checked_add(fee_a).ok_or(VaultError::MathOverflow)?;
    a.vault.fees_b = a.vault.fees_b.checked_add(fee_b).ok_or(VaultError::MathOverflow)?;
    Ok((fee_a, fee_b))
}

pub fn collect_fees_handler<'info>(ctx: Context<'_, '_, 'info, 'info, ManagePosition<'info>>) -> Result<()> {
    let (fee_a, fee_b) = collect(ctx.accounts, ctx.remaining_accounts)?;
    msg!("Fees collected: A +{}, B +{}", fee_a, fee_b);
    Ok(())
}

/// Закрыть позицию: сначала комиссии (в счётчик), потом вся ликвидность, потом сжечь NFT.
/// `min_a` / `min_b` — защита от проскальзывания при выводе ликвидности.
pub fn close_position_handler<'info>(ctx: Context<'_, '_, 'info, 'info, ManagePosition<'info>>, min_a: u64, min_b: u64) -> Result<()> {
    let liquidity = ctx.accounts.personal_position.liquidity;
    collect(ctx.accounts, ctx.remaining_accounts)?;
    decrease(ctx.accounts, ctx.remaining_accounts, liquidity, min_a, min_b)?;

    let a = &ctx.accounts;
    let vault_key = a.vault.key();
    let seeds: &[&[u8]] = &[AUTHORITY_SEED, vault_key.as_ref(), &[a.vault.authority_bump]];
    cpi::close_position(CpiContext::new_with_signer(
        a.clmm_program.to_account_info(),
        cpi::accounts::ClosePosition {
            nft_owner: a.authority.to_account_info(), // рента позиции вернётся authority — пригодится для следующей
            position_nft_mint: a.position_nft_mint.to_account_info(),
            position_nft_account: a.position_nft_account.to_account_info(),
            personal_position: a.personal_position.to_account_info(),
            system_program: a.system_program.to_account_info(),
            // NFT — Token-2022; в CPI-структуре поле называется token_program, Raydium сверяет его с mint
            token_program: a.token_program_2022.to_account_info(),
        },
        &[seeds],
    ))?;

    ctx.accounts.vault.position_nft = Pubkey::default();
    msg!("Position closed, liquidity {}", liquidity);
    Ok(())
}
