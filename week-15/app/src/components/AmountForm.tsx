import { useState } from "react";
import { formatAmount, parseAmount } from "../lib/format";

interface Props {
  label: string; // текст кнопки: Deposit, Swap, …
  unit: string;
  decimals: number;
  max: bigint;
  /** Если задано — форма выключена, текст объясняет почему */
  disabledReason?: string;
  /** Подсказка под полем для введённой суммы: «получите ≈ …» */
  preview?: (amount: bigint) => string;
  busy: boolean;
  onSubmit: (amount: bigint) => Promise<boolean>;
}

export function AmountForm(p: Props) {
  const [text, setText] = useState("");
  let amount: bigint | null = null;
  let error = "";
  if (text.trim()) {
    try {
      amount = parseAmount(text, p.decimals);
      if (amount === 0n) error = "Сумма должна быть больше нуля";
      else if (amount > p.max) error = `Доступно только ${formatAmount(p.max, p.decimals, 4)} ${p.unit}`;
    } catch (e: any) {
      error = e.message;
    }
  }
  const ready = amount !== null && !error && !p.disabledReason && !p.busy;
  const hint = p.disabledReason ?? (error ? <span className="bad">{error}</span> : amount && p.preview ? p.preview(amount) : `Доступно: ${formatAmount(p.max, p.decimals, 4)} ${p.unit}`);

  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (ready && (await p.onSubmit(amount!))) setText("");
      }}
    >
      <div className="row">
        <input
          inputMode="decimal"
          placeholder={`0 ${p.unit}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={!!p.disabledReason || p.busy}
          aria-label={`${p.label}: сумма в ${p.unit}`}
        />
        <button type="button" className="ghost" disabled={!!p.disabledReason || p.busy || p.max === 0n} onClick={() => setText(formatAmount(p.max, p.decimals))}>
          Макс
        </button>
      </div>
      <p className="hint">{hint}</p>
      <button type="submit" disabled={!ready}>
        {p.busy ? "Ждём подтверждения…" : p.label}
      </button>
    </form>
  );
}
