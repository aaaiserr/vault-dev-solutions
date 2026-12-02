import { BN } from "@coral-xyz/anchor";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { assert } from "chai";
import { U64_MAX, addresses, deposit, loadView, withdraw } from "../app/src/lib/vault";
import { SHARE, UNIT, World, expectError, getWorld, tokenBalance } from "./fixture";

describe("02 deposit / withdraw — доли vault", () => {
  let w: World;
  const shares = (u: World["user"]) => tokenBalance(getAssociatedTokenAddressSync(addresses(w.userCtx).shareMint, u.publicKey));
  const tokens = (u: World["user"]) => tokenBalance(getAssociatedTokenAddressSync(w.mintA, u.publicKey));

  before(async () => {
    w = await getWorld();
  });

  it("первый депозит: 1000 TOKEN_A → 1000 долей (1:1)", async () => {
    await deposit(w.userCtx, 1000n * UNIT);
    assert.equal(await shares(w.user), 1000n * SHARE);
    assert.equal((await loadView(w.userCtx))!.balanceA, 1000n * UNIT);
  });

  it("второй пользователь: 500 → 500 долей, доли 2/3 и 1/3", async () => {
    await deposit(w.user2Ctx, 500n * UNIT);
    assert.equal(await shares(w.user2), 500n * SHARE);
    assert.equal((await loadView(w.userCtx))!.shareSupply, 1500n * SHARE);
  });

  it("сумма 0 — ошибка ZeroAmount", async () => {
    await expectError(() => deposit(w.userCtx, 0n), "ZeroAmount");
  });

  it("min_shares больше расчётного — ошибка Slippage", async () => {
    const a = addresses(w.userCtx);
    const user = w.user.publicKey;
    await expectError(
      () =>
        w.userCtx.program.methods
          .deposit(new BN((10n * UNIT).toString()), new BN((11n * SHARE).toString()))
          .accountsPartial({
            user,
            vault: a.vault,
            authority: a.authority,
            tokenA: a.tokenA,
            shareMint: a.shareMint,
            userTokenA: getAssociatedTokenAddressSync(w.mintA, user),
            userShares: getAssociatedTokenAddressSync(a.shareMint, user),
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .rpc(),
      "Slippage"
    );
  });

  it("withdraw 200 долей → 200 TOKEN_A", async () => {
    const before = await tokens(w.user2);
    await withdraw(w.user2Ctx, 200n * SHARE);
    assert.equal((await tokens(w.user2)) - before, 200n * UNIT);
    assert.equal(await shares(w.user2), 300n * SHARE);
  });

  it("больше своих долей — ошибка Token Program (не хватает)", async () => {
    await expectError(() => withdraw(w.user2Ctx, 301n * SHARE), "insufficient funds");
  });

  it("withdraw u64::MAX — все свои доли", async () => {
    await withdraw(w.user2Ctx, U64_MAX);
    assert.equal(await shares(w.user2), 0n);
    assert.equal(await tokens(w.user2), 1000n * UNIT, "вернул всё, что внёс");
    const v = (await loadView(w.userCtx))!;
    assert.equal(v.balanceA, 1000n * UNIT);
    assert.equal(v.shareSupply, 1000n * SHARE);
  });
});
