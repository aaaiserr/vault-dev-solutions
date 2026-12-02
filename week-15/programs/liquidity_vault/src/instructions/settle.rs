use anchor_lang::prelude::*;
use anchor_spl::token::TokenAccount;

use crate::errors::VaultError;
use crate::state::Vault;

#[derive(Accounts)]
pub struct Settle<'info> {
    pub admin: Signer<'info>,

    #[account(mut, has_one = admin @ VaultError::Unauthorized, has_one = token_b)]
    pub vault: Box<Account<'info, Vault>>,

    pub token_b: Box<Account<'info, TokenAccount>>,
}

/// Вернуть vault в обычный режим: позиции нет и TOKEN_B = 0, значит всё снова в TOKEN_A
/// и цену доли можно честно считать по балансу. Клиент шлёт её одной транзакцией
/// со swap(u64::MAX, B → A), чтобы на аккаунте не осталось «пыли».
pub fn handler(ctx: Context<Settle>) -> Result<()> {
    require!(!ctx.accounts.vault.has_position(), VaultError::PositionStillOpen);
    require!(ctx.accounts.token_b.amount == 0, VaultError::TokenBRemaining);
    ctx.accounts.vault.in_market = false;
    msg!("Vault settled");
    Ok(())
}
