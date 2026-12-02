/**
 * Подготовка к демо одной командой: yarn demo:prepare
 *
 * Можно запускать сколько угодно раз: создаёт только то, чего нет, и возвращает vault
 * в исходное состояние — позиции нет, TOKEN_B нет, доли выведены, у демо-кошелька 1000 TOKEN_A.
 */
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMint,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { DEVNET_PROGRAM_ID, TxVersion } from "@raydium-io/raydium-sdk-v2";
import { BN } from "@coral-xyz/anchor";
import Decimal from "decimal.js";
import { U64_MAX, addresses, closePosition, initialize, loadPool, loadView, settle, withdraw } from "../app/src/lib/vault";
import { RPC, UNIT, adminWallet, connect, ctxFor, demoWallet, fmt, loadRaydium, quiet, readConfig, run, writeConfig } from "./common";

const DEMO_TOKENS = 1000n * UNIT;

run(async () => {
  const connection = await connect();
  const admin = adminWallet();
  const demo = demoWallet(true);
  const sol = async (k: PublicKey) => (await connection.getBalance(k, "confirmed")) / LAMPORTS_PER_SOL;
  const pay = (to: PublicKey, amount: number) =>
    sendAndConfirmTransaction(
      connection,
      new Transaction().add(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: to, lamports: Math.round(amount * LAMPORTS_PER_SOL) })),
      [admin],
      { commitment: "confirmed" }
    );

  console.log(`[1/6] Кошельки (${RPC})`);
  if ((await sol(admin.publicKey)) < 0.3) throw new Error("На основном кошельке меньше 0.3 SOL — пополните на https://faucet.solana.com");
  if ((await sol(demo.publicKey)) < 0.05) await pay(demo.publicKey, 0.1);
  console.log(`  основной ${admin.publicKey.toBase58()} — ${(await sol(admin.publicKey)).toFixed(3)} SOL`);
  console.log(`  демо     ${demo.publicKey.toBase58()} — ${(await sol(demo.publicKey)).toFixed(3)} SOL`);

  console.log("[2/6] Пул Raydium CLMM");
  const cfg = readConfig();
  if (!cfg.pool || !(await connection.getAccountInfo(new PublicKey(cfg.pool)))) {
    // не подменяем молча пул из конфига: скорее всего, не та сеть или RPC
    if (cfg.pool) throw new Error(`Пул ${cfg.pool} из конфига не найден в ${RPC}`);
    const mints: PublicKey[] = [];
    for (let i = 0; i < 2; i++) {
      const mint = await createMint(connection, admin, admin.publicKey, null, 6);
      const ata = await getOrCreateAssociatedTokenAccount(connection, admin, mint, admin.publicKey);
      await mintTo(connection, admin, mint, ata.address, admin, 1_000_000n * UNIT);
      mints.push(mint);
    }
    const raydium = await loadRaydium(connection, admin);
    const ammConfig = (await raydium.api.getClmmConfigs()).find((c) => c.tickSpacing === 60);
    if (!ammConfig) throw new Error("Raydium API не вернул конфиг с шагом тика 60");
    const token = (m: PublicKey) => ({ address: m.toBase58(), programId: TOKEN_PROGRAM_ID.toBase58(), decimals: 6 }) as any;
    const created = await raydium.clmm.createPool({
      programId: DEVNET_PROGRAM_ID.CLMM_PROGRAM_ID,
      mint1: token(mints[0]),
      mint2: token(mints[1]),
      ammConfig: { ...ammConfig, id: new PublicKey(ammConfig.id), fundOwner: "", description: "" } as any,
      initialPrice: new Decimal(1),
      txVersion: TxVersion.V0,
    });
    await quiet(() => created.execute({ sendAndConfirm: true }) as Promise<unknown>);
    Object.assign(cfg, { pool: String((created.extInfo as any).address.id), mintA: mints[0].toBase58(), mintB: mints[1].toBase58() });
  }
  const pool = new PublicKey(cfg.pool!);
  const [mintA, mintB] = [new PublicKey(cfg.mintA!), new PublicKey(cfg.mintB!)];
  const c = ctxFor(connection, demo, pool);
  const a = addresses(c);
  writeConfig({
    rpcUrl: "https://api.devnet.solana.com",
    programId: c.program.programId.toBase58(),
    pool: pool.toBase58(),
    mintA: mintA.toBase58(),
    mintB: mintB.toBase58(),
    admin: demo.publicKey.toBase58(),
  });
  console.log(`  ${pool.toBase58()}`);

  console.log("[3/6] Ликвидность в пуле");
  if ((await loadPool(connection, pool)).liquidity === 0n) {
    const raydium = await loadRaydium(connection, admin);
    const { poolInfo, poolKeys } = await raydium.clmm.getPoolInfoFromRpc(pool.toBase58());
    // ±3540 тиков — те же два tick array, что у позиции vault: рента за них платится один раз
    const lp = await raydium.clmm.openPositionFromBase({
      poolInfo,
      poolKeys,
      tickLower: -3540,
      tickUpper: 3540,
      base: "MintA",
      baseAmount: new BN((10_000n * UNIT).toString()),
      otherAmountMax: new BN((20_000n * UNIT).toString()),
      ownerInfo: { useSOLBalance: false },
      nft2022: true,
      txVersion: TxVersion.V0,
    } as any);
    await quiet(() => lp.execute({ sendAndConfirm: true }) as Promise<unknown>);
  }
  console.log("  есть");

  console.log("[4/6] Vault");
  let view = await loadView(c);
  if (!view) {
    await initialize(c, mintA, mintB);
    view = (await loadView(c))!;
  } else if (!view.admin.equals(demo.publicKey)) {
    throw new Error(`Админ vault — ${view.admin.toBase58()}, а не демо-кошелёк. Нужен исходный файл ключа ${demo.publicKey.toBase58()}`);
  }
  // authority платит ренту за аккаунты позиции Raydium (возвращается при закрытии)
  if ((await sol(a.authority)) < 0.03) await pay(a.authority, 0.05);
  console.log(`  ${a.vault.toBase58()}`);

  console.log("[5/6] Возврат в исходное состояние");
  if (view.position) {
    await closePosition(c);
    console.log("  позиция закрыта");
  }
  view = (await loadView(c))!;
  if (view.inMarket || view.balanceB > 0n) {
    await settle(c);
    console.log("  TOKEN_B обменян обратно, settle");
  }
  const myShares = getAssociatedTokenAddressSync(a.shareMint, demo.publicKey);
  if ((await connection.getAccountInfo(myShares)) && (await connection.getTokenAccountBalance(myShares)).value.amount !== "0") {
    await withdraw(c, U64_MAX);
    console.log("  доли выведены");
  }

  console.log("[6/6] TOKEN_A демо-кошелька");
  const ata = getAssociatedTokenAddressSync(mintA, demo.publicKey);
  const have = (await connection.getAccountInfo(ata)) ? BigInt((await connection.getTokenAccountBalance(ata)).value.amount) : 0n;
  if (have < DEMO_TOKENS) {
    await sendAndConfirmTransaction(
      connection,
      new Transaction().add(
        createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata, demo.publicKey, mintA),
        createMintToInstruction(mintA, ata, admin.publicKey, DEMO_TOKENS - have)
      ),
      [admin],
      { commitment: "confirmed" }
    );
  }

  view = (await loadView(c))!;
  if (view.inMarket || view.position || view.balanceB > 0n) throw new Error("Vault не вернулся в исходное состояние");
  console.log(`\nГОТОВО К ДЕМО: у демо-кошелька 1000 TOKEN_A, цена пула ${view.price.toFixed(4)}, в vault ${fmt(view.balanceA)} A`);
  console.log(`SOL: основной ${(await sol(admin.publicKey)).toFixed(3)}, демо ${(await sol(demo.publicKey)).toFixed(3)}`);
});
