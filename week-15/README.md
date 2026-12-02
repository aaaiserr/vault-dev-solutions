# Неделя 15 — Solana Demo Day: Liquidity Vault

## Что это

**Liquidity Vault** — хранилище на Solana, которое собирает токены пользователей и работает с ними на DEX:

1. **Deposit** — пользователь вносит TOKEN_A и получает share-токены (свою долю vault);
2. **Swap** — vault обменивает часть TOKEN_A на TOKEN_B через пул Raydium CLMM;
3. **Open Position** — vault кладёт A и B в ценовой диапазон пула (концентрированная ликвидность) и зарабатывает комиссии с чужих обменов;
4. **Collect / Close / вернуть в A** — комиссии и ликвидность возвращаются в vault, прибыль делится на все shares;
5. **Withdraw** — пользователь сжигает shares и забирает свою долю.

Всё работает на **devnet**: контракт, пул и сайт.

| | Адрес (devnet) |
|---|---|
| **Program ID** | [`GTcbnoMrXZn6rFFQ67ukAZf7YHVmx74KpqWPPzbJPjKZ`](https://explorer.solana.com/address/GTcbnoMrXZn6rFFQ67ukAZf7YHVmx74KpqWPPzbJPjKZ?cluster=devnet) |
| Пул Raydium CLMM TOKEN_A / TOKEN_B | [`9Gjo2FVajfHyr9gcxNnHRpjmf27fPiyvcAouRBp8xsMS`](https://explorer.solana.com/address/9Gjo2FVajfHyr9gcxNnHRpjmf27fPiyvcAouRBp8xsMS?cluster=devnet) |
| Vault (демо) | [`FjBThCyVYAvH2U6gvWnxg6DPVjBSjCFaY5f9vCwWNQgv`](https://explorer.solana.com/address/FjBThCyVYAvH2U6gvWnxg6DPVjBSjCFaY5f9vCwWNQgv?cluster=devnet) |
| TOKEN_A / TOKEN_B | `HqtCZ1Zp8jby6yUBepnmjx55zeWtpobpbNjUfzaHd3iz` / `6cNHqYQffyJbQisjbU9jeBEDDnF2M2dig8u6p8c4kVDU` |
| Демо-кошелёк (админ vault) | `E6gchCcbY9NszwyvjLqJeB4jzgb7uE8bZubeqynx9aXp` |

## Почему Raydium CLMM, а не Orca Whirlpools

- На devnet у Raydium есть рабочая программа CLMM (`DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH`), официальный крейт для CPI
  (`raydium-clmm-cpi` с feature `devnet`) и API конфигов комиссий — пул создаётся одним скриптом.
- Курс строился на Raydium: CPI в swap и позиции написаны и проверены в неделях 12–13, мой пул живёт с недели 11.
  Переход на Orca означал бы переписать CPI под другую программу накануне защиты — без выгоды для демо.

## Архитектура

```
 Phantom / демо-кошелёк ─► сайт (Vite + React, app/) ──► devnet RPC
                                   │                        │
                       app/src/lib/clmm.ts           программа simple_vault (Anchor 0.31)
                       (swap, позиция, чтение пула)     │ CPI: SPL Token (deposit/withdraw)
                                   ▲                    │ CPI: Raydium CLMM (swap_v2, open_position,
 scripts/demo-*.ts ────────────────┘                    ▼      decrease_liquidity_v2, close_position)
 (подготовка, трейдер, репетиция)                 пул Raydium CLMM TOKEN_A / TOKEN_B
```

- **Контракт** `programs/simple_vault` — всё из недель 8–13: карточка пользователя, deposit с комиссией 1% и минимумом,
  withdraw / withdraw_all, пауза, swap с лимитом 50% и защитой от проскальзывания, позиция, счётчик комиссий, `sync_vault`.
  Пока деньги «в рынке» (`in_market`), deposit и withdraw закрыты: стоимость vault в TOKEN_A в этот момент неизвестна.
  Raydium-инструкции вызывает только админ vault.
- На этой неделе **контракт не менялся**: в devnet задеплоен ровно этот код (sha256 байткода в сети совпадает с локальной сборкой).
- **`app/src/lib/clmm.ts`** (новое) — swap, открытие/закрытие позиции, сбор комиссий и чтение пула без тяжёлого Raydium SDK:
  аккаунты Raydium читаются напрямую, адреса tick arrays считаются по seeds. Перед отправкой транзакция
  **симулируется**: так считается `min_amount_out` (−1%), а ошибка видна до подписи в кошельке.
  Этот же модуль используют скрипты — репетиция проверяет ровно тот код, что работает на сайте.
- **Сайт** (`app/`) — блок «Ликвидность»: свободные A/B vault, цена пула, оценка vault, позиция (диапазон цены,
  маркер текущей цены, сколько A и B в позиции, NFT), кнопки **Swap, Open Position, Collect Fees, Close Position,
  Вернуть в TOKEN_A**; плюс Deposit / Withdraw, история и панель админа из недели 14.

## Подготовка к защите — одной командой

Нужны Rust, Solana CLI 2.1, Anchor 0.31.1, Node 18+, yarn (на Windows — в WSL) и основной кошелёк
`~/.config/solana/id.json` с ~0.5 SOL на devnet (он mint authority тестовых токенов).

```bash
yarn install && (cd app && yarn install)
yarn demo            # = demo:prepare + сайт на http://localhost:5173
```

`yarn demo:prepare` можно запускать сколько угодно раз. Он создаёт только то, чего нет, и сбрасывает vault в исходное состояние:

1. создаёт демо-кошелёк (ключ — **вне репозитория**, `~/.config/solana/liquidity-vault-demo.json`) и пополняет его SOL;
2. проверяет пул (если пула нет — создаёт токены и пул) и ликвидность в нём;
3. создаёт vault, пару TOKEN_B и карточку;
4. закрывает позицию, меняет TOKEN_B обратно, выводит shares, снимает паузу;
5. доводит баланс демо-кошелька до 1000 TOKEN_A и проверяет, что всё чисто.

Остальные команды:

```bash
yarn demo:trade      # «трейдер»: 500 TOKEN_A туда и обратно в пуле — позиция vault получает комиссии
yarn demo:rehearse   # весь сценарий без браузера, с проверками и временем шагов (потом снова demo:prepare)
yarn test:local      # 52 теста контракта + 2 репетиции подряд на локальном валидаторе (без SOL)
cd app && yarn test  # 36 тестов сайта
```

На сайте нажмите **«Демо-кошелёк»** (кнопка есть только в `yarn dev`; ключ отдаёт локальный dev-сервер и только самой странице).
Обычный пользователь подключает Phantom (Testnet Mode → Devnet) и может делать Deposit / Withdraw после `yarn faucet <адрес>`;
Swap и позицией управляет только админ vault.

## Сценарий демо (5–7 минут)

| Время | Что говорю | Что делаю на сайте |
|---|---|---|
| 0:00–1:30 | Проблема: держать токены просто так — не зарабатывать; самому вести позицию в CLMM сложно. Решение: vault, в который вносишь токены, а стратегию (swap + позиция) ведёт vault. Стек: Anchor, Raydium CLMM, devnet. | Слайд / этот README: схема архитектуры |
| 1:30–2:00 | Пользователь вносит токены и получает долю — shares. 1% — комиссия протокола. | **Deposit 1000** → «комиссия 10», shares 990 |
| 2:00–2:40 | Vault обменивает часть через Raydium. Лимит 50% за раз, защита от проскальзывания 1%. Пока деньги в рынке — вывод закрыт. | **Swap 300** → появляется TOKEN_B, режим «Деньги в рынке» |
| 2:40–3:30 | Концентрированная ликвидность: деньги работают в диапазоне 0.80–1.25. NFT позиции принадлежит vault, не админу. | **Open Position 200** → шкала диапазона, «цена в диапазоне», A и B в позиции |
| 3:30–4:10 | Другие трейдеры меняют в пуле — позиция получает комиссии. | в терминале `yarn demo:trade`, затем **Collect Fees** → счётчик комиссий вырос |
| 4:10–5:10 | Выход из рынка: закрываем позицию, меняем B обратно, `sync_vault` пересчитывает стоимость по реальному балансу. | **Close Position** → **Вернуть в TOKEN_A** → режим «Обычный», цена share изменилась |
| 5:10–6:00 | Пользователь забирает свою долю. Итог: результат — комиссии минус проскальзывание, делится на всех. | **Withdraw** → история операций со ссылками на Explorer |
| 6:00–7:00 | Ограничения и что дальше. Вопросы. | — |

Каждое действие — одна транзакция, подтверждение на devnet ~1–2 с. Вся активная часть демо — около 2–3 минут.

## Проверка

- **Локально** (`yarn test:local`): 52 теста контракта (недели 8–13, Raydium-программа скопирована с devnet в локальный валидатор)
  и затем `demo:prepare` + `demo:rehearse` два раза подряд — с пустого места и после сброса.
- **devnet**: `demo:rehearse` прошёл полностью; затем весь сценарий пройден **через сайт** демо-кошельком:
  Deposit 1000 (комиссия 10) → Swap 300 (690 A + 297.79 B) → Open Position 200 (200 A + 182.27 B в диапазоне 0.801–1.249)
  → `demo:trade` → Collect Fees (+0.0301 A, +0.0295 B) → Close Position → Вернуть в TOKEN_A (vault 988.58 A, обычный режим);
  после этого `demo:prepare` вернул всё в исходное состояние.
- `cd app && yarn test` — 36 тестов (новые: tick arrays и расчёт A/B в позиции); `yarn build` без ошибок,
  кода демо-кошелька в сборке нет.

## Ограничения

- Только devnet. Пул задан конфигом, админу vault доверяют полностью (он выбирает swap и диапазон).
- Одна позиция за раз, диапазон фиксирован (0.80–1.25). Награды пула (rewards) не собираются.
- Стоимость vault, пока деньги в рынке, на сайте оценочная (по текущей цене пула); в контракте `total_tokens`
  обновляется только на `sync_vault`.
- Публичный devnet RPC иногда отвечает `429` — тогда свой RPC в `app/.env.local` (`VITE_RPC_URL=...`) и `DEVNET_RPC=...` для скриптов.

Описание учебного проекта курса — в `COURSE-README.md`.
