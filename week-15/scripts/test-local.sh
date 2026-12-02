#!/usr/bin/env bash
# Все тесты (tests/vault.ts и tests/raydium.ts) на ЛОКАЛЬНОМ валидаторе, без затрат SOL devnet.
# Программа Raydium CLMM и её конфиг комиссий копируются с devnet (только чтение),
# наш контракт загружается из target/deploy. Кошелёк ~/.config/solana/id.json
# локальный валидатор пополняет сам.
set -euo pipefail
cd "$(dirname "$0")/.."

CLMM=DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH          # Raydium CLMM на devnet
AMM_CONFIG=CD4aJtX11cqTCAc83nxSPkkh5JW2yjD6uwHeovjqQ1qu    # конфиг: tickSpacing 60, комиссия 0.25%
RPC=http://127.0.0.1:8899

anchor build
# адрес берём из кода: keypair программы для локальных тестов не нужен
PROGRAM_ID=$(grep -oP 'declare_id!\("\K[^"]+' programs/simple_vault/src/lib.rs)
mkdir -p .anchor

solana-test-validator --reset --quiet --ledger .anchor/raydium-ledger \
  --url "${DEVNET_RPC:-https://api.devnet.solana.com}" \
  --clone-upgradeable-program "$CLMM" --clone "$AMM_CONFIG" \
  --bpf-program "$PROGRAM_ID" target/deploy/simple_vault.so &
VALIDATOR=$!
trap 'kill $VALIDATOR' EXIT
until solana cluster-version --url "$RPC" >/dev/null 2>&1; do
  kill -0 $VALIDATOR 2>/dev/null || { echo "Валидатор не запустился"; exit 1; }
  sleep 1
done

ANCHOR_PROVIDER_URL=$RPC ANCHOR_WALLET=${ANCHOR_WALLET:-$HOME/.config/solana/id.json} \
  npx ts-mocha -p ./tsconfig.json -t 600000 "tests/**/*.ts"

# Неделя 15: полный сценарий демо тем же кодом, что на сайте. Ключ и конфиг — временные.
TMP=$(mktemp -d)
export DEVNET_RPC=$RPC DEMO_KEY=$TMP/demo.json DEMO_CONFIG=$TMP/config.json
yarn -s demo:prepare
yarn -s demo:rehearse
# репетиция с пустого места и ещё раз после сброса: подготовку можно повторять
yarn -s demo:prepare
yarn -s demo:rehearse
