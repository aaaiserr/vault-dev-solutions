// Кошельки сайта: Phantom (window.phantom.solana) и демо-кошелёк админа (только в `yarn dev`).
import { Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";

type Tx = Transaction | VersionedTransaction;

/** Минимум, который нужен Anchor-провайдеру. */
export interface Wallet {
  name: string;
  publicKey: PublicKey;
  signTransaction<T extends Tx>(tx: T): Promise<T>;
  signAllTransactions<T extends Tx>(txs: T[]): Promise<T[]>;
}

const phantom = () => (window as any).phantom?.solana;
export const hasPhantom = () => !!phantom();

export async function connectPhantom(): Promise<Wallet> {
  const p = phantom();
  if (!p) throw new Error("Phantom не найден — установите расширение https://phantom.com");
  const { publicKey } = await p.connect();
  return {
    name: "Phantom",
    publicKey: new PublicKey(publicKey.toString()),
    signTransaction: (tx) => p.signTransaction(tx),
    signAllTransactions: (txs) => p.signAllTransactions(txs),
  };
}

function fromKeypair(name: string, kp: Keypair): Wallet {
  const sign = <T extends Tx>(tx: T): T => {
    if (tx instanceof VersionedTransaction) tx.sign([kp]);
    else tx.partialSign(kp);
    return tx;
  };
  return { name, publicKey: kp.publicKey, signTransaction: async (tx) => sign(tx), signAllTransactions: async (txs) => txs.map(sign) };
}

/**
 * Демо-кошелёк — админ vault, его создаёт `yarn demo:prepare`. Ключ (только devnet) отдаёт
 * локальный dev-сервер и только этой странице (см. vite.config.mts); в `yarn build` этого нет.
 */
export async function connectDemo(): Promise<Wallet> {
  const res = await fetch("/__demo-wallet");
  if (!res.ok) throw new Error("Демо-кошелька нет — выполните yarn demo:prepare");
  return fromKeypair("Демо-кошелёк", Keypair.fromSecretKey(Uint8Array.from(await res.json())));
}
