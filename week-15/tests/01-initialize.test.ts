import { assert } from "chai";
import { addresses, initialize, loadView } from "../app/src/lib/vault";
import { World, admin, ctxFor, expectError, getWorld } from "./fixture";

describe("01 initialize — создание vault для пула", () => {
  let w: World;
  before(async () => {
    w = await getWorld();
  });

  it("токены не той пары — ошибка WrongMint", async () => {
    // пул A / C, а вторым токеном передаём B
    const ctx = ctxFor(admin, w.otherPool);
    await expectError(() => initialize(ctx, w.mintA, w.mintB), "WrongMint");
  });

  it("vault создан: пул закреплён, админ, пустые балансы", async () => {
    await initialize(w.adminCtx, w.mintA, w.mintB);
    const v = (await loadView(w.adminCtx))!;
    const state = await w.adminCtx.program.account.vault.fetch(addresses(w.adminCtx).vault);
    assert.equal(state.pool.toBase58(), w.pool.toBase58());
    assert.equal(v.admin.toBase58(), admin.publicKey.toBase58());
    assert.equal(v.mintA.toBase58(), w.mintA.toBase58());
    assert.isFalse(v.inMarket);
    assert.isNull(v.position);
    assert.equal(v.balanceA, 0n);
    assert.equal(v.shareSupply, 0n);
  });

  it("второй vault для того же пула — ошибка (адрес PDA уже занят)", async () => {
    await expectError(() => initialize(w.adminCtx, w.mintA, w.mintB), "already in use");
  });
});
