import { useCallback, useEffect, useRef, useState } from "react";
import { ActionForm } from "./components/ActionForm";
import { LiquidityPanel } from "./components/LiquidityPanel";
import { loadMarket, type MarketView } from "./lib/clmm";
import { EXPLORER, TOKEN_MINT, TOKEN_SYMBOL } from "./config";
import { formatAmount } from "./lib/amount";
import { describeError } from "./lib/errors";
import { depositFee, previewShares, previewWithdraw } from "./lib/math";
import {
  createCard,
  deposit,
  loadHistory,
  loadUser,
  loadVault,
  marketOf,
  setPaused,
  syncVault,
  vaultPda,
  watchAccounts,
  withdraw,
  type HistoryItem,
  type UserView,
  type VaultView,
} from "./lib/vault";
import {
  connectInjected,
  demoWallet,
  hasInjectedWallet,
  onInjectedEvent,
  type BrowserWallet,
} from "./lib/wallet";

const SHARE_DECIMALS = 6; // share_mint в контракте: mint::decimals = 6
const MIN_SOL = 0.005; // примерно на создание карточки и пары аккаунтов

type Status = { kind: "ok" | "error"; text: string; sig?: string } | null;

const short = (key: string) => `${key.slice(0, 4)}…${key.slice(-4)}`;

const HISTORY_LABEL: Record<HistoryItem["kind"], string> = {
  deposit: "Внесение",
  withdraw: "Вывод",
  "card-created": "Карточка создана",
  "card-closed": "Карточка закрыта",
};

export default function App() {
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [vault, setVault] = useState<VaultView | null | undefined>(undefined); // undefined = грузим
  const [user, setUser] = useState<UserView | null>(null);
  const [market, setMarket] = useState<MarketView | null>(null);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  // Текущий кошелёк для асинхронного кода: замыкание могло запомнить уже старый
  const walletRef = useRef<BrowserWallet | null>(null);
  walletRef.current = wallet;
  const requestId = useRef(0);
  // Пользователь сам нажал «Подключить» или «Отключить» — тихое автоподключение больше не вмешивается
  const userChoseWallet = useRef(false);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    const w = walletRef.current;
    // Ответ устарел, если за это время начался новый запрос или сменился кошелёк:
    // иначе медленный ответ для кошелька A перезапишет данные кошелька B
    const stale = () => id !== requestId.current || walletRef.current !== w;
    try {
      const [v, mk, u, h] = await Promise.all([
        loadVault(),
        loadMarket(marketOf()).catch((e) => {
          console.error(e);
          return null;
        }),
        w ? loadUser(w.publicKey) : null,
        // история не главное: если RPC не ответил, остальное всё равно показываем
        w ? loadHistory(w.publicKey).catch(() => undefined) : null,
      ]);
      if (stale()) return;
      setVault(v);
      setUser(u);
      // RPC не ответил — оставляем прошлые данные, а не пустой экран
      if (h !== undefined) setHistory(h);
      if (mk) setMarket(mk);
      setLoadError("");
    } catch (e) {
      if (stale()) return;
      setLoadError(describeError(e));
    }
  }, []);

  // Сменился кошелёк — сразу убираем чужие балансы и грузим свои.
  // Неделя 14, задание 12: вместо опроса раз в 20 секунд подписываемся на изменения
  // аккаунтов (onAccountChange) — данные обновляются сразу, как только меняется vault или счёт.
  useEffect(() => {
    setUser(null);
    setHistory(null);
    setLoadError("");
    refresh();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // одна транзакция меняет сразу несколько аккаунтов — собираем события в одно обновление
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 300);
    };
    const unwatch = watchAccounts(wallet?.publicKey ?? null, onChange);
    return () => {
      clearTimeout(timer);
      unwatch();
    };
  }, [wallet, refresh]);

  // Phantom: тихое подключение, если сайт уже разрешён; смена аккаунта; отключение из кошелька.
  // Тестовый кошелёк события Phantom не трогают.
  useEffect(() => {
    if (!hasInjectedWallet()) return;
    const usingPhantom = () => walletRef.current?.kind === "injected";
    connectInjected(true)
      .then((w) => {
        if (!userChoseWallet.current) setWallet(w); // пользователь мог уже выбрать кошелёк или отключиться
      })
      .catch(() => {});
    const offAccount = onInjectedEvent("accountChanged", () => {
      if (!usingPhantom()) return;
      connectInjected(true)
        .then((w) => usingPhantom() && setWallet(w))
        .catch(() => usingPhantom() && setWallet(null));
    });
    const offDisconnect = onInjectedEvent("disconnect", () => usingPhantom() && setWallet(null));
    return () => {
      offAccount();
      offDisconnect();
    };
  }, []);

  async function connect(kind: "injected" | "dev") {
    userChoseWallet.current = true;
    setStatus(null);
    try {
      // import.meta.env.DEV = false в `yarn build` — код тестового кошелька туда не попадёт
      setWallet(import.meta.env.DEV && kind === "dev" ? await demoWallet() : await connectInjected());
    } catch (e) {
      setStatus({ kind: "error", text: describeError(e) });
    }
  }

  async function disconnect() {
    userChoseWallet.current = true;
    await wallet?.disconnect().catch(() => {});
    setWallet(null);
    setStatus(null);
  }

  /** Отправить транзакцию, показать результат и обновить данные. */
  async function run(okText: string, send: () => Promise<string>): Promise<boolean> {
    setBusy(true);
    setStatus(null);
    try {
      const sig = await send();
      setStatus({ kind: "ok", text: okText, sig });
      return true;
    } catch (e) {
      console.error(e);
      setStatus({ kind: "error", text: describeError(e) });
      return false;
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  const tokenFmt = (raw: bigint) => `${formatAmount(raw, vault?.decimals ?? 6)} ${TOKEN_SYMBOL}`;
  const shareFmt = (raw: bigint) => `${formatAmount(raw, SHARE_DECIMALS)} shares`;

  const marketReason = vault?.inMarket
    ? "Деньги vault сейчас в рынке (swap или позиция Raydium). Внесение и вывод откроются после sync_vault."
    : undefined;
  // пауза админа (неделя 10) останавливает только внесение, вывод работает
  const depositReason =
    marketReason ?? (vault?.paused ? "Админ поставил vault на паузу: внесение остановлено, вывод работает." : undefined);
  const isAdmin = !!wallet && !!vault && wallet.publicKey.equals(vault.admin);

  return (
    <div className="page">
      <header>
        <div>
          <h1>Liquidity Vault</h1>
          <p className="muted">
            Депозит → swap → позиция в Raydium CLMM <span className="badge">devnet</span>
          </p>
        </div>
        <div className="wallet">
          {wallet ? (
            <>
              <button className="ghost" title="Скопировать адрес" onClick={() => navigator.clipboard?.writeText(wallet.publicKey.toBase58())}>
                {wallet.name}: {short(wallet.publicKey.toBase58())}
              </button>
              <button className="ghost" onClick={disconnect}>
                Отключить
              </button>
            </>
          ) : (
            <>
              <button onClick={() => connect("injected")}>Подключить Phantom</button>
              {import.meta.env.DEV && (
                <button className="ghost" onClick={() => connect("dev")}>
                  Демо-кошелёк
                </button>
              )}
            </>
          )}
        </div>
      </header>

      {status && (
        <div className={`status ${status.kind}`} role="status">
          {status.text}{" "}
          {status.sig && (
            <a href={EXPLORER("tx", status.sig)} target="_blank" rel="noreferrer">
              Транзакция в Explorer
            </a>
          )}
        </div>
      )}
      {loadError && <div className="status error">Не удалось загрузить данные: {loadError}</div>}

      <section className="card">
        <h2>Vault</h2>
        {vault === undefined && <p className="muted">Загружаем…</p>}
        {vault === null && (
          <p>
            Vault для токена <code>{short(TOKEN_MINT.toBase58())}</code> ещё не создан. Админ: в корне проекта
            выполните <code>yarn demo:prepare</code>.
          </p>
        )}
        {vault && (
          <>
            <dl className="stats">
              <div>
                <dt>Всего в vault</dt>
                <dd>{tokenFmt(vault.totalTokens)}</dd>
              </div>
              <div>
                <dt>Выпущено shares</dt>
                <dd>{shareFmt(vault.totalShares)}</dd>
              </div>
              <div>
                <dt>{vault.inMarket ? "Цена 1 share до выхода в рынок" : "Цена 1 share"}</dt>
                <dd>
                  {vault.totalShares === 0n
                    ? `1 ${TOKEN_SYMBOL}`
                    : tokenFmt(previewWithdraw(10n ** BigInt(SHARE_DECIMALS), vault.totalTokens, vault.totalShares))}
                </dd>
              </div>
              <div>
                <dt>Режим</dt>
                <dd>
                  {vault.inMarket ? (
                    <span className="warn">Деньги в рынке</span>
                  ) : vault.paused ? (
                    <span className="warn">Пауза</span>
                  ) : (
                    "Обычный"
                  )}
                </dd>
              </div>
            </dl>
            <p className="muted small">
              Комиссия на внесение 1%, минимум {tokenFmt(vault.minDeposit)}. Комиссий Raydium собрано за всё время:{" "}
              {formatAmount(vault.totalFeesA, vault.decimals)} {TOKEN_SYMBOL} и {formatAmount(vault.totalFeesB, 6)} TOKEN_B.
            </p>
            <p className="muted small">
              Пара для Raydium: {vault.pairSet ? "задана" : "не задана"} · Позиция в пуле:{" "}
              {vault.positionOpen ? "открыта" : "нет"} · Админ:{" "}
              <a href={EXPLORER("address", vault.admin.toBase58())} target="_blank" rel="noreferrer">
                {short(vault.admin.toBase58())}
              </a>{" "}
              · Vault:{" "}
              <a href={EXPLORER("address", vaultPda.toBase58())} target="_blank" rel="noreferrer">
                {short(vaultPda.toBase58())}
              </a>
            </p>
          </>
        )}
      </section>

      {vault && (
        <section className="card">
          <h2>Мой счёт</h2>
          {!wallet && <p className="muted">Подключите кошелёк, чтобы вносить и выводить токены.</p>}
          {wallet && !user && <p className="muted">Загружаем…</p>}
          {wallet && user && (
            <>
              <dl className="stats">
                <div>
                  <dt>SOL</dt>
                  <dd>{user.sol.toFixed(4)}</dd>
                </div>
                <div>
                  <dt>{TOKEN_SYMBOL} на кошельке</dt>
                  <dd>{tokenFmt(user.tokens)}</dd>
                </div>
                <div>
                  <dt>Мои shares</dt>
                  <dd>{shareFmt(user.shares)}</dd>
                </div>
                <div>
                  {/* total_tokens обновляется только на sync_vault — пока деньги в рынке, цифра старая */}
                  <dt>{vault.inMarket ? "Стоили до выхода в рынок" : "Они стоят сейчас"}</dt>
                  <dd>{tokenFmt(previewWithdraw(user.shares, vault.totalTokens, vault.totalShares))}</dd>
                </div>
              </dl>

              {(user.sol < MIN_SOL || user.tokens === 0n) && (
                <p className="note">
                  Нужны тестовые SOL и {TOKEN_SYMBOL}. Попросите админа выполнить в корне проекта:
                  <br />
                  <code>yarn faucet {wallet.publicKey.toBase58()}</code>
                </p>
              )}

              {!user.card ? (
                <div className="action">
                  <h3>Шаг 1. Карточка</h3>
                  <p className="hint">
                    Карточка — ваш личный аккаунт в vault (PDA). Без неё контракт не примет депозит. Создаётся один
                    раз, стоит ~0.001 SOL ренты.
                  </p>
                  <button
                    disabled={busy || user.sol < MIN_SOL}
                    onClick={() => run("Карточка создана.", () => createCard(wallet))}
                  >
                    {busy ? "Ждём подтверждения…" : "Создать карточку"}
                  </button>
                </div>
              ) : (
                <>
                  <p className="muted small">
                    Карточка: внесено {tokenFmt(user.card.deposited)}, shares по карточке {shareFmt(user.card.shares)}
                  </p>
                  {/* key: при смене кошелька формы создаются заново, введённые суммы не переносятся */}
                  <div className="actions" key={wallet.publicKey.toBase58()}>
                    <ActionForm
                      title="Deposit · внести"
                      unit={TOKEN_SYMBOL}
                      decimals={vault.decimals}
                      max={user.tokens}
                      min={vault.minDeposit}
                      busy={busy}
                      blockedReason={depositReason}
                      submitLabel="Deposit"
                      previewOut={(a) => previewShares(a, vault.totalTokens, vault.totalShares)}
                      formatOut={shareFmt}
                      onSubmit={(a) =>
                        run(`Внесено ${tokenFmt(a)} (комиссия ${tokenFmt(depositFee(a))}).`, () =>
                          deposit(wallet, a, vault.feeTokenAccount)
                        )
                      }
                    />
                    <ActionForm
                      title="Withdraw · вывести"
                      unit="shares"
                      decimals={SHARE_DECIMALS}
                      max={user.shares}
                      busy={busy}
                      blockedReason={marketReason}
                      submitLabel="Withdraw"
                      previewOut={(s) => previewWithdraw(s, vault.totalTokens, vault.totalShares)}
                      formatOut={tokenFmt}
                      onSubmit={(s) => run(`Выведено ${shareFmt(s)}.`, () => withdraw(wallet, s))}
                    />
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}

      {vault && market && <LiquidityPanel vault={vault} market={market} wallet={wallet} busy={busy} run={run} />}

      {wallet && user?.card && (
        <section className="card">
          <h2>История операций</h2>
          {history === null && <p className="muted">Загружаем…</p>}
          {history?.length === 0 && <p className="muted">Пока операций нет.</p>}
          {history && history.length > 0 && (
            <table className="history">
              <thead>
                <tr>
                  <th>Когда</th>
                  <th>Операция</th>
                  <th>Сумма</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.sig}>
                    <td>{h.time ? new Date(h.time * 1000).toLocaleString("ru-RU") : "—"}</td>
                    <td>{HISTORY_LABEL[h.kind]}</td>
                    <td>
                      {h.kind === "deposit" && `${tokenFmt(h.tokens!)} → ${shareFmt(h.shares!)}`}
                      {h.kind === "withdraw" && `${shareFmt(h.shares!)} → ${tokenFmt(h.tokens!)}`}
                    </td>
                    <td>
                      <a href={EXPLORER("tx", h.sig)} target="_blank" rel="noreferrer">
                        Explorer
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {isAdmin && vault && wallet && (
        <section className="card">
          <h2>Панель админа</h2>
          <p className="hint">Видна только кошельку админа vault. Контракт всё равно сам проверяет подпись админа.</p>
          <div className="actions">
            <div className="action">
              <h3>sync_vault</h3>
              <p className="hint">
                {!vault.pairSet
                  ? "Пара для Raydium не задана — vault всегда в обычном режиме."
                  : !vault.inMarket
                    ? "Vault уже в обычном режиме."
                    : vault.positionOpen
                      ? "Сначала закройте позицию Raydium (close_position)."
                      : "Когда весь TOKEN_B обменян обратно в TOKEN_A — верните vault в обычный режим."}
              </p>
              <button
                disabled={busy || !vault.pairSet || !vault.inMarket || vault.positionOpen}
                onClick={() => run("Vault снова в обычном режиме.", () => syncVault(wallet, vault))}
              >
                {busy ? "Ждём подтверждения…" : "sync_vault"}
              </button>
            </div>
            <div className="action">
              <h3>Пауза депозитов</h3>
              <p className="hint">
                {vault.paused ? "Сейчас внесение остановлено." : "Сейчас внесение разрешено."} Вывод работает всегда.
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  run(vault.paused ? "Пауза снята." : "Vault на паузе.", () => setPaused(wallet, !vault.paused))
                }
              >
                {busy ? "Ждём подтверждения…" : vault.paused ? "Снять паузу" : "Поставить на паузу"}
              </button>
            </div>
          </div>
        </section>
      )}

      <footer className="muted small">
        Solana devnet · Anchor 0.31 · Raydium CLMM. Данные обновляются сразу при изменении аккаунтов (onAccountChange).
      </footer>
    </div>
  );
}
