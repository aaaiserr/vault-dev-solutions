# Неделя 14 — web-интерфейс (MVP)

## Задание

Тема недели (код курса): сайт в папке `app/` (Vite + React) — подключить кошелёк, увидеть vault,
создать карточку, внести и вывести токены без терминала.

Практические задания из README курса:
- **№10** — показать на сайте историю своих депозитов и выводов (`connection.getSignaturesForAddress` для карточки);
- **№11** — панель админа: кнопка `sync_vault`, видна только кошельку админа;
- **№12** — обновлять данные сразу при изменении vault через `connection.onAccountChange`, а не раз в 20 секунд.

## Что сделано

**История операций (№10)** — `loadHistory` в `app/src/lib/vault.ts`.
Каждая транзакция deposit / withdraw / create / close упоминает карточку пользователя, поэтому берём
`getSignaturesForAddress(карточка)`, загружаем транзакции и разбираем их логи (`msg!` контракта:
`"Deposit: … tokens (fee …) -> … shares"`, `"Withdraw: … shares -> … tokens"`). На сайте — таблица:
когда, операция, сумма, ссылка на Explorer.

**Панель админа (№11)** — показывается, только если подключённый кошелёк = `vault_state.admin`.
- `sync_vault` — кнопка активна, только когда это имеет смысл (пара задана, vault в рынке, позиции нет),
  иначе подсказка, что сделать сначала;
- плюс кнопка паузы депозитов (`set_paused`, моя неделя 10).
Контракт всё равно сам проверяет подпись админа (`Unauthorized`) — скрыть кнопку недостаточно для безопасности.

**Мгновенное обновление (№12)** — `watchAccounts`: `connection.onAccountChange` на vault,
его токен-аккаунт, карточку и токен-аккаунты пользователя. `setInterval(…, 20 000)` удалён.
Одна транзакция меняет несколько аккаунтов, поэтому события собираются в одно обновление (300 мс).

**Сайт под мой контракт (недели 8–13):**
- подсказка «получите ≈ … shares» считает комиссию 1% (`depositFee` в `math.ts`), в депозит передаётся
  `fee_token_account` из `VaultState`;
- форма не даёт внести меньше минимума («Минимум 1 TOKEN_A»), на паузе внесение выключено, вывод работает;
- показан счётчик комиссий Raydium (`total_fees_a` / `total_fees_b`);
- понятные тексты для моих ошибок (`DepositTooSmall`, `VaultPaused`, …);
- `scripts/setup-demo-vault.ts` создаёт аккаунт админа для комиссии и передаёт его в `initialize_vault`.

## Мой контракт и демо-vault на devnet

| | Адрес |
|---|---|
| Программа | [`GTcbnoMrXZn6rFFQ67ukAZf7YHVmx74KpqWPPzbJPjKZ`](https://explorer.solana.com/address/GTcbnoMrXZn6rFFQ67ukAZf7YHVmx74KpqWPPzbJPjKZ?cluster=devnet) |
| Vault | [`8QZL5kSakgZo2n35DXAQjrfe8UNVnwgAQT1CoYpwkwe4`](https://explorer.solana.com/address/8QZL5kSakgZo2n35DXAQjrfe8UNVnwgAQT1CoYpwkwe4?cluster=devnet) |
| TOKEN_A | `1uhFrgPoLrZ3NQD5vE492NoyGmkrZX3CLzEqyGsj1pr` |
| Админ | `DhPro3eAo22hxu6dhzz3wnhAeC6tHxgV3U92QxJuUFmG` |

## Проверка

- Контракт: `yarn test:local` — 52 теста (как в неделе 13, контракт не менялся).
- Сайт: `cd app && yarn test` — 33 теста (формулы с комиссией, разбор логов истории, ошибки, PDA);
  `yarn build` — сборка без ошибок типов.
- Вручную на devnet с тестовым кошельком: faucet → балансы обновились **без перезагрузки** (onAccountChange) →
  «Создать карточку» → внесено 12 TOKEN_A: «комиссия 0.12», в vault 11.88, shares 11.88 → в истории появились
  «Карточка создана» и «Внесение 12 TOKEN_A → 11.88 shares» → ввод `0.5` показывает «Минимум 1 TOKEN_A».
  Панели админа у обычного кошелька нет.

## Как запустить

```bash
cd app
yarn install
yarn dev        # http://localhost:5173
```

Админ (из корня): `yarn setup-demo` — свой демо-vault, `yarn faucet <адрес>` — тестовые SOL и TOKEN_A пользователю.
Если контракт поменялся: `anchor build && anchor deploy --provider.cluster devnet && yarn sync-idl`.

Описание проекта от курса — в `COURSE-README.md`.
