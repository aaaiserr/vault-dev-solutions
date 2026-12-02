// Неделя 15. Экран «Ликвидность»: баланс vault, позиция в пуле Raydium и кнопки админа.
import { EXPLORER, POOL, TOKEN_SYMBOL } from "../config";
import { formatAmount } from "../lib/amount";
import { closePosition, collectFees, openPosition, returnToA, vaultSwap, type MarketView } from "../lib/clmm";
import { marketOf, type VaultView } from "../lib/vault";
import type { BrowserWallet } from "../lib/wallet";
import { ActionForm } from "./ActionForm";

interface Props {
  vault: VaultView;
  market: MarketView;
  wallet: BrowserWallet | null;
  busy: boolean;
  run: (okText: string, send: () => Promise<string>) => Promise<boolean>;
}

const two = (x: bigint) => (Number(x) / 1e6).toFixed(2);

export function LiquidityPanel({ vault, market, wallet, busy, run }: Props) {
  const isAdmin = !!wallet && wallet.publicKey.equals(vault.admin);
  const p = market.position;
  const valueA =
    Number(market.balanceA + (p?.amountA ?? 0n)) / 1e6 + Number(market.balanceB + (p?.amountB ?? 0n)) / 1e6 / market.price;
  // шкала цены показывает диапазон позиции с полями по 25% с каждой стороны
  const marker = p ? Math.min(98, Math.max(2, 25 + (50 * Math.log(market.price / p.priceLower)) / Math.log(p.priceUpper / p.priceLower))) : 0;

  return (
    <section className="card">
      <h2>Ликвидность · Raydium CLMM</h2>
      <dl className="stats">
        <div>
          <dt>Свободно TOKEN_A</dt>
          <dd>{two(market.balanceA)}</dd>
        </div>
        <div>
          <dt>Свободно TOKEN_B</dt>
          <dd>{two(market.balanceB)}</dd>
        </div>
        <div>
          <dt>Цена пула, B за 1 A</dt>
          <dd>{market.price.toFixed(4)}</dd>
        </div>
        <div>
          <dt>Весь vault, оценка в A</dt>
          <dd>≈ {valueA.toFixed(2)}</dd>
        </div>
      </dl>

      <h3>Позиция vault</h3>
      {!p && <p className="muted">Позиция не открыта.</p>}
      {p && (
        <div className="position">
          <div className="range">
            <div className="range-fill" />
            <div className="range-marker" style={{ left: `${marker}%` }} />
          </div>
          <div className="range-labels">
            <span>{p.priceLower.toFixed(3)}</span>
            <span className={p.inRange ? "good" : "warn"}>{p.inRange ? "цена в диапазоне" : "цена вне диапазона"}</span>
            <span>{p.priceUpper.toFixed(3)}</span>
          </div>
          <dl className="stats">
            <div>
              <dt>TOKEN_A в позиции</dt>
              <dd>{two(p.amountA)}</dd>
            </div>
            <div>
              <dt>TOKEN_B в позиции</dt>
              <dd>{two(p.amountB)}</dd>
            </div>
            <div>
              <dt>NFT позиции</dt>
              <dd>
                <a href={EXPLORER("address", p.nft.toBase58())} target="_blank" rel="noreferrer">
                  {p.nft.toBase58().slice(0, 6)}…
                </a>
              </dd>
            </div>
          </dl>
        </div>
      )}
      <p className="muted small">
        Комиссий собрано за всё время: {formatAmount(vault.totalFeesA, 6)} {TOKEN_SYMBOL} и {formatAmount(vault.totalFeesB, 6)} TOKEN_B ·{" "}
        <a href={EXPLORER("address", POOL.toBase58())} target="_blank" rel="noreferrer">
          Пул в Explorer
        </a>
      </p>

      {!isAdmin && <p className="note">Swap и позицией управляет админ vault. Контракт отклонит чужую подпись.</p>}
      {isAdmin && (
        <>
          <div className="actions">
            <ActionForm
              title="Swap · A → B"
              unit="TOKEN_A"
              decimals={6}
              max={market.balanceA / 2n}
              busy={busy}
              submitLabel="Swap"
              hint="Не больше 50% за раз, защита от проскальзывания 1%"
              onSubmit={(a) => run(`Swap: ${formatAmount(a, 6)} TOKEN_A обменяно.`, () => vaultSwap(marketOf(wallet!), a))}
            />
            <ActionForm
              title="Open Position · 0.80–1.25"
              unit="TOKEN_A"
              decimals={6}
              max={market.balanceA}
              busy={busy}
              blockedReason={p ? "Позиция уже открыта" : market.balanceB === 0n ? "Сначала сделайте Swap: нужен TOKEN_B" : undefined}
              submitLabel="Open Position"
              hint="TOKEN_B добавится сам, по текущей цене"
              onSubmit={(a) => run("Позиция открыта.", () => openPosition(marketOf(wallet!), a))}
            />
          </div>
          <div className="buttons">
            <button disabled={busy || !p} onClick={() => run("Комиссии собраны.", () => collectFees(marketOf(wallet!)))}>
              Collect Fees
            </button>
            <button disabled={busy || !p} onClick={() => run("Позиция закрыта.", () => closePosition(marketOf(wallet!)))}>
              Close Position
            </button>
            <button
              disabled={busy || !!p || !vault.inMarket}
              onClick={() => run("Всё снова в TOKEN_A, вывод открыт.", () => returnToA(marketOf(wallet!)))}
            >
              Вернуть в TOKEN_A
            </button>
          </div>
        </>
      )}
    </section>
  );
}
