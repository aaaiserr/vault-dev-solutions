use anchor_lang::prelude::*;

#[error_code]
pub enum VaultError {
    #[msg("Только админ vault может это сделать")]
    Unauthorized,
    #[msg("Сумма должна быть больше нуля")]
    ZeroAmount,
    #[msg("Получится меньше минимума — цена изменилась")]
    Slippage,
    #[msg("Слишком маленькая сумма: выходит 0")]
    AmountTooSmall,
    #[msg("Деньги vault в рынке: deposit и withdraw откроются после settle")]
    InMarket,
    #[msg("Пул не совпадает с пулом vault")]
    WrongPool,
    #[msg("Токены не совпадают с парой пула")]
    WrongMint,
    #[msg("Неверный ценовой диапазон")]
    InvalidRange,
    #[msg("Позиция уже открыта")]
    PositionAlreadyOpen,
    #[msg("Открытой позиции нет или передана чужая")]
    NoPosition,
    #[msg("Сначала закройте позицию")]
    PositionStillOpen,
    #[msg("На vault остался TOKEN_B — сначала обменяйте его в TOKEN_A")]
    TokenBRemaining,
    #[msg("Переполнение")]
    MathOverflow,
}
