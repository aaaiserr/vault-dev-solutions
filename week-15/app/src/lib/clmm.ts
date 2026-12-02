// Неделя 15. Swap и позиция vault в пуле Raydium CLMM.
// Модулем пользуются и сайт, и скрипты demo:* — репетиция проверяет тот же код, что работает на защите.
// Тяжёлый Raydium SDK здесь не нужен: читаем два аккаунта Raydium и считаем адреса PDA сами.
import { BN, Program } from "@coral-xyz/anchor";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import type { SimpleVault } from "../idl/simple_vault";

export const CLMM_PROGRAM = new PublicKey("DRayAUgENGQBKVaX8owNhgzkEDyoHTGVEGHVJT1E9pfH");
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const U64_MAX = 18446744073709551615n;

// Диапазон позиции vault: цена примерно 0.80–1.25 (тик t = цена 1.0001^t)
export const POSITION_TICKS = { lower: -2220, upper: 2220 };
const TICKS_PER_ARRAY = 60;
const SLIPPAGE_BPS = 100n; // 1%
const withSlippage = (x: bigint) => (x * (10_000n - SLIPPAGE_BPS)) / 10_000n;

export interface Market {
  program: Program<SimpleVault>; // кошелёк внутри program — админ vault
  connection: Connection;
  admin: PublicKey;
  pool: PublicKey;
  tokenA: PublicKey;
  tokenB: PublicKey;
}

const bn = (x: bigint) => new BN(x.toString());
const find = (program: PublicKey, ...seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, program)[0];
const i32be = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
};

/** Адреса vault — те же seeds, что в lib.rs и raydium.rs. */
export function vaultAddresses(m: Pick<Market, "program" | "tokenA">) {
  const id = m.program.programId;
  const mint = m.tokenA.toBuffer();
  return {
    state: find(id, Buffer.from("vault"), mint),
    accA: find(id, Buffer.from("vault_tokens"), mint),
    accB: find(id, Buffer.from("vault_tokens_b"), mint),
    shareMint: find(id, Buffer.from("share_mint"), mint),
  };
}

const tickArrayPda = (pool: PublicKey, start: number) =>
  find(CLMM_PROGRAM, Buffer.from("tick_array"), pool.toBuffer(), i32be(start));
const bitmapPda = (pool: PublicKey) =>
  find(CLMM_PROGRAM, Buffer.from("pool_tick_array_bitmap_extension"), pool.toBuffer());
const positionPda = (nft: PublicKey) => find(CLMM_PROGRAM, Buffer.from("position"), nft.toBuffer());
export const tickArrayStart = (tick: number, spacing: number) =>
  Math.floor(tick / (spacing * TICKS_PER_ARRAY)) * spacing * TICKS_PER_ARRAY;

// ─── Чтение аккаунтов Raydium ────────────────────────────────────────────────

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

const u128 = (b: Buffer, o: number) => b.readBigUInt64LE(o) + (b.readBigUInt64LE(o + 8) << 64n);

/** Поля PoolState Raydium (8 байт discriminator, дальше packed-структура). */
export function decodePool(data: Buffer): Pool {
  const key = (o: number) => new PublicKey(data.subarray(o, o + 32));
  return {
    config: key(9),
    mint0: key(73),
    mint1: key(105),
    vault0: key(137),
    vault1: key(169),
    observation: key(201),
    spacing: data.readUInt16LE(235),
    liquidity: u128(data, 237),
    sqrtPriceX64: u128(data, 253),
    tick: data.readInt32LE(269),
  };
}

export async function loadPool(connection: Connection, address: PublicKey): Promise<Pool> {
  const info = await connection.getAccountInfo(address);
  if (!info || !info.owner.equals(CLMM_PROGRAM)) throw new Error(`Пул Raydium ${address.toBase58()} не найден. Запустите yarn demo:prepare`);
  return decodePool(Buffer.from(info.data));
}

/** Сколько token_0 и token_1 лежит в позиции при текущей цене (для показа на экране). */
export function positionAmounts(liquidity: bigint, sqrtPriceX64: bigint, lower: number, upper: number) {
  const sl = Math.pow(1.0001, lower / 2);
  const su = Math.pow(1.0001, upper / 2);
  const sp = Math.min(Math.max(Number(sqrtPriceX64) / 2 ** 64, sl), su);
  const l = Number(liquidity);
  return { amount0: BigInt(Math.floor(l * (1 / sp - 1 / su))), amount1: BigInt(Math.floor(l * (sp - sl))) };
}

export interface MarketView {
  price: number; // сколько TOKEN_B за 1 TOKEN_A
  balanceA: bigint;
  balanceB: bigint;
  position: null | { nft: PublicKey; priceLower: number; priceUpper: number; amountA: bigint; amountB: bigint; inRange: boolean; liquidity: bigint };
}

const tokenAmount = (data: Buffer) => data.readBigUInt64LE(64); // поле amount в SPL token account

/** Всё для экрана «Рынок» — одним согласованным снимком. */
export async function loadMarket(m: Market): Promise<MarketView> {
  const v = vaultAddresses(m);
  const state = await m.program.account.vaultState.fetch(v.state);
  const nft = state.positionNftMint.equals(PublicKey.default) ? null : state.positionNftMint;
  const infos = await m.connection.getMultipleAccountsInfo([m.pool, v.accA, v.accB, ...(nft ? [positionPda(nft)] : [])]);
  const [poolInfo, a, b, pos] = infos.map((i) => (i ? Buffer.from(i.data) : null));
  if (!poolInfo || !a || !b) throw new Error("Пул или аккаунты vault не найдены. Запустите yarn demo:prepare");
  const pool = decodePool(poolInfo);
  const aIs0 = pool.mint0.equals(m.tokenA);
  const p = (Number(pool.sqrtPriceX64) / 2 ** 64) ** 2;
  let position: MarketView["position"] = null;
  if (nft && pos) {
    const lower = pos.readInt32LE(73);
    const upper = pos.readInt32LE(77);
    const liquidity = u128(pos, 81);
    const { amount0, amount1 } = positionAmounts(liquidity, pool.sqrtPriceX64, lower, upper);
    const [pl, pu] = [Math.pow(1.0001, lower), Math.pow(1.0001, upper)];
    position = {
      nft,
      liquidity,
      priceLower: aIs0 ? pl : 1 / pu,
      priceUpper: aIs0 ? pu : 1 / pl,
      amountA: aIs0 ? amount0 : amount1,
      amountB: aIs0 ? amount1 : amount0,
      inRange: pool.tick >= lower && pool.tick < upper,
    };
  }
  return { price: aIs0 ? p : 1 / p, balanceA: tokenAmount(a), balanceB: tokenAmount(b), position };
}

// ─── Транзакции ──────────────────────────────────────────────────────────────

const writable = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true });
const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 800_000 });
const programs = {
  clmmProgram: CLMM_PROGRAM,
  tokenProgram: TOKEN_PROGRAM_ID,
  tokenProgram2022: TOKEN_2022_PROGRAM_ID,
};

/** Прогнать транзакцию без отправки и вернуть баланс токен-аккаунта после неё. Ошибка контракта видна до подписи. */
async function simulateBalance(m: Market, builder: any, account: PublicKey): Promise<bigint> {
  const tx = await builder.transaction();
  const { blockhash } = await m.connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({ payerKey: m.admin, recentBlockhash: blockhash, instructions: tx.instructions });
  const res = await m.connection.simulateTransaction(new VersionedTransaction(message.compileToLegacyMessage()), {
    sigVerify: false,
    commitment: "confirmed",
    accounts: { encoding: "base64", addresses: [account.toBase58()] },
  });
  const acc = res.value.accounts?.[0];
  if (res.value.err || !acc) {
    throw Object.assign(new Error(`Проверка транзакции не прошла: ${JSON.stringify(res.value.err)}`), { logs: res.value.logs ?? [] });
  }
  return tokenAmount(Buffer.from(acc.data[0], "base64"));
}

async function swapBuilder(m: Market, amountIn: bigint, minOut: bigint, aToB: boolean) {
  const v = vaultAddresses(m);
  const pool = await loadPool(m.connection, m.pool);
  const [input, output] = aToB ? [m.tokenA, m.tokenB] : [m.tokenB, m.tokenA];
  const zeroForOne = input.equals(pool.mint0);
  // tick arrays по пути обмена: текущий и следующие по направлению цены (только существующие)
  const span = pool.spacing * TICKS_PER_ARRAY;
  const start = tickArrayStart(pool.tick, pool.spacing);
  const arrays = [0, 1, 2].map((i) => tickArrayPda(m.pool, start + (zeroForOne ? -1 : 1) * i * span));
  const infos = await m.connection.getMultipleAccountsInfo(arrays);
  return m.program.methods
    .swap(bn(amountIn), bn(minOut), aToB)
    .accountsPartial({
      admin: m.admin,
      vaultState: v.state,
      vaultTokenAccount: v.accA,
      vaultTokenAccountB: v.accB,
      ammConfig: pool.config,
      poolState: m.pool,
      inputVault: zeroForOne ? pool.vault0 : pool.vault1,
      outputVault: zeroForOne ? pool.vault1 : pool.vault0,
      observationState: pool.observation,
      inputVaultMint: input,
      outputVaultMint: output,
      memoProgram: MEMO_PROGRAM,
      ...programs,
    })
    .remainingAccounts([bitmapPda(m.pool), ...arrays.filter((_, i) => infos[i])].map(writable))
    .preInstructions([cu()]);
}

/** Сколько vault получит за обмен: симуляция настоящей транзакции. */
async function quoteSwap(m: Market, amountIn: bigint, aToB: boolean): Promise<bigint> {
  const v = vaultAddresses(m);
  const out = aToB ? v.accB : v.accA;
  const before = BigInt((await m.connection.getTokenAccountBalance(out, "confirmed")).value.amount);
  return (await simulateBalance(m, await swapBuilder(m, amountIn, 0n, aToB), out)) - before;
}

/** Swap TOKEN_A → TOKEN_B с защитой от проскальзывания 1%. */
export async function vaultSwap(m: Market, amountIn: bigint): Promise<string> {
  const out = await quoteSwap(m, amountIn, true);
  return (await swapBuilder(m, amountIn, withSlippage(out), true)).rpc();
}

/** Open Position: `amountA` TOKEN_A и столько TOKEN_B, сколько потребует текущая цена (не больше баланса vault). */
export async function openPosition(m: Market, amountA: bigint): Promise<string> {
  const v = vaultAddresses(m);
  const pool = await loadPool(m.connection, m.pool);
  const balanceB = BigInt((await m.connection.getTokenAccountBalance(v.accB, "confirmed")).value.amount);
  const aIs0 = pool.mint0.equals(m.tokenA);
  const [max0, max1] = aIs0 ? [amountA, balanceB] : [balanceB, amountA];
  const nft = Keypair.generate();
  const { lower, upper } = POSITION_TICKS;
  const [startLower, startUpper] = [tickArrayStart(lower, pool.spacing), tickArrayStart(upper, pool.spacing)];
  const builder = m.program.methods
    .openPosition(lower, upper, startLower, startUpper, bn(max0), bn(max1), aIs0)
    .accountsPartial({
      admin: m.admin,
      vaultState: v.state,
      vaultTokenAccount: v.accA,
      vaultTokenAccountB: v.accB,
      poolState: m.pool,
      positionNftMint: nft.publicKey,
      positionNftAccount: getAssociatedTokenAddressSync(nft.publicKey, v.state, true, TOKEN_2022_PROGRAM_ID),
      personalPosition: positionPda(nft.publicKey),
      tickArrayLower: tickArrayPda(m.pool, startLower),
      tickArrayUpper: tickArrayPda(m.pool, startUpper),
      tokenVault0: pool.vault0,
      tokenVault1: pool.vault1,
      vault0Mint: pool.mint0,
      vault1Mint: pool.mint1,
      ...programs,
    })
    .remainingAccounts([writable(bitmapPda(m.pool))])
    .preInstructions([cu()])
    .signers([nft]);
  await simulateBalance(m, builder, v.accA); // ошибка (не хватает TOKEN_B и т.п.) — до подписи
  return builder.rpc();
}

async function positionAccounts(m: Market) {
  const v = vaultAddresses(m);
  const pool = await loadPool(m.connection, m.pool);
  const nft = (await m.program.account.vaultState.fetch(v.state)).positionNftMint;
  if (nft.equals(PublicKey.default)) throw new Error("У vault нет открытой позиции");
  const personal = positionPda(nft);
  const info = await m.connection.getAccountInfo(personal);
  if (!info) throw new Error("Аккаунт позиции не найден");
  const data = Buffer.from(info.data);
  const [lower, upper] = [data.readInt32LE(73), data.readInt32LE(77)];
  return {
    amounts: positionAmounts(u128(data, 81), pool.sqrtPriceX64, lower, upper),
    accounts: {
      admin: m.admin,
      vaultState: v.state,
      vaultTokenAccount: v.accA,
      vaultTokenAccountB: v.accB,
      poolState: m.pool,
      positionNftMint: nft,
      positionNftAccount: getAssociatedTokenAddressSync(nft, v.state, true, TOKEN_2022_PROGRAM_ID),
      personalPosition: personal,
      tokenVault0: pool.vault0,
      tokenVault1: pool.vault1,
      tickArrayLower: tickArrayPda(m.pool, tickArrayStart(lower, pool.spacing)),
      tickArrayUpper: tickArrayPda(m.pool, tickArrayStart(upper, pool.spacing)),
      vault0Mint: pool.mint0,
      vault1Mint: pool.mint1,
      memoProgram: MEMO_PROGRAM,
      ...programs,
    },
  };
}

export async function collectFees(m: Market): Promise<string> {
  const { accounts } = await positionAccounts(m);
  return m.program.methods
    .collectFees()
    .accountsPartial(accounts)
    .remainingAccounts([writable(bitmapPda(m.pool))])
    .preInstructions([cu()])
    .rpc();
}

export async function closePosition(m: Market): Promise<string> {
  const { accounts, amounts } = await positionAccounts(m);
  return m.program.methods
    .closePosition(bn(withSlippage(amounts.amount0)), bn(withSlippage(amounts.amount1)))
    .accountsPartial(accounts)
    .remainingAccounts([writable(bitmapPda(m.pool))])
    .preInstructions([cu()])
    .rpc();
}

/** Весь TOKEN_B → TOKEN_A и sync_vault одной транзакцией: deposit и withdraw снова открыты. */
export async function returnToA(m: Market): Promise<string> {
  const v = vaultAddresses(m);
  const sync = m.program.methods
    .syncVault()
    .accountsPartial({ admin: m.admin, vaultState: v.state, vaultTokenAccount: v.accA, vaultTokenAccountB: v.accB });
  const b = BigInt((await m.connection.getTokenAccountBalance(v.accB, "confirmed")).value.amount);
  if (b === 0n) return sync.rpc();
  const out = await quoteSwap(m, U64_MAX, false);
  const builder = await swapBuilder(m, U64_MAX, withSlippage(out), false);
  return builder.postInstructions([await sync.instruction()]).rpc();
}
