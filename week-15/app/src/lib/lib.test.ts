import { describe, expect, it } from "vitest";
import { describeError, errorName } from "./errors";
import { formatAmount, parseAmount } from "./format";
import { assetsForWithdraw, positionAmounts, sharesForDeposit, tickArrayStart } from "./vault";

describe("parseAmount / formatAmount", () => {
  it("переводит в минимальные единицы, запятая = точка", () => {
    expect(parseAmount("12,5", 6)).toBe(12_500_000n);
    expect(parseAmount("0.000001", 6)).toBe(1n);
  });
  it("без потери точности на больших суммах", () => {
    expect(parseAmount("9007199254.740993", 6)).toBe(9_007_199_254_740_993n);
  });
  it("отклоняет мусор и лишние знаки", () => {
    for (const bad of ["", "-1", "1e3", "1.", "1.0000001"]) expect(() => parseAmount(bad, 6)).toThrow();
  });
  it("форматирует и обрезает лишние знаки", () => {
    expect(formatAmount(12_500_000n, 6)).toBe("12.5");
    expect(formatAmount(1n, 6)).toBe("0.000001");
    expect(formatAmount(1_234_567n, 6, 2)).toBe("1.23");
    expect(formatAmount(0n, 6)).toBe("0");
  });
});

describe("формулы долей — те же, что в math.rs", () => {
  it("первый депозит: 1000 TOKEN_A → 1000 долей (у долей на 3 знака больше)", () => {
    expect(sharesForDeposit(1_000_000_000n, 0n, 0n)).toBe(1_000_000_000_000n);
  });
  it("после убытка вывод всех долей не больше баланса vault", () => {
    const supply = 1_000_000_000_000n;
    expect(assetsForWithdraw(supply, 998_605_686n, supply) <= 998_605_686n).toBe(true);
  });
});

describe("tickArrayStart и positionAmounts", () => {
  it("начало tick array: 60 тиков по 60, вниз и для отрицательных", () => {
    expect(tickArrayStart(3599, 60)).toBe(0);
    expect(tickArrayStart(3600, 60)).toBe(3600);
    expect(tickArrayStart(-1, 60)).toBe(-3600);
  });
  it("цена посередине диапазона — токенов поровну; вне диапазона — один токен", () => {
    const Q64 = 1n << 64n;
    const mid = positionAmounts(1_000_000_000n, Q64, -2220, 2220);
    expect(mid.amount0 - mid.amount1 <= 1n && mid.amount1 - mid.amount0 <= 1n).toBe(true);
    expect(positionAmounts(1_000_000_000n, Q64 / 2n, -2220, 2220).amount1).toBe(0n);
    expect(positionAmounts(1_000_000_000n, Q64 * 2n, -2220, 2220).amount0).toBe(0n);
  });
});

describe("ошибки → понятный текст", () => {
  it("имя ошибки из объекта и из логов", () => {
    expect(errorName({ error: { errorCode: { code: "InMarket" } } })).toBe("InMarket");
    expect(errorName({ logs: ["Program log: AnchorError ... Error Code: Slippage. Error Number: 6002."] })).toBe("Slippage");
  });
  it("известные ошибки контракта переводятся", () => {
    expect(describeError({ error: { errorCode: { code: "InMarket" } } })).toMatch(/Settle/);
  });
  it("таймаут — предупреждает, что транзакция могла пройти", () => {
    expect(describeError({ message: "Transaction was not confirmed in 30 seconds. It is unknown if it succeeded" })).toMatch(/могла пройти/);
  });
});
