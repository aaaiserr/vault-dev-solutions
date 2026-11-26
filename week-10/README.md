# Неделя 10 — CPI и вывод

## Задание

Тема недели (код курса): `withdraw(shares)` — пользователь возвращает share-токены и забирает
свои токены: `tokens = shares × total_tokens / total_shares`. Главная идея — **CPI с подписью PDA**:
у vault нет приватного ключа, программа подписывает перевод из vault через seeds
(`CpiContext::new_with_signer`).

Практические задания из README курса:
- **№5** — инструкция `withdraw_all`: сжечь все shares пользователя за один вызов;
- **№3** — флаг `paused` в `VaultState`: админ может остановить депозиты.

## Что сделано (`programs/simple_vault/src/lib.rs`)

**`withdraw_all`.** Логика вывода вынесена в общую функцию `withdraw_shares(ctx, shares)`.
`withdraw` вызывает её с суммой от пользователя, а `withdraw_all` — с балансом
`user_share_account.amount`, прочитанным прямо на цепочке. Клиенту не нужно заранее читать баланс,
и «пыли» не остаётся. Если shares нет — `ZeroAmount`.

**`set_paused(paused)`.** Новое поле `VaultState.paused: bool`. Вызвать может только админ
(`has_one = admin` → иначе `NotAdmin`). На паузе `deposit` возвращает `VaultPaused`.
**Вывод на паузе работает специально:** пауза защищает от новых денег, но не должна запирать
деньги пользователей.

Как это сочетается с прошлыми неделями: после `withdraw_all` на карточке 0 shares, и её можно
закрыть `close_user_card` (неделя 8).

## Тесты (`tests/vault.ts`, 25 шт.)

```
✔ withdraw: A возвращает 49.5 shares → получает 49.5 токенов
✔ withdraw_all: B выводит всё одним вызовом → shares = 0
✔ withdraw_all: shares нет — ошибка ZeroAmount
✔ close_user_card: после withdraw_all карточку B можно закрыть
✔ withdraw: сумма 0 / больше своих shares / без карточки — ошибки
✔ set_paused: не админ — ошибка NotAdmin
✔ set_paused: на паузе депозит — ошибка VaultPaused, вывод работает
✔ set_paused(false): депозиты снова работают
… и тесты недель 8–9
25 passing
```

Числа в тестах курса (50 / 100 / 150) поменялись из-за комиссии 1% с недели 9.

## Как запустить

```bash
yarn install
anchor build
yarn test:local     # локальный валидатор, SOL devnet не нужен
```

Описание проекта от курса — в `COURSE-README.md`.
