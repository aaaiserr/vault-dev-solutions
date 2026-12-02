import { useCallback, useEffect, useRef, useState } from "react";
import { AmountForm } from "./components/AmountForm";
import { describeError } from "./lib/errors";
import { formatAmount } from "./lib/format";
import { MINT_A, POOL, connection, ctxOf, explorer, loadUser } from "./lib/program";
import {
  SHARE_DECIMALS_OFFSET,
  U64_MAX,
  addresses,
  assetsForWithdraw,
  closePosition,
  collectFees,
  deposit,
  loadView,
  openPosition,
  settle,
  sharesForDeposit,
  swap,
  withdraw,
  type View,
} from "./lib/vault";
import { connectDemo, connectPhantom, hasPhantom, type Wallet } from "./lib/wallet";

const DEC = 6; // TOKEN_A и TOKEN_B
const SHARE_DEC = DEC + SHARE_DECIMALS_OFFSET;
const tok = (x: bigint) => formatAmount(x, DEC, 2);
const sh = (x: bigint) => formatAmount(x, SHARE_DEC, 2);
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

type Status = { ok: boolean; text: string; sig?: string } | null;
type User = Awaited<ReturnType<typeof loadUser>>;

export default function App() {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [view, setView] = useState<View | null | undefined>(undefined); // undefined — грузим
  const [user, setUser] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [loadError, setLoadError] = useState("");
  const walletRef = useRef(wallet);
  walletRef.current = wallet;

  const refresh = useCallback(async () => {
    const w = walletRef.current;
    try {
      const [v, u] = await Promise.all([loadView(ctxOf(null)), w ? loadUser(w.publicKey) : null]);
      if (walletRef.current !== w) return; // кошелёк сменился, пока ждали ответ
      setView(v);
      setUser(u);
      setLoadError("");
    } catch (e) {
      setLoadError(describeError(e));
    }
  }, []);

  // Обновляемся сразу при изменении vault, пула или счёта пользователя (подписка на аккаунты)
  useEffect(() => {
    setUser(null);
    refresh();
    const a = addresses(ctxOf(null));
    const watched = [a.vault, a.tokenA, a.tokenB, POOL];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 300); // одна транзакция меняет несколько аккаунтов
    };
    const ids = watched.map((k) => connection.onAccountChange(k, onChange, { commitment: "confirmed" }));
    return () => {
      clearTimeout(timer);
      ids.forEach((id) => connection.removeAccountChangeListener(id));
    };
  }, [wallet, refresh]);

  async function connect(kind: "phantom" | "demo") {
    setStatus(null);
    try {
      // import.meta.env.DEV = false в `yarn build` — код демо-кошелька в сборку не попадает
      setWallet(import.meta.env.DEV && kind === "demo" ? await connectDemo() : await connectPhantom());
    } catch (e) {
      setStatus({ ok: false, text: describeError(e) });
    }
  }

  async function run(okText: string, send: () => Promise<string>): Promise<boolean> {
    setBusy(true);
    setStatus(null);
    try {
      const sig = await send();
      setStatus({ ok: true, text: okText, sig });
      return true;
    } catch (e) {
      console.error(e);
      setStatus({ ok: false, text: describeError(e) });
      return false;
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  const ctx = () => ctxOf(walletRef.current);
  const isAdmin = !!wallet && !!view && wallet.publicKey.equals(view.admin);
  const p = view?.position;
  const sharePrice = view && view.shareSupply > 0n ? Number(view.valueA) / Number(view.shareSupply / 1000n) : 1;
  const marketReason = view?.inMarket ? "Деньги vault в рынке — внесение и вывод откроются после Settle" : undefined;
  // маркер текущей цены на шкале: диапазон позиции занимает середину шкалы (25–75%)
  const marker = p ? Math.min(98, Math.max(2, 25 + (50 * Math.log(view!.price / p.priceLower)) / Math.log(p.priceUpper / p.priceLower))) : 0;

  return (
    <div className="page">
      <header>
        <div>
          <h1>Liquidity Vault</h1>
          <p className="muted">
            Deposit → Swap → позиция в Raydium CLMM <span className="badge">devnet</span>
          </p>
        </div>
        <div className="wallet">
          {wallet ? (
            <>
              <span className="pill">
                {wallet.name}: {short(wallet.publicKey.toBase58())}
              </span>
              <button className="ghost" onClick={() => setWallet(null)}>
                Отключить
              </button>
            </>
          ) : (
            <>
              {hasPhantom() && <button onClick={() => connect("phantom")}>Phantom</button>}
              {import.meta.env.DEV && (
                <button className="ghost" onClick={() => connect("demo")}>
                  Демо-кошелёк
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {status && (
        <div className={`status ${status.ok ? "ok" : "error"}`} role="status">
          {status.text}{" "}
          {status.sig && (
            <a href={explorer("tx", status.sig)} target="_blank" rel="noreferrer">
              транзакция ↗
            </a>
          )}
        </div>
      )}
      {loadError && <div className="status error">Не удалось загрузить данные: {loadError}</div>}

      {view === undefined && <p className="muted">Загружаем vault…</p>}
      {view === null && <p className="card">Vault ещё не создан. В корне проекта выполните <code>yarn demo:prepare</code>.</p>}

      {view && (
        <>
          <section className="card">
            <h2>Vault</h2>
            <dl className="stats">
              <Stat label="Оценка vault по цене пула, TOKEN_A" value={tok(view.valueA)} />
              <Stat label="Выпущено долей" value={sh(view.shareSupply)} />
              <Stat label="Цена доли (оценка), TOKEN_A" value={sharePrice.toFixed(4)} />
              <Stat label="Режим" value={view.inMarket ? <span className="warn">в рынке</span> : "обычный"} />
            </dl>
            <dl className="stats">
              <Stat label="Свободно TOKEN_A" value={tok(view.balanceA)} />
              <Stat label="Свободно TOKEN_B" value={tok(view.balanceB)} />
              <Stat label="Цена пула, B за 1 A" value={view.price.toFixed(4)} />
              <Stat label="Комиссий собрано, A / B" value={`${tok(view.feesA)} / ${tok(view.feesB)}`} />
            </dl>

            <h3>Позиция в пуле</h3>
            {!p && <p className="muted">Не открыта.</p>}
            {p && (
              <>
                <div className="range">
                  <div className="range-fill" />
                  <div className="range-marker" style={{ left: `${marker}%` }} title={`текущая цена ${view.price.toFixed(4)}`} />
                </div>
                <div className="range-labels">
                  <span>{p.priceLower.toFixed(3)}</span>
                  <span className={p.inRange ? "good" : "warn"}>{p.inRange ? "цена в диапазоне — позиция зарабатывает" : "цена вне диапазона"}</span>
                  <span>{p.priceUpper.toFixed(3)}</span>
                </div>
                <dl className="stats">
                  <Stat label="TOKEN_A в позиции" value={tok(p.amountA)} />
                  <Stat label="TOKEN_B в позиции" value={tok(p.amountB)} />
                  <Stat
                    label="NFT позиции"
                    value={
                      <a href={explorer("address", p.nft.toBase58())} target="_blank" rel="noreferrer">
                        {short(p.nft.toBase58())} ↗
                      </a>
                    }
                  />
                </dl>
              </>
            )}
            <p className="muted small">
              Пул{" "}
              <a href={explorer("address", POOL.toBase58())} target="_blank" rel="noreferrer">
                {short(POOL.toBase58())} ↗
              </a>{" "}
              · админ {short(view.admin.toBase58())}
            </p>
          </section>

          <section className="card">
            <h2>Мой счёт</h2>
            {!wallet && <p className="muted">Подключите кошелёк.</p>}
            {wallet && user && (
              <>
                <dl className="stats">
                  <Stat label="SOL" value={user.sol.toFixed(3)} />
                  <Stat label="TOKEN_A на кошельке" value={tok(user.tokens)} />
                  <Stat label="Мои доли" value={sh(user.shares)} />
                  <Stat label="Они стоят, TOKEN_A" value={tok(assetsForWithdraw(user.shares, view.balanceA, view.shareSupply))} />
                </dl>
                <div className="grid">
                  <div>
                    <h3>Deposit</h3>
                    <AmountForm
                      label="Deposit"
                      unit="TOKEN_A"
                      decimals={DEC}
                      max={user.tokens}
                      busy={busy}
                      disabledReason={marketReason}
                      preview={(a) => `Получите ≈ ${sh(sharesForDeposit(a, view.balanceA, view.shareSupply))} долей`}
                      onSubmit={(a) => run(`Внесено ${tok(a)} TOKEN_A.`, () => deposit(ctx(), a))}
                    />
                  </div>
                  <div>
                    <h3>Withdraw</h3>
                    <AmountForm
                      label="Withdraw"
                      unit="долей"
                      decimals={SHARE_DEC}
                      max={user.shares}
                      busy={busy}
                      disabledReason={marketReason}
                      preview={(s) => `Получите ≈ ${tok(assetsForWithdraw(s, view.balanceA, view.shareSupply))} TOKEN_A`}
                      // все доли — через u64::MAX: сумму считает контракт, «пыли» не остаётся
                      onSubmit={(s) => run("Доли выведены.", () => withdraw(ctx(), s === user.shares ? U64_MAX : s))}
                    />
                  </div>
                </div>
              </>
            )}
          </section>

          <section className="card">
            <h2>Стратегия · админ</h2>
            {!isAdmin && <p className="muted">Swap и позицией управляет админ vault — контракт отклонит чужую подпись.</p>}
            {isAdmin && (
              <>
                <div className="grid">
                  <div>
                    <h3>Swap A → B</h3>
                    <AmountForm
                      label="Swap"
                      unit="TOKEN_A"
                      decimals={DEC}
                      max={view.balanceA}
                      busy={busy}
                      preview={() => "Через пул Raydium, защита от проскальзывания 1%"}
                      onSubmit={(a) => run(`Обменяно ${tok(a)} TOKEN_A.`, () => swap(ctx(), a))}
                    />
                  </div>
                  <div>
                    <h3>Open Position · 0.80–1.25</h3>
                    <AmountForm
                      label="Open Position"
                      unit="TOKEN_A"
                      decimals={DEC}
                      max={view.balanceA}
                      busy={busy}
                      disabledReason={p ? "Позиция уже открыта" : view.balanceB === 0n ? "Сначала Swap: для позиции нужен TOKEN_B" : undefined}
                      preview={() => "TOKEN_B добавится сам — по текущей цене"}
                      onSubmit={(a) => run("Позиция открыта.", () => openPosition(ctx(), a))}
                    />
                  </div>
                </div>
                <div className="buttons">
                  <button disabled={busy || !p} onClick={() => run("Комиссии собраны.", () => collectFees(ctx()))}>
                    Collect Fees
                  </button>
                  <button disabled={busy || !p} onClick={() => run("Позиция закрыта.", () => closePosition(ctx()))}>
                    Close Position
                  </button>
                  <button disabled={busy || !!p || !view.inMarket} onClick={() => run("Всё снова в TOKEN_A, вывод открыт.", () => settle(ctx()))}>
                    Settle: всё в TOKEN_A
                  </button>
                </div>
              </>
            )}
          </section>
        </>
      )}

      <footer className="muted small">
        Program{" "}
        <a href={explorer("address", ctxOf(null).program.programId.toBase58())} target="_blank" rel="noreferrer">
          {short(ctxOf(null).program.programId.toBase58())}
        </a>{" "}
        · TOKEN_A {short(MINT_A.toBase58())} · Anchor 0.31 · Raydium CLMM
      </footer>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
