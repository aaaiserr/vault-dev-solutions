/**
 * Неделя 15. Репетиция: весь сценарий демо без браузера, с проверками и временем шагов.
 *   yarn demo:rehearse   (после yarn demo:prepare)
 */
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import BN from "bn.js";
import assert from "assert";
import { closePosition, collectFees, loadMarket, openPosition, returnToA, vaultAddresses, vaultSwap } from "../app/src/lib/clmm";
import { UNIT, connect, demoWallet, fmt, marketFor, readConfig, run, tokens, trade, userAccounts } from "./demo-common";
import { loadAdmin } from "./devnet";

run(async () => {
  const connection = await connect();
  const cfg = readConfig();
  const m = marketFor(connection, demoWallet(), cfg);
  const v = vaultAddresses(m);
  const u = userAccounts(m);
  const state = () => m.program.account.vaultState.fetch(v.state);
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
    assert(text.includes(code), `ожидали ошибку ${code}, получили: ${text.slice(0, 300) || "успех"}`);
  };

  await step("Deposit 1000 TOKEN_A (комиссия 1%)", async () => {
    const feeTokenAccount = getAssociatedTokenAddressSync(m.tokenA, loadAdmin().publicKey);
    await m.program.methods
      .deposit(new BN((1000n * UNIT).toString()))
      .accountsPartial({ ...u.accounts, feeTokenAccount })
      .preInstructions([u.createShares])
      .rpc();
    assert.equal(await tokens(connection, u.accounts.userShareAccount), 990n * UNIT);
  });
  await step("Отказ: swap больше 50% (SwapTooLarge)", () => mustFail(() => vaultSwap(m, 600n * UNIT), "SwapTooLarge"));
  await step("Swap 300 TOKEN_A → TOKEN_B", async () => {
    await vaultSwap(m, 300n * UNIT);
    const b = (await loadMarket(m)).balanceB;
    assert(b > 280n * UNIT && b < 300n * UNIT, `TOKEN_B: ${b}`);
  });
  await step("Отказ: withdraw, пока деньги в рынке (InMarket)", () =>
    mustFail(() => m.program.methods.withdrawAll().accountsPartial(u.accounts).rpc(), "InMarket")
  );
  await step("Open Position: 200 TOKEN_A + TOKEN_B", async () => {
    const before = await loadMarket(m);
    await openPosition(m, 200n * UNIT);
    const after = await loadMarket(m);
    assert(after.position?.inRange, "позиция должна быть в диапазоне");
    // расчёт для экрана совпадает с тем, что реально ушло из vault (до 0.01 токена)
    for (const [shown, spent] of [
      [after.position!.amountA, before.balanceA - after.balanceA],
      [after.position!.amountB, before.balanceB - after.balanceB],
    ]) {
      assert(shown - spent < 10_000n && spent - shown < 10_000n, `показано ${shown}, ушло ${spent}`);
    }
    console.log(`  в позиции: ${fmt(after.position!.amountA)} A + ${fmt(after.position!.amountB)} B`);
  });
  await step("Трейдер торгует в пуле (500 туда и обратно)", () => trade(connection, cfg));
  await step("Collect Fees", async () => {
    await collectFees(m);
    const s = await state();
    assert(s.totalFeesA.gtn(0) && s.totalFeesB.gtn(0), "комиссии должны прийти в обоих токенах");
    console.log(`  собрано всего: ${Number(s.totalFeesA) / 1e6} A, ${Number(s.totalFeesB) / 1e6} B`);
  });
  await step("Close Position", async () => {
    await closePosition(m);
    assert.equal((await loadMarket(m)).position, null);
  });
  await step("Вернуть в TOKEN_A (swap + sync_vault)", async () => {
    await returnToA(m);
    const s = await state();
    assert(!s.inMarket);
    console.log(`  total_tokens: 990 → ${Number(s.totalTokens) / 1e6}`);
  });
  await step("Withdraw всех shares", async () => {
    await m.program.methods.withdrawAll().accountsPartial(u.accounts).rpc();
    assert.equal(await tokens(connection, u.accounts.userShareAccount), 0n);
  });
  console.log(`\nРЕПЕТИЦИЯ ПРОШЛА за ${((Date.now() - started) / 1000).toFixed(0)} с. Перед защитой: yarn demo:prepare`);
});
