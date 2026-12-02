// Суммы на экране ↔ минимальные единицы. Только bigint: у float 0.1 + 0.2 ≠ 0.3, для денег так нельзя.

/** "12,5" → 12500000n при 6 знаках. Бросает понятную ошибку на мусор и лишние знаки. */
export function parseAmount(text: string, decimals: number): bigint {
  const t = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("Введите число, например 100 или 12.5");
  const [whole, frac = ""] = t.split(".");
  if (frac.length > decimals) throw new Error(`Не больше ${decimals} знаков после точки`);
  return BigInt(whole + frac.padEnd(decimals, "0"));
}

/** 12500000n → "12.5"; `maxFrac` — сколько знаков показать (остальное отбрасывается). */
export function formatAmount(raw: bigint, decimals: number, maxFrac = decimals): string {
  const s = raw.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals, s.length - decimals + maxFrac).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}
