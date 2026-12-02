//! Liquidity Vault — неделя 15 (Solana Demo Day).
//!
//! Пользователи вносят TOKEN_A и получают доли; админ ведёт стратегию в пуле Raydium CLMM:
//! swap → позиция в ценовом диапазоне → комиссии → закрытие → settle. Пока деньги в рынке,
//! deposit и withdraw закрыты. Каждая инструкция — отдельный файл в `instructions/`.
use anchor_lang::prelude::*;

pub mod constants;
pub mod errors;
pub mod instructions;
pub mod math;
pub mod state;

use instructions::*;

declare_id!("9JawZDpHMEjorS3enY8ApZLTL9aQp3x1zLxCxyT4f7y");

#[program]
pub mod liquidity_vault {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        initialize::handler(ctx)
    }

    pub fn deposit(ctx: Context<Deposit>, amount: u64, min_shares: u64) -> Result<()> {
        deposit::handler(ctx, amount, min_shares)
    }

    pub fn withdraw(ctx: Context<Withdraw>, shares: u64, min_out: u64) -> Result<()> {
        withdraw::handler(ctx, shares, min_out)
    }

    pub fn swap<'info>(ctx: Context<'_, '_, 'info, 'info, Swap<'info>>, amount_in: u64, min_out: u64, a_to_b: bool) -> Result<()> {
        swap::handler(ctx, amount_in, min_out, a_to_b)
    }

    pub fn open_position<'info>(
        ctx: Context<'_, '_, 'info, 'info, OpenPosition<'info>>,
        tick_lower: i32,
        tick_upper: i32,
        tick_array_lower_start: i32,
        tick_array_upper_start: i32,
        amount_a_max: u64,
        amount_b_max: u64,
    ) -> Result<()> {
        open_position::handler(
            ctx,
            tick_lower,
            tick_upper,
            tick_array_lower_start,
            tick_array_upper_start,
            amount_a_max,
            amount_b_max,
        )
    }

    pub fn collect_fees<'info>(ctx: Context<'_, '_, 'info, 'info, ManagePosition<'info>>) -> Result<()> {
        position::collect_fees_handler(ctx)
    }

    pub fn close_position<'info>(ctx: Context<'_, '_, 'info, 'info, ManagePosition<'info>>, min_a: u64, min_b: u64) -> Result<()> {
        position::close_position_handler(ctx, min_a, min_b)
    }

    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        settle::handler(ctx)
    }
}
