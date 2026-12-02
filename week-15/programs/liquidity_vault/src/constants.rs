pub const VAULT_SEED: &[u8] = b"vault";
pub const AUTHORITY_SEED: &[u8] = b"authority";
pub const TOKEN_A_SEED: &[u8] = b"token_a";
pub const TOKEN_B_SEED: &[u8] = b"token_b";
pub const SHARES_SEED: &[u8] = b"shares";

/// У долей на 3 знака больше, чем у TOKEN_A: 1 токен = 1 доля «на экране», но 1000 единиц внутри.
pub const SHARE_DECIMALS_OFFSET: u8 = 3;
/// «Виртуальные» доли и активы в формуле цены доли (как в OpenZeppelin ERC-4626):
/// подарок vault, сделанный ради того, чтобы следующий вкладчик получил 0 долей,
/// делится и на виртуальные доли — атака становится убыточной.
/// Активов виртуально меньше, чем долей: поэтому вывод никогда не превышает баланс vault.
pub const VIRTUAL_SHARES: u128 = 1_000; // 10^SHARE_DECIMALS_OFFSET
pub const VIRTUAL_ASSETS: u128 = 1;
