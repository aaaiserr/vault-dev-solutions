import { describe, expect, it } from "vitest";
import { positionAmounts, tickArrayStart } from "./clmm";

const Q64 = 1n << 64n; // sqrt-цена 1.0

describe("tickArrayStart — начало tick array (60 тиков по 60)", () => {
  it("округляет вниз и для отрицательных тиков", () => {
    expect(tickArrayStart(0, 60)).toBe(0);
    expect(tickArrayStart(3599, 60)).toBe(0);
    expect(tickArrayStart(3600, 60)).toBe(3600);
    expect(tickArrayStart(-1, 60)).toBe(-3600);
    expect(tickArrayStart(-3600, 60)).toBe(-3600);
  });
});

describe("positionAmounts — что лежит в позиции", () => {
  const L = 1_000_000_000n;
  it("цена посередине — оба токена поровну", () => {
    const { amount0, amount1 } = positionAmounts(L, Q64, -2220, 2220);
    expect(amount0 - amount1 <= 1n && amount1 - amount0 <= 1n).toBe(true);
    // L * (1 - 1.0001^-1110) = 105 060 000 ± 1%
    expect(Number(amount0)).toBeGreaterThan(104_000_000);
    expect(Number(amount0)).toBeLessThan(106_000_000);
  });
  it("цена ниже диапазона — только token_0, выше — только token_1", () => {
    expect(positionAmounts(L, Q64 / 2n, -2220, 2220).amount1).toBe(0n);
    expect(positionAmounts(L, Q64 * 2n, -2220, 2220).amount0).toBe(0n);
  });
});
