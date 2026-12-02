# vault-dev — решения недель 8–15

Решения практических заданий по курсу на Solana / Anchor
(исходный репозиторий курса: [0xnurda/vault-dev](https://github.com/0xnurda/vault-dev), ветка `students-vault-card`).

Каждая папка — полный проект Anchor на состоянии своей недели:
код курса этой недели **плюс** моё решение практических заданий из раздела
«Задания для практики» README курса. Решения копятся: в `week-10` есть всё, что сделано в 8 и 9.

| Папка | Тема недели | Что сделано мной |
|---|---|---|
| [week-08](week-08) | vault и карточка пользователя | `close_user_card`: закрыть карточку и вернуть ренту |
| [week-09](week-09) | депозит и share-токены | комиссия 1% на `fee_wallet`, минимальный депозит, тест долей трёх пользователей |
| [week-10](week-10) | вывод (CPI) | `withdraw_all`, флаг `paused` (админ останавливает депозиты) |
| [week-11](week-11) | свои токены и CLMM-пул Raydium | скрипт курса запущен, мой пул: [`9Gjo2FVa…xsMS`](https://explorer.solana.com/address/9Gjo2FVajfHyr9gcxNnHRpjmf27fPiyvcAouRBp8xsMS?cluster=devnet) |
| [week-12](week-12) | swap через Raydium | лимит swap A → B: не больше 50% TOKEN_A; тесты Raydium без SOL на локальном валидаторе |
| [week-13](week-13) | позиция в CLMM-пуле | `increase_liquidity`, счётчик комиссий `total_fees_a` / `total_fees_b` |
| [week-14](week-14) | web-интерфейс | история операций, панель админа (`sync_vault`, пауза), обновление через `onAccountChange`; сайт учитывает комиссию и минимум |
| [week-15](week-15) | **Solana Demo Day (РК2)** | собственный Liquidity Vault на Anchor: deposit → swap → позиция в Raydium CLMM на devnet, своя структура, тесты по файлам, сайт, демо одной командой |

## Как запустить любую неделю

Нужны Rust, Solana CLI 2.1, Anchor 0.31.1, Node 18+ и yarn (на Windows — в WSL).

```bash
cd week-08
yarn install
anchor keys sync       # свой program ID (если нет target/deploy/simple_vault-keypair.json)
yarn test:local        # тесты на локальном валидаторе, SOL devnet не нужен
```

С недели 12 `yarn test:local` запускает `scripts/test-local.sh`: валидатор с копией программы
Raydium CLMM с devnet, поэтому тесты Raydium тоже идут без затрат SOL.

Program ID в коде — мой (`GTcbnoMrXZn6rFFQ67ukAZf7YHVmx74KpqWPPzbJPjKZ`); keypair программы в git не хранится.
