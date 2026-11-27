# Неделя 12 — swap через Raydium

## Задание

Тема недели (код курса): vault обменивает свои токены через CLMM-пул Raydium —
**CPI в другую программу** (`swap_v2`), платит и подписывает vault PDA. Пока часть денег в TOKEN_B,
vault «в рынке» (`in_market`): `deposit` / `withdraw` на паузе до `sync_vault`.
Код курса для недель 12–13 пришёл одним коммитом, поэтому здесь уже есть и позиции (`open_position` и т.д.).

Практическое задание **№7**: ограничить `swap` — не больше 50% TOKEN_A vault за один обмен.

## Что сделано (`programs/simple_vault/src/raydium.rs`)

```rust
pub const MAX_SWAP_BPS: u64 = 5_000; // 50%

if a_to_b {
    let max_in = balance_a * MAX_SWAP_BPS / BPS_DENOMINATOR;
    require!(amount_in <= max_in, VaultError::SwapTooLarge);
}
```

- Лимит считается от **реального** баланса TOKEN_A vault в момент обмена.
- Ограничен только обмен **A → B** (деньги уходят из основного токена).
  Обмен **B → A** не ограничен: им vault возвращается в TOKEN_A перед `sync_vault`.
- `amount_in = u64::MAX` («весь баланс») для A → B теперь тоже упадёт — это 100%.

Слияние с моими прошлыми неделями:
- `in_market` проверяется в общей функции вывода, поэтому на паузе и `withdraw`, и `withdraw_all`;
- моя ошибка `NotAdmin` (неделя 10) заменена на `Unauthorized` курса, чтобы не было двух одинаковых;
- в `tests/raydium.ts` добавлен fee-аккаунт и числа под комиссию 1% (пользователь вносит 1000 → в vault 990).

## Тесты без SOL: `scripts/test-local.sh`

Тесты Raydium в курсе работают только на devnet и тратят ~0.5 SOL за прогон. Я сделал запуск
на **локальном валидаторе**: программа Raydium CLMM и её конфиг комиссий копируются с devnet
(`--clone-upgradeable-program`, `--clone` — только чтение), наш контракт грузится из `target/deploy`.

```bash
yarn install
yarn test:local       # anchor build + валидатор с Raydium + tests/vault.ts и tests/raydium.ts
```

Новые тесты недели 12:

```
✔ swap: больше 50% TOKEN_A vault за раз — ошибка SwapTooLarge
✔ swap: vault меняет 300 A → B через пул        (300 из 990 — меньше половины)
… плюс все тесты Raydium курса (swap, позиция, комиссии, sync_vault) и тесты недель 8–10
50 passing
```

Прогон шёл через настоящую программу Raydium CLMM (копия с devnet): создаются пулы, vault делает
swap и открывает позицию, кошелёк торгует, vault собирает комиссии. В одном прогоне
`total_tokens` после всего стал `990 → 987.97`: комиссия обменов vault (0.25%) больше, чем позиция
заработала, — как и в README курса.

На devnet (как в курсе) тесты Raydium тоже можно запустить: нужен задеплоенный контракт (~4 SOL) и
`ANCHOR_PROVIDER_URL=https://api.devnet.solana.com npx ts-mocha -p ./tsconfig.json -t 600000 tests/raydium.ts`.

Описание проекта от курса — в `COURSE-README.md`.
