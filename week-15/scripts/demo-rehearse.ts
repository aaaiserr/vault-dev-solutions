/**
 * Репетиция: весь сценарий демо без браузера — тот же код, что на сайте, с проверками и временем шагов.
 *   yarn demo:rehearse    (после yarn demo:prepare; потом снова yarn demo:prepare)
 */
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import assert from "assert";
import { U64_MAX, addresses, closePosition, collectFees, deposit, loadView, openPosition, settle, swap, withdraw } from "../app/src/lib/vault";
import { UNIT, connect, ctxFor, demoWallet, fmt, readConfig, run, trade } from "./common";

run(async () => {
  const connection = await connect();
  const cfg = readConfig();
  const demo = demoWallet();
  const c = ctxFor(connection, demo, new PublicKey(cfg.pool!));
  const view = async () => (await loadView(c))!;
  const shares = getAssociatedTokenAddressSync(addresses(c).shareMint, demo.publicKey);
  const started = Date.now();
  const step = async (name: string, fn: () => Promise<unknown>) => {
    const t = Date.now();
    await fn();
    console.log(`✔ ${name} — ${((Date.now() - t) / 1000).toFixed(1)} с`);
  };
  const mustFail = async (fn: () => Promise<unknown>, code: string) => {
    let text = "";
    try {
      await fn();
    } catch (e: any) {
      text = `${e?.error?.errorCode?.code ?? ""} ${e?.message ?? ""} ${(e?.logs ?? []).join(" ")}`;
    }
    assert(text.includes(code), `ожидали ${code}, получили: ${text.slice(0, 300) || "успех"}`);
  };

  await step("Deposit 1000 TOKEN_A", async () => {
    await deposit(c, 1000n * UNIT);
    const got = BigInt((await connection.getTokenAccountBalance(shares)).value.amount);
    // у долей 9 знаков: 1000 TOKEN_A ≈ 1000 долей (в почти пустом vault может лежать «пыль» после прошлых прогонов)
    assert(got > 999n * UNIT * 1000n && got <= 1000n * UNIT * 1000n, `долей: ${got}`);
  });
  await step("Swap 300 TOKEN_A → TOKEN_B", async () => {
    await swap(c, 300n * UNIT);
    const v = await view();
    assert(v.inMarket && v.balanceB > 290n * UNIT, `TOKEN_B: ${v.balanceB}`);
  });
  await step("Отказ: withdraw, пока деньги в рынке (InMarket)", () => mustFail(() => withdraw(c, U64_MAX), "InMarket"));
  await step("Open Position: 200 TOKEN_A + TOKEN_B", async () => {
    await openPosition(c, 200n * UNIT);
    const p = (await view()).position;
    assert(p?.inRange, "позиция должна быть в диапазоне");
    console.log(`  в позиции ${fmt(p!.amountA)} A + ${fmt(p!.amountB)} B, диапазон ${p!.priceLower.toFixed(3)}–${p!.priceUpper.toFixed(3)}`);
  });
  await step("Трейдер торгует в пуле", () => trade(connection, cfg));
  await step("Collect Fees", async () => {
    const before = await view();
    await collectFees(c);
    const v = await view();
    assert(v.feesA > before.feesA && v.feesB > before.feesB, "комиссии должны прийти в обоих токенах");
    console.log(`  +${Number(v.feesA - before.feesA) / 1e6} A, +${Number(v.feesB - before.feesB) / 1e6} B`);
  });
  await step("Close Position", async () => {
    await closePosition(c);
    assert.equal((await view()).position, null);
  });
  await step("Settle: TOKEN_B → TOKEN_A", async () => {
    await settle(c);
    const v = await view();
    assert(!v.inMarket && v.balanceB === 0n);
    console.log(`  в vault ${fmt(v.balanceA)} TOKEN_A`);
  });
  await step("Withdraw всех долей", async () => {
    await withdraw(c, U64_MAX);
    assert.equal((await connection.getTokenAccountBalance(shares)).value.amount, "0");
  });
  console.log(`\nРЕПЕТИЦИЯ ПРОШЛА за ${((Date.now() - started) / 1000).toFixed(0)} с. Перед защитой: yarn demo:prepare`);
});
