use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{Token, TokenAccount};
use anchor_spl::token_2022::Token2022;
use raydium_clmm_cpi::{cpi, program::RaydiumClmm, states::PoolState};

use crate::constants::*;
use crate::errors::VaultError;
use crate::state::Vault;

#[derive(Accounts)]
pub struct OpenPosition<'info> {
    pub admin: Signer<'info>,

    #[account(mut, has_one = admin @ VaultError::Unauthorized, has_one = pool @ VaultError::WrongPool, has_one = token_a, has_one = token_b)]
    pub vault: Box<Account<'info, Vault>>,

    /// CHECK: PDA без данных: владелец NFT позиции и токенов, платит ренту за аккаунты Raydium
    #[account(mut, seeds = [AUTHORITY_SEED, vault.key().as_ref()], bump = vault.authority_bump)]
    pub authority: UncheckedAccount<'info>,

    #[account(mut)]
    pub token_a: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub token_b: Box<Account<'info, TokenAccount>>,

    // ─── Raydium (новые аккаунты создаёт и проверяет сам Raydium) ──────────
    #[account(mut)]
    pub pool: AccountLoader<'info, PoolState>,
    /// Новый mint NFT позиции — свежий keypair с клиента
    #[account(mut)]
    pub position_nft_mint: Signer<'info>,
    /// CHECK: ATA authority для NFT (Token-2022), создаёт Raydium
    #[account(mut)]
    pub position_nft_account: UncheckedAccount<'info>,
    /// CHECK: personal_position PDA, создаёт Raydium
    #[account(mut)]
    pub personal_position: UncheckedAccount<'info>,
    /// CHECK: tick array нижней границы, Raydium сверяет с пулом
    #[account(mut)]
    pub tick_array_lower: UncheckedAccount<'info>,
    /// CHECK: tick array верхней границы, Raydium сверяет с пулом
    #[account(mut)]
    pub tick_array_upper: UncheckedAccount<'info>,
    /// CHECK: хранилище пула token_0, Raydium сверяет с пулом
    #[account(mut)]
    pub pool_vault_0: UncheckedAccount<'info>,
    /// CHECK: хранилище пула token_1, Raydium сверяет с пулом
    #[account(mut)]
    pub pool_vault_1: UncheckedAccount<'info>,
    /// CHECK: mint token_0 пула
    pub mint_0: UncheckedAccount<'info>,
    /// CHECK: mint token_1 пула
    pub mint_1: UncheckedAccount<'info>,

    pub clmm_program: Program<'info, RaydiumClmm>,
    pub rent: Sysvar<'info, Rent>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub token_program_2022: Program<'info, Token2022>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    // remaining_accounts: tick_array_bitmap_extension
}

/// Положить TOKEN_A и TOKEN_B vault в ценовой диапазон [tick_lower, tick_upper].
/// Ликвидность Raydium считает от `amount_a_max`; TOKEN_B возьмёт сколько нужно, но не больше `amount_b_max`.
pub fn handler<'info>(
    ctx: Context<'_, '_, 'info, 'info, OpenPosition<'info>>,
    tick_lower: i32,
    tick_upper: i32,
    tick_array_lower_start: i32,
    tick_array_upper_start: i32,
    amount_a_max: u64,
    amount_b_max: u64,
) -> Result<()> {
    require!(tick_lower < tick_upper, VaultError::InvalidRange);
    require!(amount_a_max > 0, VaultError::ZeroAmount);
    let a = &ctx.accounts;
    require!(!a.vault.has_position(), VaultError::PositionAlreadyOpen);

    // В пуле токены упорядочены по адресу: TOKEN_A может быть и token_0, и token_1
    let a_is_0 = a.pool.load()?.token_mint_0 == a.vault.mint_a;
    let (account_0, account_1, max_0, max_1) = if a_is_0 {
        (&a.token_a, &a.token_b, amount_a_max, amount_b_max)
    } else {
        (&a.token_b, &a.token_a, amount_b_max, amount_a_max)
    };

    let vault_key = a.vault.key();
    let seeds: &[&[u8]] = &[AUTHORITY_SEED, vault_key.as_ref(), &[a.vault.authority_bump]];
    let signer = &[seeds];
    let cpi_ctx = CpiContext::new_with_signer(
        a.clmm_program.to_account_info(),
        cpi::accounts::OpenPositionWithToken22Nft {
            payer: a.authority.to_account_info(), // токены списываются с authority — approve не нужен
            position_nft_owner: a.authority.to_account_info(),
            position_nft_mint: a.position_nft_mint.to_account_info(),
            position_nft_account: a.position_nft_account.to_account_info(),
            pool_state: a.pool.to_account_info(),
            protocol_position: a.personal_position.to_account_info(), // устаревшее поле Raydium
            tick_array_lower: a.tick_array_lower.to_account_info(),
            tick_array_upper: a.tick_array_upper.to_account_info(),
            personal_position: a.personal_position.to_account_info(),
            token_account_0: account_0.to_account_info(),
            token_account_1: account_1.to_account_info(),
            token_vault_0: a.pool_vault_0.to_account_info(),
            token_vault_1: a.pool_vault_1.to_account_info(),
            rent: a.rent.to_account_info(),
            system_program: a.system_program.to_account_info(),
            token_program: a.token_program.to_account_info(),
            associated_token_program: a.associated_token_program.to_account_info(),
            token_program_2022: a.token_program_2022.to_account_info(),
            vault_0_mint: a.mint_0.to_account_info(),
            vault_1_mint: a.mint_1.to_account_info(),
        },
        signer,
    )
    .with_remaining_accounts(ctx.remaining_accounts.to_vec());

    cpi::open_position_with_token22_nft(
        cpi_ctx,
        tick_lower,
        tick_upper,
        tick_array_lower_start,
        tick_array_upper_start,
        0, // ликвидность посчитает Raydium из base-суммы
        max_0,
        max_1,
        false,
        Some(a_is_0), // base — TOKEN_A
    )?;

    let vault = &mut ctx.accounts.vault;
    vault.position_nft = ctx.accounts.position_nft_mint.key();
    vault.in_market = true;
    msg!("Position opened: ticks [{}, {}]", tick_lower, tick_upper);
    Ok(())
}
