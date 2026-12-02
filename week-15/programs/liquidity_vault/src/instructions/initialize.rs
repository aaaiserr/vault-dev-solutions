use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};
use raydium_clmm_cpi::states::PoolState;

use crate::constants::*;
use crate::errors::VaultError;
use crate::state::Vault;

/// Создать vault для пула Raydium CLMM. Вызывающий становится админом.
#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    /// Пул Raydium CLMM: AccountLoader проверяет, что аккаунт принадлежит программе Raydium
    pub pool: AccountLoader<'info, PoolState>,

    pub mint_a: Box<Account<'info, Mint>>,
    pub mint_b: Box<Account<'info, Mint>>,

    #[account(
        init,
        payer = admin,
        space = 8 + Vault::INIT_SPACE,
        seeds = [VAULT_SEED, pool.key().as_ref()],
        bump,
    )]
    pub vault: Box<Account<'info, Vault>>,

    /// CHECK: PDA без данных — владелец токенов vault и плательщик ренты за аккаунты Raydium
    #[account(seeds = [AUTHORITY_SEED, vault.key().as_ref()], bump)]
    pub authority: UncheckedAccount<'info>,

    #[account(
        init,
        payer = admin,
        seeds = [TOKEN_A_SEED, vault.key().as_ref()],
        bump,
        token::mint = mint_a,
        token::authority = authority,
    )]
    pub token_a: Box<Account<'info, TokenAccount>>,

    #[account(
        init,
        payer = admin,
        seeds = [TOKEN_B_SEED, vault.key().as_ref()],
        bump,
        token::mint = mint_b,
        token::authority = authority,
    )]
    pub token_b: Box<Account<'info, TokenAccount>>,

    /// Доли vault: на 3 знака больше, чем у TOKEN_A (см. constants.rs), выпускает только authority
    #[account(
        init,
        payer = admin,
        seeds = [SHARES_SEED, vault.key().as_ref()],
        bump,
        mint::decimals = mint_a.decimals + SHARE_DECIMALS_OFFSET,
        mint::authority = authority,
    )]
    pub share_mint: Box<Account<'info, Mint>>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<Initialize>) -> Result<()> {
    {
        let pool = ctx.accounts.pool.load()?;
        let (a, b) = (ctx.accounts.mint_a.key(), ctx.accounts.mint_b.key());
        let pair_ok = (pool.token_mint_0 == a && pool.token_mint_1 == b) || (pool.token_mint_0 == b && pool.token_mint_1 == a);
        require!(pair_ok, VaultError::WrongMint);
    }

    let vault = &mut ctx.accounts.vault;
    vault.admin = ctx.accounts.admin.key();
    vault.pool = ctx.accounts.pool.key();
    vault.mint_a = ctx.accounts.mint_a.key();
    vault.mint_b = ctx.accounts.mint_b.key();
    vault.token_a = ctx.accounts.token_a.key();
    vault.token_b = ctx.accounts.token_b.key();
    vault.share_mint = ctx.accounts.share_mint.key();
    vault.position_nft = Pubkey::default();
    vault.in_market = false;
    vault.bump = ctx.bumps.vault;
    vault.authority_bump = ctx.bumps.authority;

    msg!("Vault created for pool {}", vault.pool);
    Ok(())
}
