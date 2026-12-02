use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};

use crate::constants::*;
use crate::errors::VaultError;
use crate::math::shares_for_deposit;
use crate::state::Vault;

#[derive(Accounts)]
pub struct Deposit<'info> {
    pub user: Signer<'info>,

    #[account(has_one = token_a, has_one = share_mint)]
    pub vault: Box<Account<'info, Vault>>,

    /// CHECK: PDA-владелец токенов vault, подписывает выпуск долей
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

/// Внести `amount` TOKEN_A и получить доли. `min_shares` — защита: меньше долей — откат.
pub fn handler(ctx: Context<Deposit>, amount: u64, min_shares: u64) -> Result<()> {
    require!(amount > 0, VaultError::ZeroAmount);
    require!(!ctx.accounts.vault.in_market, VaultError::InMarket);

    // Цена доли — по реальному балансу vault, а не по сохранённому счётчику
    let shares = shares_for_deposit(amount, ctx.accounts.token_a.amount, ctx.accounts.share_mint.supply)?;
    require!(shares > 0, VaultError::AmountTooSmall);
    require!(shares >= min_shares, VaultError::Slippage);

    let a = &ctx.accounts;
    token::transfer(
        CpiContext::new(
            a.token_program.to_account_info(),
            Transfer {
                from: a.user_token_a.to_account_info(),
                to: a.token_a.to_account_info(),
                authority: a.user.to_account_info(),
            },
        ),
        amount,
    )?;

    let vault_key = a.vault.key();
    let seeds: &[&[u8]] = &[AUTHORITY_SEED, vault_key.as_ref(), &[a.vault.authority_bump]];
    token::mint_to(
        CpiContext::new_with_signer(
            a.token_program.to_account_info(),
            MintTo {
                mint: a.share_mint.to_account_info(),
                to: a.user_shares.to_account_info(),
                authority: a.authority.to_account_info(),
            },
            &[seeds],
        ),
        shares,
    )?;

    msg!("Deposit: {} tokens -> {} shares", amount, shares);
    Ok(())
}
