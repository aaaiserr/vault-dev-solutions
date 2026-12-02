use anchor_lang::prelude::*;

/// Vault, привязанный к одному пулу Raydium CLMM (пара TOKEN_A / TOKEN_B).
///
/// PDA `["vault", pool]` — на один пул один vault.
/// Токенами, share-mint и позицией владеет отдельный PDA `authority` (`["authority", vault]`):
/// у него нет данных, поэтому он может ещё и платить SOL за аккаунты Raydium.
#[account]
#[derive(InitSpace)]
pub struct Vault {
    /// Кто управляет стратегией: swap и позиция
    pub admin: Pubkey,
    /// Пул Raydium CLMM — задаётся один раз при создании, другой пул vault не примет
    pub pool: Pubkey,
    /// Основной токен: его вносят и выводят пользователи
    pub mint_a: Pubkey,
    /// Второй токен пары
    pub mint_b: Pubkey,
    pub token_a: Pubkey,
    pub token_b: Pubkey,
    pub share_mint: Pubkey,
    /// NFT открытой позиции; `Pubkey::default()` — позиции нет
    pub position_nft: Pubkey,
    /// Деньги «в рынке» (есть TOKEN_B или позиция): deposit и withdraw закрыты
    pub in_market: bool,
    /// Сколько комиссий позиции собрано за всё время
    pub fees_a: u64,
    pub fees_b: u64,
    pub bump: u8,
    pub authority_bump: u8,
}

impl Vault {
    pub fn has_position(&self) -> bool {
        self.position_nft != Pubkey::default()
    }
}
