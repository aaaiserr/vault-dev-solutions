import { BN } from "@coral-xyz/anchor";
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { assert } from "chai";
import { CLMM_PROGRAM, U64_MAX, addresses, deposit, loadPool, loadView, quoteSwap, settle, swap, withdraw } from "../app/src/lib/vault";
import { UNIT, World, expectError, getWorld } from "./fixture";

describe("03 swap — обмен через Raydium CLMM", () => {
  let w: World;
  before(async () => {
    w = await getWorld();
  });

  /** swap с подменёнными аккаунтами — чтобы проверить, что их отклоняет сам контракт */
  async function rawSwap(overrides: Record<string, PublicKey>) {
    const a = addresses(w.adminCtx);
    const pool = await loadPool(w.adminCtx.connection, w.pool);
    const aIs0 = pool.mint0.equals(w.mintA);
    return w.adminCtx.program.methods
      .swap(new BN((10n * UNIT).toString()), new BN(0), true)
      .accountsPartial({
        admin: w.adminCtx.program.provider.publicKey!,
        vault: a.vault,
        authority: a.authority,
        tokenA: a.tokenA,
        tokenB: a.tokenB,
        pool: w.pool,
        ammConfig: pool.config,
        poolVaultA: aIs0 ? pool.vault0 : pool.vault1,
        poolVaultB: aIs0 ? pool.vault1 : pool.vault0,
        observation: pool.observation,
        mintA: w.mintA,
        mintB: w.mintB,
        clmmProgram: CLMM_PROGRAM,
        tokenProgram: TOKEN_PROGRAM_ID,
        tokenProgram2022: TOKEN_2022_PROGRAM_ID,
        memoProgram: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
        ...overrides,
      })
      .rpc();
  }

  it("не админ — ошибка Unauthorized", async () => {
    await expectError(() => swap(w.userCtx, 10n * UNIT), "Unauthorized");
  });

  it("чужой пул вместо закреплённого за vault — ошибка WrongPool", async () => {
    await expectError(() => rawSwap({ pool: w.otherPool }), "WrongPool");
  });

  it("хранилища пула перепутаны — ошибка WrongPool", async () => {
    const pool = await loadPool(w.adminCtx.connection, w.pool);
    const aIs0 = pool.mint0.equals(w.mintA);
    await expectError(
      () => rawSwap({ poolVaultA: aIs0 ? pool.vault1 : pool.vault0, poolVaultB: aIs0 ? pool.vault0 : pool.vault1 }),
      "WrongPool"
    );
  });

  it("swap 300 TOKEN_A → TOKEN_B: защита 1%, vault «в рынке»", async () => {
    const quote = await quoteSwap(w.adminCtx, 300n * UNIT, true);
    await swap(w.adminCtx, 300n * UNIT);
    const v = (await loadView(w.adminCtx))!;
    assert.equal(v.balanceA, 700n * UNIT);
    assert.equal(v.balanceB, quote, "пришло ровно столько, сколько показала симуляция");
    assert.isTrue(v.balanceB > 290n * UNIT && v.balanceB < 300n * UNIT, `TOKEN_B: ${v.balanceB}`);
    assert.isTrue(v.inMarket);
  });

  it("пока деньги в рынке: deposit и withdraw — ошибка InMarket", async () => {
    await expectError(() => deposit(w.userCtx, 10n * UNIT), "InMarket");
    await expectError(() => withdraw(w.userCtx, U64_MAX), "InMarket");
  });

  it("settle без обмена TOKEN_B обратно — ошибка TokenBRemaining", async () => {
    const a = addresses(w.adminCtx);
    await expectError(
      () =>
        w.adminCtx.program.methods
          .settle()
          .accountsPartial({ admin: w.adminCtx.program.provider.publicKey!, vault: a.vault, tokenB: a.tokenB })
          .rpc(),
      "TokenBRemaining"
    );
  });

  it("settle не админом — ошибка Unauthorized", async () => {
    await expectError(() => settle(w.userCtx), "Unauthorized");
  });
});
