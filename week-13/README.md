# Неделя 13 — позиция в CLMM-пуле

## Задание

Тема недели (код курса): vault кладёт TOKEN_A и TOKEN_B в ценовой диапазон пула Raydium
(`open_position`), собирает комиссии (`collect_fees`) и закрывает позицию (`close_position`).
NFT позиции принадлежит vault PDA.

Практические задания из README курса:
- **№8** — `increase_liquidity`: докладывать токены в уже открытую позицию;
- **№9** — считать в `VaultState`, сколько всего комиссий vault собрал за всё время.

## Что сделано (`programs/simple_vault/src/raydium.rs`)

**`increase_liquidity(amount_0_max, amount_1_max, base_0)`** — CPI в Raydium `increase_liquidity_v2`.
- Аккаунты те же, что у `collect_fees` / `close_position` (`VaultPosition`), вызвать может только админ.
- Как и в `open_position`, ликвидность считает Raydium от base-суммы; суммы — в порядке токенов пула.
- Токены списывает владелец NFT позиции — **vault PDA подписывает сам** (через seeds),
  поэтому, в отличие от `open_position`, временный `approve` админу не нужен.

**Счётчик комиссий** — новые поля `VaultState.total_fees_a` и `total_fees_b`.
- Общая функция `collect_and_count`: запоминает балансы vault, вызывает `decrease_liquidity` с
  ликвидностью 0 (Raydium отдаёт только комиссии), перечитывает балансы (`reload()`) и прибавляет разницу.
- `collect_fees` использует её напрямую.
- `close_position` теперь **сначала** забирает комиссии через `collect_and_count`, а потом выводит
  ликвидность — иначе комиссии смешались бы с ликвидностью и не попали в счётчик.

## Тесты (`yarn test:local`, 52 шт.)

```
✔ increase_liquidity: не админ — ошибка
✔ increase_liquidity: vault докладывает токены в открытую позицию     (ликвидность выросла)
✔ collect_fees: после торговли в пуле vault забирает только комиссии  (total_fees = пришедшее на vault)
✔ close_position: ликвидность возвращается в vault, рента — админу    (total_fees вырос при закрытии)
  Комиссии: A +145056, B +145056 (в минимальных единицах)
  Комиссий всего: A 217584, B 217584
… и все тесты недель 8–12
52 passing
```

## Как запустить

```bash
yarn install
yarn test:local     # валидатор с копией Raydium CLMM с devnet, SOL не нужен
```

Описание проекта от курса — в `COURSE-README.md`.
