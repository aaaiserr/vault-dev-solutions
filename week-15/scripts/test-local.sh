#!/usr/bin/env bash
# Все тесты на ЛОКАЛЬНОМ валидаторе, без затрат SOL devnet:
#   1) unit-тесты формул долей (Rust);
#   2) интеграционные тесты tests/01…05 — программа Raydium CLMM и её конфиг
#      комиссий копируются с devnet (только чтение), наш контракт — из target/deploy;
#   3) полный сценарий демо (demo:prepare + demo:rehearse) два раза подряд.
set -euo pipefail
cd "$(dirname "$0")/.."

CLMM=DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH          # Raydium CLMM на devnet
AMM_CONFIG=CD4aJtX11cqTCAc83nxSPkkh5JW2yjD6uwHeovjqQ1qu    # конфиг пула: шаг тика 60, комиссия 0.25%
RPC=http://127.0.0.1:8899

cargo test -q -p liquidity_vault --lib
anchor build
# адрес программы берём из кода — keypair для локальных тестов не нужен
PROGRAM_ID=$(grep -oP 'declare_id!\("\K[^"]+' programs/liquidity_vault/src/lib.rs)
mkdir -p .anchor
solana-test-validator --reset --quiet --ledger .anchor/ledger \
  --url "${DEVNET_RPC:-https://api.devnet.solana.com}" \
  --clone-upgradeable-program "$CLMM" --clone "$AMM_CONFIG" \
  --bpf-program "$PROGRAM_ID" target/deploy/liquidity_vault.so &
VALIDATOR=$!
trap 'kill $VALIDATOR 2>/dev/null' EXIT
until solana cluster-version --url "$RPC" >/dev/null 2>&1; do
  kill -0 $VALIDATOR 2>/dev/null || { echo "Валидатор не запустился"; exit 1; }
  sleep 1
done

ANCHOR_PROVIDER_URL=$RPC ANCHOR_WALLET=${ANCHOR_WALLET:-$HOME/.config/solana/id.json} \
  npx ts-mocha -p ./tsconfig.json -t 600000 "tests/*.test.ts"

TMP=$(mktemp -d)
export DEVNET_RPC=$RPC DEMO_KEY=$TMP/demo.json DEMO_CONFIG=$TMP/config.json
for run in 1 2; do
  yarn -s demo:prepare
  yarn -s demo:rehearse
done
