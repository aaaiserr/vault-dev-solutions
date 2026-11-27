# Неделя 11 — свои токены и свой CLMM-пул на Raydium (devnet)

## Задание

По инструкции курса: запустить скрипт `scripts/create-clmm-pool.ts`, который

1. создаёт два тестовых SPL-токена (`TOKEN_A`, `TOKEN_B`, 6 decimals) и минтит по 1 000 000 каждого на кошелёк;
2. берёт у Raydium (devnet) конфиг комиссий: шаг тика 60, комиссия 0.25%;
3. создаёт пул `TOKEN_A / TOKEN_B` в программе Raydium CLMM со стартовой ценой 1;
4. сохраняет адреса в `devnet-pool.json` (файл в `.gitignore`).

Сам контракт на этой неделе не меняется.

**Что сдавать:** ссылку на коммит со скриптом и адрес своего пула со ссылкой на Explorer.

## Результат

| | Адрес |
|---|---|
| **Пул (poolId)** | [`9Gjo2FVajfHyr9gcxNnHRpjmf27fPiyvcAouRBp8xsMS`](https://explorer.solana.com/address/9Gjo2FVajfHyr9gcxNnHRpjmf27fPiyvcAouRBp8xsMS?cluster=devnet) |
| TOKEN_A | [`HqtCZ1Zp8jby6yUBepnmjx55zeWtpobpbNjUfzaHd3iz`](https://explorer.solana.com/address/HqtCZ1Zp8jby6yUBepnmjx55zeWtpobpbNjUfzaHd3iz?cluster=devnet) |
| TOKEN_B | [`6cNHqYQffyJbQisjbU9jeBEDDnF2M2dig8u6p8c4kVDU`](https://explorer.solana.com/address/6cNHqYQffyJbQisjbU9jeBEDDnF2M2dig8u6p8c4kVDU?cluster=devnet) |
| Конфиг комиссий | `CD4aJtX11cqTCAc83nxSPkkh5JW2yjD6uwHeovjqQ1qu` (tickSpacing 60, 0.25%) |
| Транзакция создания | [`5DaBBRR8…NLfvaQ`](https://explorer.solana.com/tx/5DaBBRR8CmxRF4mEaBNoNsuMLCGYJgbLL5ZCEQk8us6Yj2YpXkLsKordyXcEwL4FBSMrCQwmanPqi8FFK8NLfvaQ?cluster=devnet) |
| Кошелёк | `DhPro3eAo22hxu6dhzz3wnhAeC6tHxgV3U92QxJuUFmG` |

Проверка из инструкции: владелец аккаунта пула —
`DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH` (программа Raydium CLMM на devnet):

```
$ solana account 9Gjo2FVajfHyr9gcxNnHRpjmf27fPiyvcAouRBp8xsMS --url devnet
Owner: DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH
```

## Как запустить

Нужно ~1 SOL на devnet и `solana config set --url devnet`.

```bash
yarn install
yarn create-pool
```

Тесты контракта (недели 8–10) по-прежнему проходят локально: `yarn test:local`.
Описание проекта от курса — в `COURSE-README.md`.
