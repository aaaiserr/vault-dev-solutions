// Клиент Liquidity Vault: адреса, чтение состояния и все действия.
// Один модуль на всех: сайт, тесты (tests/) и скрипты демо (scripts/) вызывают одни и те же функции.
// Raydium SDK здесь не нужен: аккаунты Raydium читаем сами, адреса tick arrays считаем по seeds.
import { BN, Program } from "@coral-xyz/anchor";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import type { LiquidityVault } from "../idl/liquidity_vault";

export const CLMM_PROGRAM = new PublicKey("DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH");
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const U64_MAX = 18446744073709551615n;
/** Диапазон позиции: цена ≈ 0.80–1.25 (тик t ↔ цена 1.0001^t, кратно шагу 60) */
export const RANGE = { lower: -2220, upper: 2220 };
const SLIPPAGE_BPS = 100n; // 1%
const TICKS_PER_ARRAY = 60;

/** Кошелёк внутри `program` подписывает транзакции; для чтения подойдёт любой. */
export interface Ctx {
  program: Program<LiquidityVault>;
  connection: Connection;
  pool: PublicKey;
}

const bn = (x: bigint) => new BN(x.toString());
const minus1pct = (x: bigint) => (x * (10_000n - SLIPPAGE_BPS)) / 10_000n;
const wallet = (c: Ctx) => c.program.provider.publicKey!;
const pda = (program: PublicKey, ...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, program)[0];
const i32be = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
};

// ─── Адреса ─────────────────────────────────────────────────────────────────

export function addresses(c: Pick<Ctx, "program" | "pool">) {
  const id = c.program.programId;
  const vault = pda(id, Buffer.from("vault"), c.pool.toBuffer());
  const v = vault.toBuffer();
  return {
    vault,
    authority: pda(id, Buffer.from("authority"), v),
    tokenA: pda(id, Buffer.from("token_a"), v),
    tokenB: pda(id, Buffer.from("token_b"), v),
    shareMint: pda(id, Buffer.from("shares"), v),
  };
}

const tickArray = (pool: PublicKey, start: number) => pda(CLMM_PROGRAM, Buffer.from("tick_array"), pool.toBuffer(), i32be(start));
const bitmap = (pool: PublicKey) => pda(CLMM_PROGRAM, Buffer.from("pool_tick_array_bitmap_extension"), pool.toBuffer());
const personalPosition = (nft: PublicKey) => pda(CLMM_PROGRAM, Buffer.from("position"), nft.toBuffer());
export const tickArrayStart = (tick: number, spacing: number) =>
  Math.floor(tick / (spacing * TICKS_PER_ARRAY)) * spacing * TICKS_PER_ARRAY;

// ─── Чтение Raydium ─────────────────────────────────────────────────────────

const u128 = (b: Buffer, o: number) => b.readBigUInt64LE(o) + (b.readBigUInt64LE(o + 8) << 64n);
const tokenAmount = (data: Buffer) => data.readBigUInt64LE(64);

export interface Pool {
  config: PublicKey;
  mint0: PublicKey;
  mint1: PublicKey;
  vault0: PublicKey;
  vault1: PublicKey;
  observation: PublicKey;
  spacing: number;
  liquidity: bigint;
  sqrtPriceX64: bigint;
  tick: number;
}

/** Поля PoolState Raydium CLMM (8 байт discriminator, дальше packed-структура). */
export function decodePool(d: Buffer): Pool {
  const key = (o: number) => new PublicKey(d.subarray(o, o + 32));
  return {
    config: key(9),
    mint0: key(73),
    mint1: key(105),
    vault0: key(137),
    vault1: key(169),
    observation: key(201),
    spacing: d.readUInt16LE(235),
    liquidity: u128(d, 237),
    sqrtPriceX64: u128(d, 253),
    tick: d.readInt32LE(269),
  };
}

export async function loadPool(connection: Connection, pool: PublicKey): Promise<Pool> {
  const info = await connection.getAccountInfo(pool, "confirmed");
  if (!info || !info.owner.equals(CLMM_PROGRAM)) throw new Error(`Пул Raydium ${pool.toBase58()} не найден`);
  return decodePool(Buffer.from(info.data));
}

/** Сколько token_0 и token_1 в позиции с ликвидностью L при текущей цене. */
export function positionAmounts(liquidity: bigint, sqrtPriceX64: bigint, lower: number, upper: number) {
  const sl = Math.pow(1.0001, lower / 2);
  const su = Math.pow(1.0001, upper / 2);
  const sp = Math.min(Math.max(Number(sqrtPriceX64) / 2 ** 64, sl), su);
  const l = Number(liquidity);
  return { amount0: BigInt(Math.floor(l * (1 / sp - 1 / su))), amount1: BigInt(Math.floor(l * (sp - sl))) };
}

// ─── Состояние для экрана ───────────────────────────────────────────────────

export interface View {
  admin: PublicKey;
  mintA: PublicKey;
  mintB: PublicKey;
  inMarket: boolean;
  feesA: bigint;
  feesB: bigint;
  balanceA: bigint; // свободно на vault
  balanceB: bigint;
  shareSupply: bigint;
  price: number; // TOKEN_B за 1 TOKEN_A
  position: null | {
    nft: PublicKey;
    priceLower: number;
    priceUpper: number;
    amountA: bigint;
    amountB: bigint;
    inRange: boolean;
  };
  /** Оценка всего vault в TOKEN_A: свободные A и B плюс позиция, B по текущей цене */
  valueA: bigint;
}

/** null — vault для этого пула ещё не создан. */
export async function loadView(c: Ctx): Promise<View | null> {
  const a = addresses(c);
  const state = await c.program.account.vault.fetchNullable(a.vault, "confirmed");
  if (!state) return null;
  const nft = state.positionNft.equals(PublicKey.default) ? null : state.positionNft;
  const keys = [c.pool, a.tokenA, a.tokenB, a.shareMint, ...(nft ? [personalPosition(nft)] : [])];
  const [poolInfo, ta, tb, sm, pos] = (await c.connection.getMultipleAccountsInfo(keys, "confirmed")).map((i) =>
    i ? Buffer.from(i.data) : null
  );
  if (!poolInfo || !ta || !tb || !sm) throw new Error("Аккаунты vault не найдены");
  const pool = decodePool(poolInfo);
  const aIs0 = pool.mint0.equals(state.mintA);
  const p0 = (Number(pool.sqrtPriceX64) / 2 ** 64) ** 2; // token_1 за token_0
  const price = aIs0 ? p0 : 1 / p0;
  let position: View["position"] = null;
  if (nft && pos) {
    const [lower, upper] = [pos.readInt32LE(73), pos.readInt32LE(77)];
    const { amount0, amount1 } = positionAmounts(u128(pos, 81), pool.sqrtPriceX64, lower, upper);
    const [pl, pu] = [Math.pow(1.0001, lower), Math.pow(1.0001, upper)];
    position = {
      nft,
      priceLower: aIs0 ? pl : 1 / pu,
      priceUpper: aIs0 ? pu : 1 / pl,
      amountA: aIs0 ? amount0 : amount1,
      amountB: aIs0 ? amount1 : amount0,
      inRange: pool.tick >= lower && pool.tick < upper,
    };
  }
  const balanceA = tokenAmount(ta);
  const balanceB = tokenAmount(tb);
  const totalB = balanceB + (position?.amountB ?? 0n);
  return {
    admin: state.admin,
    mintA: state.mintA,
    mintB: state.mintB,
    inMarket: state.inMarket,
    feesA: BigInt(state.feesA.toString()),
    feesB: BigInt(state.feesB.toString()),
    balanceA,
    balanceB,
    shareSupply: sm.readBigUInt64LE(36), // поле supply в SPL Mint
    price,
    position,
    valueA: balanceA + (position?.amountA ?? 0n) + BigInt(Math.floor(Number(totalB) / price)),
  };
}

// ─── Формулы долей — те же, что в programs/liquidity_vault/src/math.rs ──────

const VIRTUAL_SHARES = 1_000n;
const VIRTUAL_ASSETS = 1n;
/** У долей на 3 знака больше, чем у TOKEN_A */
export const SHARE_DECIMALS_OFFSET = 3;
export const sharesForDeposit = (amount: bigint, assets: bigint, supply: bigint) => (amount * (supply + VIRTUAL_SHARES)) / (assets + VIRTUAL_ASSETS);
export const assetsForWithdraw = (shares: bigint, assets: bigint, supply: bigint) => (shares * (assets + VIRTUAL_ASSETS)) / (supply + VIRTUAL_SHARES);

// ─── Транзакции ─────────────────────────────────────────────────────────────

const writable = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true });
const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 });

/** Прогнать транзакцию без отправки; вернуть баланс токен-аккаунта после неё. Ошибка видна до подписи. */
async function simulate(c: Ctx, builder: any, account: PublicKey): Promise<bigint> {
  const tx = await builder.transaction();
  const { blockhash } = await c.connection.getLatestBlockhash("confirmed");
  const msg = new TransactionMessage({ payerKey: wallet(c), recentBlockhash: blockhash, instructions: tx.instructions });
  const res = await c.connection.simulateTransaction(new VersionedTransaction(msg.compileToLegacyMessage()), {
    sigVerify: false,
    commitment: "confirmed",
    accounts: { encoding: "base64", addresses: [account.toBase58()] },
  });
  const acc = res.value.accounts?.[0];
  if (res.value.err || !acc) {
    throw Object.assign(new Error(`Транзакция не пройдёт: ${JSON.stringify(res.value.err)}`), { logs: res.value.logs ?? [] });
  }
  return tokenAmount(Buffer.from(acc.data[0], "base64"));
}

const balance = async (c: Ctx, account: PublicKey) => {
  const info = await c.connection.getAccountInfo(account, "confirmed");
  return info ? tokenAmount(Buffer.from(info.data)) : 0n;
};

export async function initialize(c: Ctx, mintA: PublicKey, mintB: PublicKey): Promise<string> {
  const a = addresses(c);
  return c.program.methods
    .initialize()
    .accountsPartial({
      admin: wallet(c),
      pool: c.pool,
      mintA,
      mintB,
      vault: a.vault,
      authority: a.authority,
      tokenA: a.tokenA,
      tokenB: a.tokenB,
      shareMint: a.shareMint,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc();
}

function userAccounts(c: Ctx, mintA: PublicKey) {
  const a = addresses(c);
  const user = wallet(c);
  return {
    accounts: {
      user,
      vault: a.vault,
      authority: a.authority,
      tokenA: a.tokenA,
      shareMint: a.shareMint,
      userTokenA: getAssociatedTokenAddressSync(mintA, user),
      userShares: getAssociatedTokenAddressSync(a.shareMint, user),
      tokenProgram: TOKEN_PROGRAM_ID,
    },
    a,
  };
}

/** Deposit: внести TOKEN_A, получить доли (не меньше 99% от расчётных). Аккаунт для долей создаётся сам. */
export async function deposit(c: Ctx, amount: bigint): Promise<string> {
  const v = await loadView(c);
  if (!v) throw new Error("Vault не создан");
  const { accounts, a } = userAccounts(c, v.mintA);
  const expected = sharesForDeposit(amount, v.balanceA, v.shareSupply);
  return c.program.methods
    .deposit(bn(amount), bn(minus1pct(expected)))
    .accountsPartial(accounts)
    .preInstructions([createAssociatedTokenAccountIdempotentInstruction(accounts.user, accounts.userShares, accounts.user, a.shareMint)])
    .rpc();
}

/** Withdraw: сжечь доли (U64_MAX — все) и получить TOKEN_A. */
export async function withdraw(c: Ctx, shares: bigint): Promise<string> {
  const v = await loadView(c);
  if (!v) throw new Error("Vault не создан");
  const { accounts } = userAccounts(c, v.mintA);
  const mine = shares === U64_MAX ? await balance(c, accounts.userShares) : shares;
  const expected = assetsForWithdraw(mine, v.balanceA, v.shareSupply);
  return c.program.methods
    .withdraw(bn(shares), bn(minus1pct(expected)))
    .accountsPartial(accounts)
    .preInstructions([createAssociatedTokenAccountIdempotentInstruction(accounts.user, accounts.userTokenA, accounts.user, v.mintA)])
    .rpc();
}

async function swapBuilder(c: Ctx, amountIn: bigint, minOut: bigint, aToB: boolean) {
  const a = addresses(c);
  const state = await c.program.account.vault.fetch(a.vault, "confirmed");
  const pool = await loadPool(c.connection, c.pool);
  const aIs0 = pool.mint0.equals(state.mintA);
  const zeroForOne = aToB === aIs0; // цена пула идёт вниз, если меняем token_0 → token_1
  const span = pool.spacing * TICKS_PER_ARRAY;
  const start = tickArrayStart(pool.tick, pool.spacing);
  const arrays = [0, 1, 2].map((i) => tickArray(c.pool, start + (zeroForOne ? -i : i) * span));
  const exist = await c.connection.getMultipleAccountsInfo(arrays, "confirmed");
  return c.program.methods
    .swap(bn(amountIn), bn(minOut), aToB)
    .accountsPartial({
      admin: wallet(c),
      vault: a.vault,
      authority: a.authority,
      tokenA: a.tokenA,
      tokenB: a.tokenB,
      pool: c.pool,
      ammConfig: pool.config,
      poolVaultA: aIs0 ? pool.vault0 : pool.vault1,
      poolVaultB: aIs0 ? pool.vault1 : pool.vault0,
      observation: pool.observation,
      mintA: state.mintA,
      mintB: state.mintB,
      clmmProgram: CLMM_PROGRAM,
      tokenProgram: TOKEN_PROGRAM_ID,
      tokenProgram2022: TOKEN_2022_PROGRAM_ID,
      memoProgram: MEMO_PROGRAM,
    })
    .remainingAccounts([bitmap(c.pool), ...arrays.filter((_, i) => exist[i])].map(writable))
    .preInstructions([cu()]);
}

/** Сколько придёт за обмен: симуляция настоящей транзакции с min_out = 0. */
export async function quoteSwap(c: Ctx, amountIn: bigint, aToB: boolean): Promise<bigint> {
  const a = addresses(c);
  const out = aToB ? a.tokenB : a.tokenA;
  return (await simulate(c, await swapBuilder(c, amountIn, 0n, aToB), out)) - (await balance(c, out));
}

/** Swap A → B (или обратно) с защитой от проскальзывания 1%. */
export async function swap(c: Ctx, amountIn: bigint, aToB = true): Promise<string> {
  const out = await quoteSwap(c, amountIn, aToB);
  return (await swapBuilder(c, amountIn, minus1pct(out), aToB)).rpc();
}

/** Open Position: `amountA` TOKEN_A + столько TOKEN_B, сколько нужно по цене (не больше свободного B). */
export async function openPosition(c: Ctx, amountA: bigint): Promise<string> {
  const a = addresses(c);
  const pool = await loadPool(c.connection, c.pool);
  const nft = Keypair.generate();
  const [lowerStart, upperStart] = [tickArrayStart(RANGE.lower, pool.spacing), tickArrayStart(RANGE.upper, pool.spacing)];
  const builder = c.program.methods
    .openPosition(RANGE.lower, RANGE.upper, lowerStart, upperStart, bn(amountA), bn(await balance(c, a.tokenB)))
    .accountsPartial({
      admin: wallet(c),
      vault: a.vault,
      authority: a.authority,
      tokenA: a.tokenA,
      tokenB: a.tokenB,
      pool: c.pool,
      positionNftMint: nft.publicKey,
      positionNftAccount: getAssociatedTokenAddressSync(nft.publicKey, a.authority, true, TOKEN_2022_PROGRAM_ID),
      personalPosition: personalPosition(nft.publicKey),
      tickArrayLower: tickArray(c.pool, lowerStart),
      tickArrayUpper: tickArray(c.pool, upperStart),
      poolVault0: pool.vault0,
      poolVault1: pool.vault1,
      mint0: pool.mint0,
      mint1: pool.mint1,
      clmmProgram: CLMM_PROGRAM,
      rent: SYSVAR_RENT_PUBKEY,
      systemProgram: SystemProgram.programId,
      tokenProgram: TOKEN_PROGRAM_ID,
      tokenProgram2022: TOKEN_2022_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    })
    .remainingAccounts([writable(bitmap(c.pool))])
    .preInstructions([cu()])
    .signers([nft]);
  await simulate(c, builder, a.tokenA); // ошибка — до подписи в кошельке
  return builder.rpc();
}

async function positionAccounts(c: Ctx) {
  const a = addresses(c);
  const state = await c.program.account.vault.fetch(a.vault, "confirmed");
  if (state.positionNft.equals(PublicKey.default)) throw new Error("Позиция не открыта");
  const pool = await loadPool(c.connection, c.pool);
  const personal = personalPosition(state.positionNft);
  const info = await c.connection.getAccountInfo(personal, "confirmed");
  if (!info) throw new Error("Аккаунт позиции не найден");
  const d = Buffer.from(info.data);
  const [lower, upper] = [d.readInt32LE(73), d.readInt32LE(77)];
  const aIs0 = pool.mint0.equals(state.mintA);
  const { amount0, amount1 } = positionAmounts(u128(d, 81), pool.sqrtPriceX64, lower, upper);
  return {
    amountA: aIs0 ? amount0 : amount1,
    amountB: aIs0 ? amount1 : amount0,
    accounts: {
      admin: wallet(c),
      vault: a.vault,
      authority: a.authority,
      tokenA: a.tokenA,
      tokenB: a.tokenB,
      pool: c.pool,
      positionNftMint: state.positionNft,
      positionNftAccount: getAssociatedTokenAddressSync(state.positionNft, a.authority, true, TOKEN_2022_PROGRAM_ID),
      personalPosition: personal,
      tickArrayLower: tickArray(c.pool, tickArrayStart(lower, pool.spacing)),
      tickArrayUpper: tickArray(c.pool, tickArrayStart(upper, pool.spacing)),
      poolVault0: pool.vault0,
      poolVault1: pool.vault1,
      mint0: pool.mint0,
      mint1: pool.mint1,
      clmmProgram: CLMM_PROGRAM,
      systemProgram: SystemProgram.programId,
      tokenProgram: TOKEN_PROGRAM_ID,
      tokenProgram2022: TOKEN_2022_PROGRAM_ID,
      memoProgram: MEMO_PROGRAM,
    },
  };
}

export async function collectFees(c: Ctx): Promise<string> {
  const { accounts } = await positionAccounts(c);
  return c.program.methods.collectFees().accountsPartial(accounts).remainingAccounts([writable(bitmap(c.pool))]).preInstructions([cu()]).rpc();
}

export async function closePosition(c: Ctx): Promise<string> {
  const { accounts, amountA, amountB } = await positionAccounts(c);
  return c.program.methods
    .closePosition(bn(minus1pct(amountA)), bn(minus1pct(amountB)))
    .accountsPartial(accounts)
    .remainingAccounts([writable(bitmap(c.pool))])
    .preInstructions([cu()])
    .rpc();
}

/** Весь TOKEN_B → TOKEN_A и settle одной транзакцией: deposit и withdraw снова открыты. */
export async function settle(c: Ctx): Promise<string> {
  const a = addresses(c);
  const settleIx = await c.program.methods
    .settle()
    .accountsPartial({ admin: wallet(c), vault: a.vault, tokenB: a.tokenB })
    .instruction();
  if ((await balance(c, a.tokenB)) === 0n) {
    return c.program.methods.settle().accountsPartial({ admin: wallet(c), vault: a.vault, tokenB: a.tokenB }).rpc();
  }
  const out = await quoteSwap(c, U64_MAX, false);
  return (await swapBuilder(c, U64_MAX, minus1pct(out), false)).postInstructions([settleIx]).rpc();
}
