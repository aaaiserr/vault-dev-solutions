// Ошибка транзакции → понятный текст.

const KNOWN: Record<string, string> = {
  Unauthorized: "Это может только админ vault.",
  ZeroAmount: "Сумма должна быть больше нуля.",
  Slippage: "Цена изменилась сильнее чем на 1% — транзакция отменена. Попробуйте ещё раз.",
  AmountTooSmall: "Слишком маленькая сумма: выходит 0.",
  InMarket: "Деньги vault в рынке: внесение и вывод откроются после Settle.",
  WrongPool: "Пул не совпадает с пулом vault.",
  PositionAlreadyOpen: "Позиция уже открыта.",
  NoPosition: "Открытой позиции нет.",
  PositionStillOpen: "Сначала закройте позицию.",
  TokenBRemaining: "На vault остался TOKEN_B — нажмите Settle.",
  TooLittleOutputReceived: "Цена изменилась сильнее чем на 1% — обмен отменён.",
  PriceSlippageCheck: "Не хватает TOKEN_B для позиции — уменьшите сумму или сделайте Swap.",
};

/** Имя ошибки Anchor/Raydium — из объекта ошибки или из логов транзакции. */
export function errorName(e: any): string | undefined {
  const direct = e?.error?.errorCode?.code;
  if (typeof direct === "string") return direct;
  const text = [e?.message, ...(e?.logs ?? []), ...(e?.transactionLogs ?? [])].join("\n");
  return text.match(/Error Code: (\w+)/)?.[1];
}

export function describeError(e: any): string {
  const name = errorName(e);
  if (name) return KNOWN[name] ?? `Ошибка контракта: ${name}`;
  const text = [e?.message, ...(e?.logs ?? [])].join("\n");
  // первым: транзакция могла пройти — нельзя советовать «повторите», это двойное действие
  if (/not confirmed in|unknown if it succeeded/i.test(text)) return "Не дождались подтверждения — транзакция могла пройти. Обновите страницу.";
  if (e?.code === 4001 || /user rejected/i.test(text)) return "Подпись отменена в кошельке.";
  if (/insufficient funds|custom program error: 0x1\b/i.test(text)) return "Не хватает токенов на балансе.";
  if (/no record of a prior credit|insufficient lamports/i.test(text)) return "Не хватает SOL на комиссию.";
  if (/too many requests/i.test(text)) return "Devnet RPC просит подождать (лимит запросов). Попробуйте через минуту.";
  if (/blockhash not found|block height exceeded/i.test(text)) return "Транзакция не успела пройти. Попробуйте ещё раз.";
  return e?.message || String(e);
}
