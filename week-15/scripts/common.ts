// Общее для скриптов демо: сеть, кошельки, конфиг сайта, «трейдер».
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { DEV_API_URLS, PoolUtils, Raydium, TxVersion } from "@raydium-io/raydium-sdk-v2";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import idl from "../app/src/idl/liquidity_vault.json";
import type { LiquidityVault } from "../app/src/idl/liquidity_vault";
import type { Ctx } from "../app/src/lib/vault";

export const UNIT = 1_000_000n; // 6 decimals
export const fmt = (x: bigint) => (Number(x) / 1e6).toFixed(2);

export const RPC = process.env.DEVNET_RPC ?? "https://api.devnet.solana.com";
const home = (...p: string[]) => path.join(os.homedir(), ...p);
/** Основной кошелёк: платит за подготовку и печатает тестовые токены */
export const ADMIN_KEY = (process.env.ANCHOR_WALLET ?? home(".config", "solana", "id.json")).replace(/^~/, os.homedir());
/** Демо-кошелёк (админ vault на сайте). Лежит ВНЕ репозитория — в git попасть не может */
export const DEMO_KEY = process.env.DEMO_KEY ?? home(".config", "solana", "liquidity-vault-demo.json");
/** Адреса для сайта */
export const CONFIG = process.env.DEMO_CONFIG ?? path.join(__dirname, "..", "app", "src", "config.json");

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

/** Только devnet или локальный валидатор (для тестов). Mainnet не пройдёт. */
export async function connect(): Promise<Connection> {
  const connection = new Connection(RPC, "confirmed");
  const local = ["127.0.0.1", "localhost"].includes(new URL(RPC).hostname);
  if (!local && (await connection.getGenesisHash()) !== DEVNET_GENESIS) throw new Error(`${RPC} — это не devnet`);
  return connection;
}

const readKey = (file: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
export const adminWallet = () => readKey(ADMIN_KEY);

export function demoWallet(create = false): Keypair {
  if (!fs.existsSync(DEMO_KEY)) {
    if (!create) throw new Error("Демо-кошелька нет — сначала yarn demo:prepare");
    fs.mkdirSync(path.dirname(DEMO_KEY), { recursive: true });
    fs.writeFileSync(DEMO_KEY, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  }
  return readKey(DEMO_KEY);
}

export interface Config {
  rpcUrl: string;
  programId: string;
  pool: string;
  mintA: string;
  mintB: string;
  admin: string;
}

export const readConfig = (): Partial<Config> => (fs.existsSync(CONFIG) ? JSON.parse(fs.readFileSync(CONFIG, "utf8")) : {});
export const writeConfig = (c: Config) => fs.writeFileSync(CONFIG, JSON.stringify(c, null, 2) + "\n");

export function ctxFor(connection: Connection, wallet: Keypair, pool: PublicKey): Ctx {
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(wallet), { commitment: "confirmed" });
  return { program: new Program<LiquidityVault>(idl as any, provider), connection, pool };
}

export const loadRaydium = (connection: Connection, owner: Keypair) =>
  Raydium.load({
    owner,
    connection,
    cluster: "devnet",
    disableFeatureCheck: true,
    disableLoadToken: true,
    blockhashCommitment: "finalized",
    urlConfigs: DEV_API_URLS,
  });

/** SDK Raydium печатает «simulate tx string» — в выводе этот шум не нужен. */
export async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
}

/** «Трейдер»: основной кошелёк меняет `amount` TOKEN_A в пуле и обратно — позиция vault получает комиссии. */
export async function trade(connection: Connection, cfg: Partial<Config>, amount = 500n * UNIT) {
  const raydium = await loadRaydium(connection, adminWallet());
  const swapOnce = async (input: string, amountIn: anchor.BN) => {
    const { poolInfo, poolKeys, computePoolInfo, tickData } = await raydium.clmm.getPoolInfoFromRpc(cfg.pool!);
    const out = poolInfo.mintA.address === input ? poolInfo.mintB : poolInfo.mintA;
    const q = PoolUtils.computeAmountOutFormat({
      poolInfo: computePoolInfo,
      tickArrayCache: tickData[cfg.pool!],
      amountIn,
      tokenOut: out,
      slippage: 0.01,
      epochInfo: await raydium.fetchEpochInfo(),
    } as any);
    const { execute } = await raydium.clmm.swap({
      poolInfo,
      poolKeys,
      inputMint: input,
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
  const got = await swapOnce(cfg.mintA!, new anchor.BN(amount.toString()));
  await swapOnce(cfg.mintB!, got);
}

export function run(main: () => Promise<void>) {
  main().then(
    () => process.exit(0),
    (e) => {
      console.error("\nОШИБКА:", e?.message || e?.name || e);
      if (e?.logs) console.error(e.logs.slice(-8).join("\n"));
      process.exit(1);
    }
  );
}
