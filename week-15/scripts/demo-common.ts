// Неделя 15. Общее для demo:prepare, demo:trade и demo:rehearse.
import { AnchorProvider, Program, Wallet } from "@coral-xyz/anchor";
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { DEV_API_URLS, PoolUtils, Raydium, TxVersion } from "@raydium-io/raydium-sdk-v2";
import BN from "bn.js";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import idl from "../app/src/idl/simple_vault.json";
import type { SimpleVault } from "../app/src/idl/simple_vault";
import { Market, vaultAddresses } from "../app/src/lib/clmm";
import { RPC, loadAdmin } from "./devnet";

export const UNIT = 1_000_000n; // 6 decimals
export const fmt = (x: bigint) => (Number(x) / 1e6).toFixed(2);

// Ключ демо-кошелька лежит ВНЕ репозитория: в git он попасть не может
export const DEMO_KEY = process.env.DEMO_KEY ?? path.join(os.homedir(), ".config", "solana", "liquidity-vault-demo.json");
export const CONFIG = process.env.DEMO_CONFIG ?? path.join(__dirname, "..", "app", "src", "vault-config.json");

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

export async function connect(): Promise<Connection> {
  const connection = new Connection(RPC, "confirmed");
  // локальный валидатор разрешён только для тестов; mainnet не пройдёт никогда
  const local = ["127.0.0.1", "localhost"].includes(new URL(RPC).hostname);
  if (!local && (await connection.getGenesisHash()) !== DEVNET_GENESIS) throw new Error(`${RPC} — это не devnet`);
  return connection;
}

export function demoWallet(create = false): Keypair {
  if (!fs.existsSync(DEMO_KEY)) {
    if (!create) throw new Error("Демо-кошелька нет. Сначала yarn demo:prepare");
    fs.mkdirSync(path.dirname(DEMO_KEY), { recursive: true });
    fs.writeFileSync(DEMO_KEY, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(DEMO_KEY, "utf8"))));
}

export const readConfig = (): any => (fs.existsSync(CONFIG) ? JSON.parse(fs.readFileSync(CONFIG, "utf8")) : {});

export function marketFor(connection: Connection, wallet: Keypair, cfg: any): Market {
  const provider = new AnchorProvider(connection, new Wallet(wallet), { commitment: "confirmed", preflightCommitment: "confirmed" });
  return {
    program: new Program<SimpleVault>(idl as any, provider),
    connection,
    admin: wallet.publicKey,
    pool: new PublicKey(cfg.poolId),
    tokenA: new PublicKey(cfg.tokenMint),
    tokenB: new PublicKey(cfg.tokenMintB),
  };
}

/** Аккаунты карточки и токенов пользователя для deposit / withdraw. */
export function userAccounts(m: Market) {
  const v = vaultAddresses(m);
  const userCard = PublicKey.findProgramAddressSync(
    [Buffer.from("user_card"), v.state.toBuffer(), m.admin.toBuffer()],
    m.program.programId
  )[0];
  const userShareAccount = getAssociatedTokenAddressSync(v.shareMint, m.admin);
  return {
    createShares: createAssociatedTokenAccountIdempotentInstruction(m.admin, userShareAccount, m.admin, v.shareMint),
    accounts: {
      vaultState: v.state,
      userCard,
      vaultTokenAccount: v.accA,
      shareMint: v.shareMint,
      userTokenAccount: getAssociatedTokenAddressSync(m.tokenA, m.admin),
      userShareAccount,
      user: m.admin,
      tokenProgram: TOKEN_PROGRAM_ID,
    },
  };
}

/** Баланс токен-аккаунта; 0 — только если аккаунта нет. Ошибки RPC не прячем. */
export async function tokens(connection: Connection, account: PublicKey): Promise<bigint> {
  const info = await connection.getAccountInfo(account, "confirmed");
  return info ? Buffer.from(info.data).readBigUInt64LE(64) : 0n;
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

/** SDK печатает «simulate tx string» — в демо этот шум не нужен. */
export async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
}

/** «Трейдер»: основной кошелёк меняет токены в пуле туда и обратно, позиция vault зарабатывает комиссии. */
export async function trade(connection: Connection, cfg: any, amount = 500n * UNIT) {
  const raydium = await loadRaydium(connection, loadAdmin());
  const swap = async (input: string, amountIn: BN): Promise<BN> => {
    const { poolInfo, poolKeys, computePoolInfo, tickData } = await raydium.clmm.getPoolInfoFromRpc(cfg.poolId);
    const out = poolInfo.mintA.address === input ? poolInfo.mintB : poolInfo.mintA;
    const q = PoolUtils.computeAmountOutFormat({
      poolInfo: computePoolInfo,
      tickArrayCache: tickData[cfg.poolId],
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
    await execute({ sendAndConfirm: true });
    return q.amountOut.amount.raw;
  };
  await quiet(async () => {
    const got = await swap(cfg.tokenMint, new BN(amount.toString()));
    await swap(cfg.tokenMintB, got);
  });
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
