import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { assert } from "chai";
import { U64_MAX, addresses, deposit, loadView, settle, withdraw } from "../app/src/lib/vault";
import { UNIT, World, expectError, getWorld, tokenBalance } from "./fixture";

describe("05 settle и выход пользователя", () => {
  let w: World;
  before(async () => {
    w = await getWorld();
  });

  it("settle: весь TOKEN_B → TOKEN_A и settle одной транзакцией", async () => {
    await settle(w.adminCtx);
    const v = (await loadView(w.adminCtx))!;
    assert.equal(v.balanceB, 0n);
    assert.isFalse(v.inMarket);
    console.log(`      vault: 1000 → ${Number(v.balanceA) / 1e6} TOKEN_A (комиссии минус проскальзывание)`);
  });

  it("deposit снова работает и учитывает новую цену доли", async () => {
    const v = (await loadView(w.adminCtx))!;
    const shares = getAssociatedTokenAddressSync(addresses(w.user2Ctx).shareMint, w.user2.publicKey);
    await deposit(w.user2Ctx, 100n * UNIT);
    const got = await tokenBalance(shares);
    // цена доли = активы / доли; доли изменились обратно пропорционально
    const expected = (100n * UNIT * (v.shareSupply + 1_000n)) / (v.balanceA + 1n);
    assert.equal(got, expected);
  });

  it("каждый выводит все доли — даже после убытка хватает на всех, vault пуст", async () => {
    await withdraw(w.userCtx, U64_MAX);
    await withdraw(w.user2Ctx, U64_MAX);
    const v = (await loadView(w.adminCtx))!;
    assert.equal(v.shareSupply, 0n);
    assert.isTrue(v.balanceA < 10n, `в vault осталось ${v.balanceA} (округление)`);
  });

  it("withdraw без долей — ошибка ZeroAmount", async () => {
    await expectError(() => withdraw(w.userCtx, U64_MAX), "ZeroAmount");
  });
});
