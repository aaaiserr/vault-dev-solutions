use crate::constants::{VIRTUAL_ASSETS, VIRTUAL_SHARES};
use crate::errors::VaultError;
use anchor_lang::prelude::*;

/// x * num / den с округлением вниз, в u128 (без переполнения на u64 * u64).
fn mul_div(x: u64, num: u128, den: u128) -> Result<u64> {
    let v = (x as u128)
        .checked_mul(num)
        .and_then(|v| v.checked_div(den))
        .ok_or(VaultError::MathOverflow)?;
    u64::try_from(v).map_err(|_| VaultError::MathOverflow.into())
}

/// Сколько долей выдать за `amount` токенов при `assets` токенов и `supply` долей в vault.
/// Округление вниз — в пользу vault.
pub fn shares_for_deposit(amount: u64, assets: u64, supply: u64) -> Result<u64> {
    mul_div(amount, supply as u128 + VIRTUAL_SHARES, assets as u128 + VIRTUAL_ASSETS)
}

/// Сколько токенов отдать за `shares` долей. Округление вниз — в пользу vault.
pub fn assets_for_withdraw(shares: u64, assets: u64, supply: u64) -> Result<u64> {
    mul_div(shares, assets as u128 + VIRTUAL_ASSETS, supply as u128 + VIRTUAL_SHARES)
}

#[cfg(test)]
mod tests {
    use super::*;

    const UNIT: u64 = 1_000_000; // TOKEN_A, 6 знаков
    const SHARE: u64 = 1_000_000_000; // доля, 9 знаков

    #[test]
    fn first_deposit_is_one_to_one_on_screen() {
        // 1000 TOKEN_A → 1000 долей (у долей на 3 знака больше)
        assert_eq!(shares_for_deposit(1000 * UNIT, 0, 0).unwrap(), 1000 * SHARE);
    }

    #[test]
    fn profit_raises_share_price() {
        // 1000 долей, в vault стало 1100 токенов: за 500 долей выходит ~550 токенов
        let out = assets_for_withdraw(500 * SHARE, 1100 * UNIT, 1000 * SHARE).unwrap();
        assert!(out > 549 * UNIT && out <= 550 * UNIT, "{out}");
    }

    #[test]
    fn last_withdraw_never_exceeds_vault_balance_after_loss() {
        // регрессия: после убытка (цена доли < 1) вывод всех долей не должен требовать больше, чем есть
        for (assets, supply) in [(998_605_686u64, 1000 * SHARE), (1, 1000 * SHARE), (500 * UNIT, 1000 * SHARE + 7)] {
            assert!(assets_for_withdraw(supply, assets, supply).unwrap() <= assets, "{assets} / {supply}");
        }
    }

    #[test]
    fn deposit_then_withdraw_never_returns_more() {
        for (amount, assets, supply) in [(7u64, 13u64, 11_000u64), (1_000_000, 3, 0), (5, 1_000_000_000, 999_999_000_000)] {
            let s = shares_for_deposit(amount, assets, supply).unwrap();
            let back = assets_for_withdraw(s, assets + amount, supply + s).unwrap();
            assert!(back <= amount, "{amount} → {s} → {back}");
        }
    }

    #[test]
    fn donation_attack_does_not_zero_next_deposit() {
        // атакующий внёс 1 единицу и «подарил» vault 1000 токенов
        let supply = shares_for_deposit(1, 0, 0).unwrap();
        let assets = 1 + 1000 * UNIT;
        // жертва вносит 10 токенов и всё равно получает доли
        assert!(shares_for_deposit(10 * UNIT, assets, supply).unwrap() > 0);
    }
}
