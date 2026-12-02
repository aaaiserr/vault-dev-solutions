/**
 * Неделя 15. Подготовка к демо одной командой: yarn demo:prepare
 *
 * Можно запускать сколько угодно раз: создаёт только то, чего нет, и возвращает vault
 * в исходное состояние (позиция закрыта, TOKEN_B нет, shares выведены, 1000 TOKEN_A на кошельке).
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
import BN from "bn.js";
import Decimal from "decimal.js";
import * as fs from "fs";
import { closePosition, loadMarket, loadPool, returnToA, vaultAddresses } from "../app/src/lib/clmm";
import { CONFIG, UNIT, connect, demoWallet, fmt, loadRaydium, marketFor, quiet, readConfig, run, tokens, userAccounts } from "./demo-common";
import { RPC, loadAdmin } from "./devnet";

const DEMO_TOKENS = 1000n * UNIT;

run(async () => {
  const connection = await connect();
  const admin = loadAdmin();
  const demo = demoWallet(true);
  const sol = async (k: PublicKey) => (await connection.getBalance(k)) / LAMPORTS_PER_SOL;
  const send = (tx: Transaction, signers = [admin]) => sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });

  console.log(`[1/6] Кошельки (${RPC})`);
  console.log(`  основной : ${admin.publicKey.toBase58()} — ${(await sol(admin.publicKey)).toFixed(3)} SOL`);
  if ((await sol(demo.publicKey)) < 0.1) {
    if ((await sol(admin.publicKey)) < 0.35) throw new Error("На основном кошельке меньше 0.35 SOL. Пополните: https://faucet.solana.com");
    await send(new Transaction().add(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: demo.publicKey, lamports: 0.15 * LAMPORTS_PER_SOL })));
  }
  console.log(`  демо     : ${demo.publicKey.toBase58()} — ${(await sol(demo.publicKey)).toFixed(3)} SOL`);

  console.log("[2/6] Токены и пул Raydium CLMM");
  const cfg = readConfig();
  const poolExists = cfg.poolId && (await connection.getAccountInfo(new PublicKey(cfg.poolId)));
  if (!poolExists) {
    // не подменяем молча настроенный пул: скорее всего это ошибка RPC или не тот конфиг
    if (cfg.poolId) throw new Error(`Пул ${cfg.poolId} из конфига не найден в ${RPC}`);
    const mints: PublicKey[] = [];
    for (let i = 0; i < 2; i++) {
      const mint = await createMint(connection, admin, admin.publicKey, null, 6);
      const ata = await getOrCreateAssociatedTokenAccount(connection, admin, mint, admin.publicKey);
      await mintTo(connection, admin, mint, ata.address, admin, 1_000_000n * UNIT);
      mints.push(mint);
    }
    const raydium = await loadRaydium(connection, admin);
    const config = (await raydium.api.getClmmConfigs()).find((c) => c.tickSpacing === 60);
    if (!config) throw new Error("Raydium API не вернул конфиг с tickSpacing 60");
    const token = (m: PublicKey) => ({ address: m.toBase58(), programId: TOKEN_PROGRAM_ID.toBase58(), decimals: 6 }) as any;
    const created = await raydium.clmm.createPool({
      programId: DEVNET_PROGRAM_ID.CLMM_PROGRAM_ID,
      mint1: token(mints[0]),
      mint2: token(mints[1]),
      ammConfig: { ...config, id: new PublicKey(config.id), fundOwner: "", description: "" } as any,
      initialPrice: new Decimal(1),
      txVersion: TxVersion.V0,
    });
    await quiet<unknown>(() => created.execute({ sendAndConfirm: true }));
    Object.assign(cfg, {
      tokenMint: mints[0].toBase58(),
      tokenMintB: mints[1].toBase58(),
      poolId: String((created.extInfo as any).address.id),
    });
  }
  const m = marketFor(connection, demo, cfg);
  const v = vaultAddresses(m);
  Object.assign(cfg, {
    rpcUrl: "https://api.devnet.solana.com",
    programId: m.program.programId.toBase58(),
    tokenSymbol: "TOKEN_A",
    admin: demo.publicKey.toBase58(),
  });
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + "\n");
  console.log(`  пул ${cfg.poolId}`);

  console.log("[3/6] Ликвидность в пуле");
  if ((await loadPool(connection, m.pool)).liquidity === 0n) {
    const raydium = await loadRaydium(connection, admin);
    const { poolInfo, poolKeys } = await raydium.clmm.getPoolInfoFromRpc(cfg.poolId);
    // тики ±3540 — те же два tick array, что и у позиции vault: рента за них платится один раз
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
    await quiet<unknown>(() => lp.execute({ sendAndConfirm: true }));
  }
  console.log("  есть");

  console.log("[4/6] Vault и карточка");
  const state = await m.program.account.vaultState.fetchNullable(v.state);
  if (!state) {
    await m.program.methods
      .initializeVault()
      .accountsPartial({
        vaultState: v.state,
        vaultTokenAccount: v.accA,
        shareMint: v.shareMint,
        tokenMint: m.tokenA,
        feeTokenAccount: getAssociatedTokenAddressSync(m.tokenA, admin.publicKey), // комиссия 1% — основному кошельку
        admin: demo.publicKey,
      })
      .rpc();
  } else if (!state.admin.equals(demo.publicKey)) {
    throw new Error(`Админ vault — ${state.admin.toBase58()}, а демо-кошелёк другой. Нужен исходный файл ключа.`);
  }
  if (!state || state.tokenMintB.equals(PublicKey.default)) {
    await m.program.methods
      .addPairToken()
      .accountsPartial({ admin: demo.publicKey, vaultState: v.state, tokenMintB: m.tokenB, vaultTokenAccountB: v.accB })
      .rpc();
  }
  const u = userAccounts(m);
  if (!(await connection.getAccountInfo(u.accounts.userCard))) {
    await m.program.methods
      .createUserCard()
      .accountsPartial({ vaultState: v.state, userCard: u.accounts.userCard, user: demo.publicKey })
      .rpc();
  }
  console.log(`  vault ${v.state.toBase58()}`);

  console.log("[5/6] Возврат в исходное состояние");
  let s = await m.program.account.vaultState.fetch(v.state);
  if (!s.positionNftMint.equals(PublicKey.default)) {
    await closePosition(m);
    console.log("  позиция закрыта");
  }
  if (s.inMarket || (await tokens(connection, v.accB)) > 0n) {
    await returnToA(m);
    console.log("  TOKEN_B обменян обратно, sync_vault");
  }
  if (s.paused) await m.program.methods.setPaused(false).accountsPartial({ admin: demo.publicKey, vaultState: v.state }).rpc();
  if ((await tokens(connection, u.accounts.userShareAccount)) > 0n) {
    await m.program.methods.withdrawAll().accountsPartial(u.accounts).rpc();
    console.log("  shares выведены");
  }
  // после прибыли или убытка в карточке остаётся «внесено ≠ 0» — пересоздаём, чтобы демо начиналось с нуля
  const card = await m.program.account.userCard.fetch(u.accounts.userCard);
  if (card.shares.isZero() && !card.deposited.isZero()) {
    const cardAccounts = { vaultState: v.state, userCard: u.accounts.userCard, user: demo.publicKey };
    await m.program.methods.closeUserCard().accountsPartial(cardAccounts).rpc();
    await m.program.methods.createUserCard().accountsPartial(cardAccounts).rpc();
    console.log("  карточка пересоздана");
  }

  console.log("[6/6] Токены демо-кошелька");
  const have = await tokens(connection, u.accounts.userTokenAccount);
  if (have < DEMO_TOKENS) {
    await send(
      new Transaction().add(
        createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, u.accounts.userTokenAccount, demo.publicKey, m.tokenA),
        createMintToInstruction(m.tokenA, u.accounts.userTokenAccount, admin.publicKey, DEMO_TOKENS - have)
      )
    );
  }

  s = await m.program.account.vaultState.fetch(v.state);
  const view = await loadMarket(m);
  if (s.inMarket || view.position || view.balanceB > 0n) throw new Error("Vault не вернулся в исходное состояние");
  console.log(`\nГОТОВО К ДЕМО: на кошельке ${fmt(await tokens(connection, u.accounts.userTokenAccount))} TOKEN_A, цена пула ${view.price.toFixed(4)}`);
  console.log(`Осталось SOL: основной ${(await sol(admin.publicKey)).toFixed(3)}, демо ${(await sol(demo.publicKey)).toFixed(3)}`);
});
