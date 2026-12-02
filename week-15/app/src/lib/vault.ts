// Всё общение с контрактом: адреса PDA, чтение состояния и три действия пользователя.
import { AnchorProvider, BN, Program } from "@coral-xyz/anchor";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
  getMint,
} from "@solana/spl-token";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import idl from "../idl/simple_vault.json";
import type { SimpleVault } from "../idl/simple_vault";
import { POOL, PROGRAM_ID, RPC_URL, TOKEN_MINT, TOKEN_MINT_B } from "../config";
import type { Market } from "./clmm";
import type { BrowserWallet } from "./wallet";
import { tokenBalance } from "./balance";

export const connection = new Connection(RPC_URL, "confirmed");

const toBig = (bn: BN) => BigInt(bn.toString());
const toBN = (n: bigint) => new BN(n.toString());

// Те же seeds, что в lib.rs
const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const vaultPdaFor = (mint: PublicKey) => pda(Buffer.from("vault"), mint.toBuffer());
export const cardPdaFor = (vault: PublicKey, user: PublicKey) =>
  pda(Buffer.from("user_card"), vault.toBuffer(), user.toBuffer());

export const vaultPda = vaultPdaFor(TOKEN_MINT);
export const vaultTokensPda = pda(Buffer.from("vault_tokens"), TOKEN_MINT.toBuffer());
export const shareMintPda = pda(Buffer.from("share_mint"), TOKEN_MINT.toBuffer());
export const cardPda = (user: PublicKey) => cardPdaFor(vaultPda, user);

// Для чтения подпись не нужна: «кошелёк», который отказывается подписывать
const readOnlySigner = {
  publicKey: Keypair.generate().publicKey,
  signTransaction: () => Promise.reject(new Error("Подключите кошелёк")),
  signAllTransactions: () => Promise.reject(new Error("Подключите кошелёк")),
};
let readOnlyProgram: Program<SimpleVault> | undefined;

/** Программа для чтения (без кошелька) или для отправки транзакций (с кошельком). */
export function getProgram(wallet?: BrowserWallet): Program<SimpleVault> {
  if (!wallet && readOnlyProgram) return readOnlyProgram;
  const provider = new AnchorProvider(connection, (wallet ?? readOnlySigner) as any, { commitment: "confirmed" });
  const program = new Program<SimpleVault>(idl as SimpleVault, provider);
  if (!wallet) readOnlyProgram = program;
  return program;
}

/** Неделя 15: всё, что нужно clmm.ts. Без кошелька — только чтение. */
export function marketOf(wallet?: BrowserWallet | null): Market {
  const program = getProgram(wallet ?? undefined);
  return { program, connection, admin: program.provider.publicKey!, pool: POOL, tokenA: TOKEN_MINT, tokenB: TOKEN_MINT_B };
}

export interface VaultView {
  admin: PublicKey;
  decimals: number;
  totalTokens: bigint;
  totalShares: bigint;
  inMarket: boolean;
  pairSet: boolean;
  positionOpen: boolean;
  // мои поля контракта (недели 9, 10, 13)
  feeTokenAccount: PublicKey; // куда идёт комиссия 1% с депозита
  minDeposit: bigint; // минимальный депозит (1 токен)
  paused: boolean; // админ остановил депозиты
  vaultTokenAccountB: PublicKey; // аккаунт vault для TOKEN_B — нужен sync_vault
  totalFeesA: bigint; // сколько комиссий позиции Raydium vault собрал за всё время
  totalFeesB: bigint;
}

/** null — vault для этого токена ещё не создан. */
export async function loadVault(): Promise<VaultView | null> {
  const program = getProgram();
  const state = await program.account.vaultState.fetchNullable(vaultPda);
  if (!state) return null;
  const mint = await getMint(connection, TOKEN_MINT);
  return {
    admin: state.admin,
    decimals: mint.decimals,
    totalTokens: toBig(state.totalTokens),
    totalShares: toBig(state.totalShares),
    inMarket: state.inMarket,
    pairSet: !state.tokenMintB.equals(PublicKey.default),
    positionOpen: !state.positionNftMint.equals(PublicKey.default),
    feeTokenAccount: state.feeTokenAccount,
    minDeposit: toBig(state.minDeposit),
    paused: state.paused,
    vaultTokenAccountB: state.vaultTokenAccountB,
    totalFeesA: toBig(state.totalFeesA),
    totalFeesB: toBig(state.totalFeesB),
  };
}

export interface UserView {
  sol: number; // в SOL
  tokens: bigint; // TOKEN_A на кошельке
  shares: bigint; // share-токены на кошельке
  card: { deposited: bigint; shares: bigint } | null;
}

export async function loadUser(owner: PublicKey): Promise<UserView> {
  const program = getProgram();
  const [lamports, tokens, shares, card] = await Promise.all([
    connection.getBalance(owner),
    tokenBalance(connection, owner, TOKEN_MINT),
    tokenBalance(connection, owner, shareMintPda),
    program.account.userCard.fetchNullable(cardPda(owner)),
  ]);
  return {
    sol: lamports / 1e9,
    tokens,
    shares,
    card: card ? { deposited: toBig(card.deposited), shares: toBig(card.shares) } : null,
  };
}

// ─── Действия пользователя ───────────────────────────────────────────────────

export function createCard(wallet: BrowserWallet): Promise<string> {
  return getProgram(wallet)
    .methods.createUserCard()
    .accountsPartial({ vaultState: vaultPda, userCard: cardPda(wallet.publicKey), user: wallet.publicKey })
    .rpc();
}

function userAccounts(user: PublicKey) {
  return {
    vaultState: vaultPda,
    userCard: cardPda(user),
    vaultTokenAccount: vaultTokensPda,
    shareMint: shareMintPda,
    userTokenAccount: getAssociatedTokenAddressSync(TOKEN_MINT, user),
    userShareAccount: getAssociatedTokenAddressSync(shareMintPda, user),
    user,
  };
}

/**
 * deposit. Если у пользователя ещё нет аккаунта для shares — создаём его в той же транзакции.
 * `feeTokenAccount` — аккаунт комиссии из VaultState (контракт проверяет, что он тот самый).
 */
export function deposit(wallet: BrowserWallet, amount: bigint, feeTokenAccount: PublicKey): Promise<string> {
  const accounts = userAccounts(wallet.publicKey);
  return getProgram(wallet)
    .methods.deposit(toBN(amount))
    .accountsPartial({ ...accounts, feeTokenAccount })
    .preInstructions([
      createAssociatedTokenAccountIdempotentInstruction(
        wallet.publicKey,
        accounts.userShareAccount,
        wallet.publicKey,
        shareMintPda
      ),
    ])
    .rpc();
}

/** withdraw. Аккаунт для TOKEN_A тоже создаём, если его нет (например, токены пришли на другой кошелёк). */
export function withdraw(wallet: BrowserWallet, shares: bigint): Promise<string> {
  const accounts = userAccounts(wallet.publicKey);
  return getProgram(wallet)
    .methods.withdraw(toBN(shares))
    .accountsPartial(accounts)
    .preInstructions([
      createAssociatedTokenAccountIdempotentInstruction(
        wallet.publicKey,
        accounts.userTokenAccount,
        wallet.publicKey,
        TOKEN_MINT
      ),
    ])
    .rpc();
}

// ─── Неделя 14, задание 11: действия админа ─────────────────────────────────

/** sync_vault: вернуть vault в обычный режим (контракт проверит, что TOKEN_B = 0 и позиции нет). */
export function syncVault(wallet: BrowserWallet, vault: VaultView): Promise<string> {
  return getProgram(wallet)
    .methods.syncVault()
    .accountsPartial({
      admin: wallet.publicKey,
      vaultState: vaultPda,
      vaultTokenAccount: vaultTokensPda,
      vaultTokenAccountB: vault.vaultTokenAccountB,
    })
    .rpc();
}

/** set_paused (неделя 10): остановить или снова разрешить депозиты. */
export function setPaused(wallet: BrowserWallet, paused: boolean): Promise<string> {
  return getProgram(wallet)
    .methods.setPaused(paused)
    .accountsPartial({ admin: wallet.publicKey, vaultState: vaultPda })
    .rpc();
}

// ─── Неделя 14, задание 10: история депозитов и выводов ─────────────────────

export interface HistoryItem {
  sig: string;
  time: number | null; // unix-время блока, секунды
  kind: "deposit" | "withdraw" | "card-created" | "card-closed";
  tokens?: bigint; // deposit: сколько внесено (с комиссией); withdraw: сколько получено
  shares?: bigint; // deposit: сколько получено shares; withdraw: сколько сожжено
}

/**
 * Разбираем логи одной транзакции. Контракт пишет в лог (msg! в lib.rs):
 *   "Deposit: 100000000 tokens (fee 1000000) -> 99000000 shares (...)"
 *   "Withdraw: 50000000 shares -> 50000000 tokens (...)"
 *   "User card created for: ..." / "User card closed for: ..."
 */
export function parseHistoryLogs(logs: string[]): Omit<HistoryItem, "sig" | "time"> | null {
  for (const line of logs) {
    let m = line.match(/Deposit: (\d+) tokens \(fee \d+\) -> (\d+) shares/);
    if (m) return { kind: "deposit", tokens: BigInt(m[1]), shares: BigInt(m[2]) };
    m = line.match(/Withdraw: (\d+) shares -> (\d+) tokens/);
    if (m) return { kind: "withdraw", shares: BigInt(m[1]), tokens: BigInt(m[2]) };
    if (line.includes("User card created for:")) return { kind: "card-created" };
    if (line.includes("User card closed for:")) return { kind: "card-closed" };
  }
  return null;
}

/**
 * Последние операции пользователя. Каждая транзакция deposit / withdraw / create / close
 * упоминает карточку пользователя, поэтому достаточно `getSignaturesForAddress(карточка)`.
 */
export async function loadHistory(owner: PublicKey, limit = 10): Promise<HistoryItem[]> {
  const sigs = await connection.getSignaturesForAddress(cardPda(owner), { limit });
  const ok = sigs.filter((s) => !s.err);
  if (ok.length === 0) return [];
  const txs = await connection.getTransactions(
    ok.map((s) => s.signature),
    { maxSupportedTransactionVersion: 0, commitment: "confirmed" }
  );
  const items: HistoryItem[] = [];
  txs.forEach((tx, i) => {
    const parsed = parseHistoryLogs(tx?.meta?.logMessages ?? []);
    if (parsed) items.push({ sig: ok[i].signature, time: ok[i].blockTime ?? null, ...parsed });
  });
  return items;
}

// ─── Неделя 14, задание 12: обновление сразу при изменении аккаунтов ───────

/**
 * Подписка на изменения vault и (если есть кошелёк) аккаунтов пользователя через
 * `connection.onAccountChange` (WebSocket RPC). Возвращает функцию отписки.
 */
export function watchAccounts(owner: PublicKey | null, onChange: () => void): () => void {
  const accounts = [vaultPda, vaultTokensPda, POOL];
  if (owner) {
    accounts.push(
      cardPda(owner),
      getAssociatedTokenAddressSync(TOKEN_MINT, owner),
      getAssociatedTokenAddressSync(shareMintPda, owner)
    );
  }
  const ids = accounts.map((a) => connection.onAccountChange(a, () => onChange(), { commitment: "confirmed" }));
  return () => ids.forEach((id) => connection.removeAccountChangeListener(id).catch(() => {}));
}
