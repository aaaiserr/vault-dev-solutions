use anchor_lang::prelude::*;
use anchor_spl::memo::Memo;
use anchor_spl::token::{Token, TokenAccount};
use anchor_spl::token_2022::Token2022;
use raydium_clmm_cpi::{cpi, program::RaydiumClmm, states::PoolState};

use crate::constants::*;
use crate::errors::VaultError;
use crate::state::Vault;

#[derive(Accounts)]
pub struct Swap<'info> {
    pub admin: Signer<'info>,

    #[account(mut, has_one = admin @ VaultError::Unauthorized, has_one = pool @ VaultError::WrongPool, has_one = token_a, has_one = token_b)]
    pub vault: Box<Account<'info, Vault>>,

    /// CHECK: PDA-владелец токенов vault, подписывает обмен
    #[account(mut, seeds = [AUTHORITY_SEED, vault.key().as_ref()], bump = vault.authority_bump)]
    pub authority: UncheckedAccount<'info>,

    #[account(mut)]
    pub token_a: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub token_b: Box<Account<'info, TokenAccount>>,

    // ─── Raydium ────────────────────────────────────────────────────────────
    #[account(mut)]
    pub pool: AccountLoader<'info, PoolState>,
    /// CHECK: должен совпадать с pool.amm_config — проверяем в обработчике
    pub amm_config: UncheckedAccount<'info>,
    /// CHECK: хранилища пула — сверяем с pool в обработчике
    #[account(mut)]
    pub pool_vault_a: UncheckedAccount<'info>,
    /// CHECK: см. выше
    #[account(mut)]
    pub pool_vault_b: UncheckedAccount<'info>,
    /// CHECK: должен совпадать с pool.observation_key — проверяем в обработчике
    #[account(mut)]
    pub observation: UncheckedAccount<'info>,
    /// CHECK: mint TOKEN_A (сверяем с vault)
    #[account(address = vault.mint_a)]
    pub mint_a: UncheckedAccount<'info>,
    /// CHECK: mint TOKEN_B (сверяем с vault)
    #[account(address = vault.mint_b)]
    pub mint_b: UncheckedAccount<'info>,

    pub clmm_program: Program<'info, RaydiumClmm>,
    pub token_program: Program<'info, Token>,
    pub token_program_2022: Program<'info, Token2022>,
    pub memo_program: Program<'info, Memo>,
    // remaining_accounts: tick_array_bitmap_extension + tick arrays по пути обмена
}

/// Обменять `amount_in` (u64::MAX — весь баланс) TOKEN_A → TOKEN_B (`a_to_b`) или обратно.
/// Меньше `min_out` на выходе — Raydium откатывает всю транзакцию.
pub fn handler<'info>(ctx: Context<'_, '_, 'info, 'info, Swap<'info>>, amount_in: u64, min_out: u64, a_to_b: bool) -> Result<()> {
    let a = &ctx.accounts;
    let amount_in = match (amount_in, a_to_b) {
        (u64::MAX, true) => a.token_a.amount,
        (u64::MAX, false) => a.token_b.amount,
        (x, _) => x,
    };
    require!(amount_in > 0, VaultError::ZeroAmount);

    {
        let pool = a.pool.load()?;
        require_keys_eq!(a.amm_config.key(), pool.amm_config, VaultError::WrongPool);
        require_keys_eq!(a.observation.key(), pool.observation_key, VaultError::WrongPool);
        let (vault_a, vault_b) = if pool.token_mint_0 == a.vault.mint_a {
            (pool.token_vault_0, pool.token_vault_1)
        } else {
            (pool.token_vault_1, pool.token_vault_0)
        };
        require_keys_eq!(a.pool_vault_a.key(), vault_a, VaultError::WrongPool);
        require_keys_eq!(a.pool_vault_b.key(), vault_b, VaultError::WrongPool);
    }

    let (input, output, input_vault, output_vault, input_mint, output_mint) = if a_to_b {
        (&a.token_a, &a.token_b, &a.pool_vault_a, &a.pool_vault_b, &a.mint_a, &a.mint_b)
    } else {
        (&a.token_b, &a.token_a, &a.pool_vault_b, &a.pool_vault_a, &a.mint_b, &a.mint_a)
    };

    let vault_key = a.vault.key();
    let seeds: &[&[u8]] = &[AUTHORITY_SEED, vault_key.as_ref(), &[a.vault.authority_bump]];
    let signer = &[seeds];
    let cpi_ctx = CpiContext::new_with_signer(
        a.clmm_program.to_account_info(),
        cpi::accounts::SwapSingleV2 {
            payer: a.authority.to_account_info(),
            amm_config: a.amm_config.to_account_info(),
            pool_state: a.pool.to_account_info(),
            input_token_account: input.to_account_info(),
            output_token_account: output.to_account_info(),
            input_vault: input_vault.to_account_info(),
            output_vault: output_vault.to_account_info(),
            observation_state: a.observation.to_account_info(),
            token_program: a.token_program.to_account_info(),
            token_program_2022: a.token_program_2022.to_account_info(),
            memo_program: a.memo_program.to_account_info(),
            input_vault_mint: input_mint.to_account_info(),
            output_vault_mint: output_mint.to_account_info(),
        },
        signer,
    )
    .with_remaining_accounts(ctx.remaining_accounts.to_vec());
    // is_base_input = true: amount_in — точная сумма на входе, min_out — минимум на выходе
    cpi::swap_v2(cpi_ctx, amount_in, min_out, 0, true)?;

    ctx.accounts.vault.in_market = true;
    msg!("Swap: {} in, a_to_b={}", amount_in, a_to_b);
    Ok(())
}
