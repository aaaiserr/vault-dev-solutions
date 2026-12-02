// Общая подготовка для всех тестов: свои токены, пул Raydium CLMM с ликвидностью и vault.
// Файлы тестов идут по порядку (01…05) и продолжают один сценарий на одном vault.
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { TOKEN_PROGRAM_ID, createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { DEVNET_PROGRAM_ID, DEV_API_URLS, PoolUtils, Raydium, TxVersion } from "@raydium-io/raydium-sdk-v2";
import Decimal from "decimal.js";
import { assert } from "chai";
import idl from "../app/src/idl/liquidity_vault.json";
import type { LiquidityVault } from "../app/src/idl/liquidity_vault";
import { Ctx, addresses } from "../app/src/lib/vault";

export const UNIT = 1_000_000n; // TOKEN_A: 6 знаков
export const SHARE = 1_000_000_000n; // доля: 9 знаков (на 3 больше)

const env = anchor.AnchorProvider.env();
export const connection = new Connection(env.connection.rpcEndpoint, "confirmed");
export const admin = (env.wallet as anchor.Wallet).payer;

/** Ctx для любого кошелька: так тесты вызывают те же функции, что и сайт. */
export function ctxFor(wallet: Keypair, pool: PublicKey): Ctx {
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(wallet), { commitment: "confirmed" });
  return { program: new Program<LiquidityVault>(idl as any, provider), connection, pool };
}

/** Ожидаем, что вызов упадёт с этой ошибкой (по имени ошибки или по тексту логов). */
export async function expectError(fn: () => Promise<unknown>, code: string) {
  try {
    await fn();
  } catch (e: any) {
    const text = `${e?.error?.errorCode?.code ?? ""} ${e?.message ?? ""} ${(e?.logs ?? e?.transactionLogs ?? []).join(" ")}`;
    assert.include(text, code, `ожидали ${code}, получили: ${text.slice(0, 400)}`);
    return;
  }
  assert.fail(`ожидали ошибку ${code}, но вызов прошёл`);
}

export const tokenBalance = async (account: PublicKey) => {
  const info = await connection.getAccountInfo(account, "confirmed");
  return info ? Buffer.from(info.data).readBigUInt64LE(64) : 0n;
};

async function fund(to: PublicKey, sol: number) {
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: to, lamports: sol * LAMPORTS_PER_SOL }));
  await anchor.web3.sendAndConfirmTransaction(connection, tx, [admin], { commitment: "confirmed" });
}

/** SDK Raydium печатает «simulate tx string» — в выводе тестов этот шум не нужен. */
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
}

export interface World {
  mintA: PublicKey;
  mintB: PublicKey;
  pool: PublicKey;
  otherPool: PublicKey; // пул A / C — для проверки WrongPool
  raydium: Raydium;
  adminCtx: Ctx;
  user: Keypair;
  userCtx: Ctx;
  user2: Keypair;
  user2Ctx: Ctx;
}

let world: Promise<World> | undefined;

/** Создаётся один раз на все файлы тестов. */
export function getWorld(): Promise<World> {
  world ??= (async () => {
    const mints: PublicKey[] = [];
    for (let i = 0; i < 3; i++) {
      const mint = await createMint(connection, admin, admin.publicKey, null, 6);
      const ata = await getOrCreateAssociatedTokenAccount(connection, admin, mint, admin.publicKey);
      await mintTo(connection, admin, mint, ata.address, admin, 1_000_000n * UNIT);
      mints.push(mint);
    }
    const [mintA, mintB, mintC] = mints;

    const raydium = await Raydium.load({
      owner: admin,
      connection,
      cluster: "devnet",
      disableFeatureCheck: true,
      disableLoadToken: true,
      blockhashCommitment: "finalized",
      urlConfigs: DEV_API_URLS,
    });
    const config = (await raydium.api.getClmmConfigs()).find((c) => c.tickSpacing === 60)!;
    const token = (m: PublicKey) => ({ address: m.toBase58(), programId: TOKEN_PROGRAM_ID.toBase58(), decimals: 6 }) as any;
    const createPool = async (m1: PublicKey, m2: PublicKey) => {
      const created = await raydium.clmm.createPool({
        programId: DEVNET_PROGRAM_ID.CLMM_PROGRAM_ID,
        mint1: token(m1),
        mint2: token(m2),
        ammConfig: { ...config, id: new PublicKey(config.id), fundOwner: "", description: "" } as any,
        initialPrice: new Decimal(1),
        txVersion: TxVersion.V0,
      });
      await quiet(() => created.execute({ sendAndConfirm: true }) as Promise<unknown>);
      return new PublicKey(String((created.extInfo as any).address.id));
    };
    const pool = await createPool(mintA, mintB);
    const otherPool = await createPool(mintA, mintC);

    // ликвидность от кошелька admin: ±3540 тиков — те же два tick array, что у позиции vault
    const { poolInfo, poolKeys } = await raydium.clmm.getPoolInfoFromRpc(pool.toBase58());
    const lp = await raydium.clmm.openPositionFromBase({
      poolInfo,
      poolKeys,
      tickLower: -3540,
      tickUpper: 3540,
      base: "MintA",
      baseAmount: new anchor.BN((10_000n * UNIT).toString()),
      otherAmountMax: new anchor.BN((20_000n * UNIT).toString()),
      ownerInfo: { useSOLBalance: false },
      nft2022: true,
      txVersion: TxVersion.V0,
    } as any);
    await quiet(() => lp.execute({ sendAndConfirm: true }) as Promise<unknown>);

    const user = Keypair.generate();
    const user2 = Keypair.generate();
    for (const u of [user, user2]) {
      await fund(u.publicKey, 0.1);
      const ata = await getOrCreateAssociatedTokenAccount(connection, admin, mintA, u.publicKey);
      await mintTo(connection, admin, mintA, ata.address, admin, 1_000n * UNIT);
    }
    const adminCtx = ctxFor(admin, pool);
    // authority платит ренту за аккаунты Raydium при открытии позиции
    await fund(addresses(adminCtx).authority, 0.05);
    return { mintA, mintB, pool, otherPool, raydium, adminCtx, user, userCtx: ctxFor(user, pool), user2, user2Ctx: ctxFor(user2, pool) };
  })();
  return world;
}

/** «Трейдер»: кошелёк admin меняет в пуле туда и обратно — позиции в диапазоне получают комиссии. */
export async function trade(w: World, amount = 500n * UNIT) {
  const swapOnce = async (input: PublicKey, amountIn: anchor.BN) => {
    const { poolInfo, poolKeys, computePoolInfo, tickData } = await w.raydium.clmm.getPoolInfoFromRpc(w.pool.toBase58());
    const out = poolInfo.mintA.address === input.toBase58() ? poolInfo.mintB : poolInfo.mintA;
    const q = PoolUtils.computeAmountOutFormat({
      poolInfo: computePoolInfo,
      tickArrayCache: tickData[w.pool.toBase58()],
      amountIn,
      tokenOut: out,
      slippage: 0.01,
      epochInfo: await w.raydium.fetchEpochInfo(),
    } as any);
    const { execute } = await w.raydium.clmm.swap({
      poolInfo,
      poolKeys,
      inputMint: input.toBase58(),
      amountIn,
      amountOutMin: q.minAmountOut.amount.raw,
      observationId: computePoolInfo.observationId,
      ownerInfo: { useSOLBalance: false },
      remainingAccounts: q.remainingAccounts,
      txVersion: TxVersion.V0,
    });
    await quiet(() => execute({ sendAndConfirm: true }) as Promise<unknown>);
    return q.amountOut.amount.raw as anchor.BN;
  };
  const got = await swapOnce(w.mintA, new anchor.BN(amount.toString()));
  await swapOnce(w.mintB, got);
}
