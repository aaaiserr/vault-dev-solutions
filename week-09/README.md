# Неделя 9 — депозит и share-токены

## Задание

Тема недели (код курса): `deposit(amount)` — пользователь вносит токены в vault и получает
share-токены («квитанции» на свою долю). Первый депозит 1:1, дальше
`shares = amount × total_shares / total_tokens`.

Практические задания из README курса:
- **№1** — комиссия 1% на депозит, отправлять её на `fee_wallet`;
- **№2** — минимальный депозит (1 токен);
- **№4** — тест: трое пользователей вносят разные суммы, проверить доли по shares.

Плюс продолжение недели 8: карточку теперь можно закрыть только если на ней **0 shares**.

## Что сделано (`programs/simple_vault/src/lib.rs`)

**Комиссия 1%.** В `initialize_vault` админ передаёт `fee_token_account` — токен-аккаунт того же токена
(это и есть `fee_wallet`). Адрес сохраняется в `VaultState.fee_token_account`. При депозите:

```
fee = amount × 100 / 10 000        (DEPOSIT_FEE_BPS = 100 = 1%)
net = amount − fee                 → в vault
shares считаются от net
```

В `deposit` аккаунт для комиссии проверяется `address = vault_state.fee_token_account`,
поэтому подставить свой аккаунт и не платить комиссию нельзя (`WrongFeeAccount`).
В `total_tokens` и `card.deposited` записывается `net`, то есть то, что реально лежит в vault.

**Минимальный депозит.** В `initialize_vault` считается `min_deposit = 10^decimals` (1 целый токен)
и сохраняется в `VaultState`. Депозит меньше — ошибка `DepositTooSmall`.

**Закрытие карточки.** `close_user_card` проверяет `user_card.shares == 0`, иначе `CardNotEmpty`.

Новые поля `VaultState`: `fee_token_account: Pubkey`, `min_deposit: u64` (размер аккаунта увеличен).

## Тесты (`tests/vault.ts`, 15 шт.)

```
✔ deposit: A вносит 100 токенов → 1 токен комиссии, 99 shares
✔ deposit: B вносит 50 токенов → 0.5 комиссии, 49.5 shares
✔ deposit: меньше 1 токена — ошибка DepositTooSmall
✔ deposit: ровно 1 токен — проходит
✔ deposit: подменённый fee-аккаунт — ошибка WrongFeeAccount
✔ close_user_card: с shares — ошибка CardNotEmpty
✔ три пользователя вносят 300 / 200 / 100 — доли 1/2, 1/3, 1/6
… и тесты недель 8–9 курса
15 passing
```

## Как запустить

```bash
yarn install
anchor build
yarn test:local     # локальный валидатор, SOL devnet не нужен
```

Описание проекта от курса — в `COURSE-README.md`.
