// Те же формулы, что в контракте (lib.rs), для подсказки «сколько получите».
// Деление целочисленное, с округлением вниз — как u128 в Rust.

/** Комиссия на депозит: 100 bps = 1% (DEPOSIT_FEE_BPS в lib.rs). */
export const DEPOSIT_FEE_BPS = 100n;
const BPS_DENOMINATOR = 10_000n;

/** deposit: сколько токенов уйдёт в комиссию на fee_wallet. */
export function depositFee(amount: bigint): bigint {
  return (amount * DEPOSIT_FEE_BPS) / BPS_DENOMINATOR;
}

/** deposit: сколько shares напечатает контракт за `amount` токенов (shares считаются от суммы без комиссии). */
export function previewShares(amount: bigint, totalTokens: bigint, totalShares: bigint): bigint {
  const net = amount - depositFee(amount);
  if (totalShares === 0n || totalTokens === 0n) return net; // первый депозит 1:1
  return (net * totalShares) / totalTokens;
}

/** withdraw: сколько токенов отдаст контракт за `shares`. */
export function previewWithdraw(shares: bigint, totalTokens: bigint, totalShares: bigint): bigint {
  if (totalShares === 0n) return 0n;
  return (shares * totalTokens) / totalShares;
}
