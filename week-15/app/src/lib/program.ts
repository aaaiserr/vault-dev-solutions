// Подключение сайта к программе. Адреса — из config.json (его пишет `yarn demo:prepare`).
import { AnchorProvider, Program } from "@coral-xyz/anchor";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import cfg from "../config.json";
import idl from "../idl/liquidity_vault.json";
import type { LiquidityVault } from "../idl/liquidity_vault";
import { addresses, type Ctx } from "./vault";
import type { Wallet } from "./wallet";

export const RPC_URL: string = import.meta.env.VITE_RPC_URL || cfg.rpcUrl;
export const POOL = new PublicKey(cfg.pool);
export const MINT_A = new PublicKey(cfg.mintA);
export const connection = new Connection(RPC_URL, "confirmed");
export const explorer = (kind: "tx" | "address", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;

// для чтения подпись не нужна — «кошелёк», который отказывается подписывать
const readOnly: Wallet = {
  name: "",
  publicKey: Keypair.generate().publicKey,
  signTransaction: () => Promise.reject(new Error("Подключите кошелёк")),
  signAllTransactions: () => Promise.reject(new Error("Подключите кошелёк")),
};

export function ctxOf(wallet: Wallet | null): Ctx {
  const provider = new AnchorProvider(connection, wallet ?? readOnly, { commitment: "confirmed" });
  return { program: new Program<LiquidityVault>(idl as LiquidityVault, provider), connection, pool: POOL };
}

/** Балансы пользователя: SOL, TOKEN_A и доли на его кошельке. */
export async function loadUser(owner: PublicKey) {
  const share = addresses(ctxOf(null)).shareMint;
  const [sol, a, s] = await connection.getMultipleAccountsInfo([
    owner,
    getAssociatedTokenAddressSync(MINT_A, owner),
    getAssociatedTokenAddressSync(share, owner),
  ]);
  const amount = (i: typeof a) => (i ? Buffer.from(i.data).readBigUInt64LE(64) : 0n);
  return { sol: (sol?.lamports ?? 0) / 1e9, tokens: amount(a), shares: amount(s) };
}
