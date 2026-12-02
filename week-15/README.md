# Неделя 15 — Solana Demo Day: Liquidity Vault

Собственный проект на Anchor: **хранилище ликвидности**, которое принимает токены пользователей и ведёт с ними
стратегию в пуле **Raydium CLMM** на devnet.

1. **Deposit** — пользователь вносит TOKEN_A и получает доли vault (SPL-токен);
2. **Swap** — админ меняет часть TOKEN_A на TOKEN_B через пул Raydium;
3. **Open Position** — vault кладёт A и B в ценовой диапазон пула и зарабатывает комиссии с чужих обменов;
4. **Collect Fees / Close Position / Settle** — комиссии и ликвидность возвращаются в vault, всё снова в TOKEN_A;
5. **Withdraw** — пользователь сжигает доли и забирает свою часть вместе с результатом стратегии.

| | Адрес (devnet) |
|---|---|
| **Program ID** | [`9JawZDpHMEjorS3enY8ApZLTL9aQp3x1zLxCxyT4f7y`](https://explorer.solana.com/address/9JawZDpHMEjorS3enY8ApZLTL9aQp3x1zLxCxyT4f7y?cluster=devnet) |
| Vault (демо) | [`2Dp1Bg1vkMUyoPs6XqccTvxkbrXBDpiYaDKeTSuqVx8m`](https://explorer.solana.com/address/2Dp1Bg1vkMUyoPs6XqccTvxkbrXBDpiYaDKeTSuqVx8m?cluster=devnet) |
| Пул Raydium CLMM TOKEN_A / TOKEN_B (мой пул с недели 11) | [`9Gjo2FVajfHyr9gcxNnHRpjmf27fPiyvcAouRBp8xsMS`](https://explorer.solana.com/address/9Gjo2FVajfHyr9gcxNnHRpjmf27fPiyvcAouRBp8xsMS?cluster=devnet) |
| TOKEN_A / TOKEN_B | `HqtCZ1Zp8jby6yUBepnmjx55zeWtpobpbNjUfzaHd3iz` / `6cNHqYQffyJbQisjbU9jeBEDDnF2M2dig8u6p8c4kVDU` |
| Демо-кошелёк (админ vault) | `E6gchCcbY9NszwyvjLqJeB4jzgb7uE8bZubeqynx9aXp` |

## Почему Raydium CLMM, а не Orca Whirlpools

На devnet у Raydium есть рабочая программа CLMM (`DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH`),
официальный крейт для CPI (`raydium-clmm-cpi` с feature `devnet`) и API конфигов комиссий — пул и ликвидность
создаются одним скриптом. Мой пул TOKEN_A / TOKEN_B живёт на devnet с недели 11.

## Архитектура

```
programs/liquidity_vault/src/
├── lib.rs                  точки входа: каждая инструкция вызывает свой модуль
├── state.rs                аккаунт Vault
├── errors.rs               ошибки
├── constants.rs            seeds и параметры формулы долей
├── math.rs                 формулы долей + unit-тесты
└── instructions/
    ├── initialize.rs       создать vault для пула
    ├── deposit.rs          TOKEN_A → доли
    ├── withdraw.rs         доли → TOKEN_A
    ├── swap.rs             CPI Raydium swap_v2
    ├── open_position.rs    CPI Raydium open_position_with_token22_nft
    ├── position.rs         collect_fees и close_position (CPI decrease_liquidity_v2, close_position)
    └── settle.rs           вернуть vault в обычный режим
app/        сайт (Vite + React): app/src/lib/vault.ts — клиент программы, его же используют тесты и скрипты
tests/      интеграционные тесты, по файлу на группу инструкций
scripts/    подготовка демо, «трейдер», репетиция, запуск всех тестов
```

Аккаунты (все — PDA программы):

| Аккаунт | Seeds | Что это |
|---|---|---|
| `vault` | `["vault", pool]` | состояние: админ, **пул**, токены пары, NFT позиции, режим `in_market`, счётчики комиссий |
| `authority` | `["authority", vault]` | PDA **без данных**: владелец токенов, share-mint и NFT позиции; платит ренту аккаунтам Raydium |
| `token_a`, `token_b` | `["token_a" / "token_b", vault]` | токены vault |
| `share_mint` | `["shares", vault]` | доли vault (на 3 знака больше, чем у TOKEN_A) |

Решения, которые я принял сам:

- **Пул закреплён за vault** (он в seeds и в состоянии): swap и позиция с другим пулом — ошибка `WrongPool`.
- **Отдельный `authority` без данных.** Raydium списывает токены с того, кто платит за аккаунты позиции.
  Если владелец токенов — сам PDA без данных, он и платит, и подписывает (через seeds): не нужно временно
  выдавать админу разрешение (`approve`) на токены vault. Рента закрытой позиции возвращается тому же `authority`.
- **Цена доли считается по реальному балансу vault** (без отдельного счётчика `total_tokens`):
  `доли = сумма × (доли + 10³) / (активы + 1)`, вывод — обратная формула. Виртуальные «10³ долей и 1 токен»
  (как в OpenZeppelin ERC-4626) защищают от атаки инфляцией первой доли, а вывод всех долей никогда не превышает баланс.
- **Режим `in_market`.** Пока есть TOKEN_B или позиция, deposit и withdraw закрыты (`InMarket`) — стоимость vault
  в TOKEN_A в этот момент неизвестна. `settle` снимает режим, только когда позиции нет и TOKEN_B = 0;
  клиент шлёт его одной транзакцией со `swap(u64::MAX, B → A)`.
- **Защита пользователя от проскальзывания:** `deposit(amount, min_shares)`, `withdraw(shares, min_out)`,
  `swap(amount, min_out)`, `close_position(min_a, min_b)`. Сайт считает минимумы как −1% от расчёта:
  обмен он сначала **симулирует** — так видно, сколько придёт, и ошибку до подписи.

## Тесты

```bash
yarn install
yarn test:local      # всё ниже на локальном валидаторе, SOL не нужен
cd app && yarn test  # 11 тестов сайта: суммы, формулы, tick arrays, тексты ошибок
```

`yarn test:local` (`scripts/test-local.sh`) поднимает локальный валидатор, копирует в него с devnet программу
Raydium CLMM и конфиг комиссий (только чтение) и запускает:

| Где | Что проверяет |
|---|---|
| `programs/liquidity_vault/src/math.rs` | 5 unit-тестов: первый депозит 1:1, рост цены доли, **вывод после убытка не больше баланса**, депозит+вывод не дают лишнего, атака подарком |
| [`tests/01-initialize.test.ts`](tests/01-initialize.test.ts) | vault создан, пул закреплён; чужая пара токенов — `WrongMint`; второй vault для пула — ошибка |
| [`tests/02-deposit-withdraw.test.ts`](tests/02-deposit-withdraw.test.ts) | 1000 → 1000 долей; второй пользователь; `ZeroAmount`; `Slippage`; частичный и полный вывод; больше своих долей — ошибка |
| [`tests/03-swap.test.ts`](tests/03-swap.test.ts) | не админ — `Unauthorized`; чужой пул и перепутанные хранилища — `WrongPool`; swap 300 = симуляции; `InMarket`; `TokenBRemaining` |
| [`tests/04-position.test.ts`](tests/04-position.test.ts) | open в диапазоне 0.80–1.25 (расчёт A/B совпадает с реально ушедшим); NFT у `authority`; `PositionAlreadyOpen`; `PositionStillOpen`; комиссии в `fees_a/b`; close: ликвидность и рента вернулись |
| [`tests/05-settle.test.ts`](tests/05-settle.test.ts) | settle одной транзакцией; новая цена доли при депозите; после убытка все выводят свои доли; `ZeroAmount` |
| `scripts/demo-*.ts` | полный сценарий демо (`demo:prepare` + `demo:rehearse`) два раза подряд |

Последний прогон: 5 unit + **28 интеграционных** тестов и 2 репетиции — всё зелёное.
На devnet: `demo:rehearse` прошёл, затем весь сценарий пройден через сайт (см. ниже).

## Демо: подготовка одной командой

Нужны Rust, Solana CLI 2.1, Anchor 0.31.1, Node 18+, yarn (на Windows — в WSL) и основной кошелёк
`~/.config/solana/id.json` с ~0.5 SOL на devnet (он печатает тестовые токены).

```bash
yarn install && (cd app && yarn install)
yarn demo            # = yarn demo:prepare + сайт на http://localhost:5173
```

`yarn demo:prepare` можно запускать сколько угодно раз: создаёт только то, чего нет (демо-кошелёк — ключ лежит
**вне репозитория**, пул, ликвидность, vault), закрывает позицию, меняет TOKEN_B обратно, выводит доли
и доводит баланс демо-кошелька до 1000 TOKEN_A. Ещё:

```bash
yarn demo:trade      # «трейдер»: 500 TOKEN_A туда и обратно в пуле — позиция vault получает комиссии
yarn demo:rehearse   # весь сценарий без браузера, с проверками (потом снова yarn demo:prepare)
```

На сайте — кнопка **«Демо-кошелёк»** (только в `yarn dev`; ключ отдаёт локальный dev-сервер и только этой странице).
Обычный пользователь подключает **Phantom** (Testnet Mode → Devnet) и делает Deposit / Withdraw; Swap и позиция — только админ.

Публичный RPC devnet иногда отвечает `429 Too Many Requests` (запросы проходят с повтором, но медленнее).
Перед защитой лучше взять бесплатный RPC (Helius, QuickNode и т.п.):
`app/.env.local` → `VITE_RPC_URL=...` и `export DEVNET_RPC=...` для скриптов.

## Сценарий выступления (5–7 минут)

| Время | Говорю | Делаю на сайте |
|---|---|---|
| 0:00–1:20 | Проблема: токены просто лежат; вести позицию в CLMM самому сложно. Решение: вносишь в vault, стратегию ведёт vault. Стек: Anchor, Raydium CLMM, devnet. Архитектура: vault + authority PDA, пул закреплён. | этот README: таблица аккаунтов |
| 1:20–1:50 | Вношу токены — получаю доли. Цена доли по реальному балансу. | **Deposit 1000** → 1000 долей |
| 1:50–2:30 | Vault меняет часть через Raydium, защита 1%. Пока деньги в рынке, вход и выход закрыты. | **Swap 300** → TOKEN_B, режим «в рынке» |
| 2:30–3:20 | Концентрированная ликвидность в диапазоне 0.80–1.25; NFT позиции у PDA vault. | **Open Position 200** → шкала диапазона, A и B в позиции |
| 3:20–4:00 | Другие трейдеры меняют в пуле — позиция получает комиссии. | терминал: `yarn demo:trade` → **Collect Fees** |
| 4:00–5:00 | Выход из рынка: закрыть позицию, B → A, settle. Результат делится на всех держателей долей. | **Close Position** → **Settle** → цена доли изменилась |
| 5:00–5:40 | Забираю свою часть. | **Withdraw (Макс)** |
| 5:40–7:00 | Что проверено тестами, ограничения, вопросы. | — |

Проверка на devnet через сайт (2 декабря): Deposit 1000 → 1000 долей; Swap 300 → 700 A + 297.74 B; Open Position 200
(200.03 A + 182.01 B, цена в диапазоне 0.801–1.249); `demo:trade`; Collect Fees (счётчик 0.03 → 0.06 A);
Close Position; Settle → 998.57 A, цена доли 0.9986; Withdraw → 998.57 TOKEN_A на кошельке.

## Ограничения

- Только devnet; одна позиция за раз, диапазон фиксирован на сайте (0.80–1.25); награды пула (rewards) не собираются.
- Админу доверяют выбор момента и размера swap/позиции — пул при этом закреплён.
- «Оценка vault» на сайте, пока деньги в рынке, — по текущей цене пула (сразу после своего swap цена сдвинута им же).
