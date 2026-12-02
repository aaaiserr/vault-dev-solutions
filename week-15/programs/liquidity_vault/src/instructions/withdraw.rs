use anchor_lang::prelude::*;
use anchor_spl::token::{self, Burn, Mint, Token, TokenAccount, Transfer};

use crate::constants::*;
use crate::errors::VaultError;
use crate::math::assets_for_withdraw;
use crate::state::Vault;

#[derive(Accounts)]
pub struct Withdraw<'info> {
    pub user: Signer<'info>,

    #[account(has_one = token_a, has_one = share_mint)]
    pub vault: Box<Account<'info, Vault>>,

    /// CHECK: PDA-владелец токенов vault, подписывает перевод пользователю
    #[account(seeds = [AUTHORITY_SEED, vault.key().as_ref()], bump = vault.authority_bump)]
    pub authority: UncheckedAccount<'info>,

    #[account(mut)]
    pub token_a: Box<Account<'info, TokenAccount>>,

    #[account(mut)]
    pub share_mint: Box<Account<'info, Mint>>,

    #[account(mut, token::mint = vault.mint_a, token::authority = user)]
    pub user_token_a: Box<Account<'info, TokenAccount>>,

    #[account(mut, token::mint = share_mint, token::authority = user)]
    pub user_shares: Box<Account<'info, TokenAccount>>,

    pub token_program: Program<'info, Token>,
}

/// Сжечь `shares` долей (u64::MAX — все свои) и получить TOKEN_A. `min_out` — защита от недополучения.
pub fn handler(ctx: Context<Withdraw>, shares: u64, min_out: u64) -> Result<()> {
    require!(!ctx.accounts.vault.in_market, VaultError::InMarket);
    let shares = if shares == u64::MAX { ctx.accounts.user_shares.amount } else { shares };
    require!(shares > 0, VaultError::ZeroAmount);

    let out = assets_for_withdraw(shares, ctx.accounts.token_a.amount, ctx.accounts.share_mint.supply)?;
    require!(out > 0, VaultError::AmountTooSmall);
    require!(out >= min_out, VaultError::Slippage);

    let a = &ctx.accounts;
    // если долей у пользователя меньше — burn сам вернёт ошибку Token Program
    token::burn(
        CpiContext::new(
            a.token_program.to_account_info(),
            Burn {
                mint: a.share_mint.to_account_info(),
                from: a.user_shares.to_account_info(),
                authority: a.user.to_account_info(),
            },
        ),
        shares,
    )?;

    let vault_key = a.vault.key();
    let seeds: &[&[u8]] = &[AUTHORITY_SEED, vault_key.as_ref(), &[a.vault.authority_bump]];
    token::transfer(
        CpiContext::new_with_signer(
            a.token_program.to_account_info(),
            Transfer {
                from: a.token_a.to_account_info(),
                to: a.user_token_a.to_account_info(),
                authority: a.authority.to_account_info(),
            },
            &[seeds],
        ),
        out,
    )?;

    msg!("Withdraw: {} shares -> {} tokens", shares, out);
    Ok(())
}
