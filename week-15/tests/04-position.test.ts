import { TOKEN_2022_PROGRAM_ID, getAccount, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { assert } from "chai";
import { addresses, closePosition, collectFees, loadView, openPosition, settle } from "../app/src/lib/vault";
import { UNIT, World, connection, expectError, getWorld, trade } from "./fixture";

describe("04 позиция — open / collect fees / close", () => {
  let w: World;
  before(async () => {
    w = await getWorld();
  });

  it("не админ — ошибка Unauthorized", async () => {
    await expectError(() => openPosition(w.userCtx, 100n * UNIT), "Unauthorized");
  });

  it("open position: 200 TOKEN_A + TOKEN_B в диапазоне 0.80–1.25", async () => {
    const before = (await loadView(w.adminCtx))!;
    await openPosition(w.adminCtx, 200n * UNIT);
    const v = (await loadView(w.adminCtx))!;
    const p = v.position!;
    assert.isTrue(p.inRange);
    assert.closeTo(p.priceLower, 0.8, 0.01);
    assert.closeTo(p.priceUpper, 1.25, 0.01);
    // расчёт для экрана совпадает с тем, что ушло с vault (до 0.01 токена)
    const spentA = before.balanceA - v.balanceA;
    const spentB = before.balanceB - v.balanceB;
    assert.isTrue(spentA <= 200n * UNIT && spentA > 199n * UNIT, `A: ${spentA}`);
    for (const [shown, spent] of [[p.amountA, spentA], [p.amountB, spentB]]) {
      assert.isTrue(shown - spent < 10_000n && spent - shown < 10_000n, `показано ${shown}, ушло ${spent}`);
    }
    // NFT позиции у authority vault, а не у админа
    const nftAcc = await getAccount(
      connection,
      getAssociatedTokenAddressSync(p.nft, addresses(w.adminCtx).authority, true, TOKEN_2022_PROGRAM_ID),
      "confirmed",
      TOKEN_2022_PROGRAM_ID
    );
    assert.equal(nftAcc.amount, 1n);
  });

  it("вторая позиция — ошибка PositionAlreadyOpen", async () => {
    await expectError(() => openPosition(w.adminCtx, 10n * UNIT), "PositionAlreadyOpen");
  });

  it("settle при открытой позиции — ошибка PositionStillOpen", async () => {
    await expectError(() => settle(w.adminCtx), "PositionStillOpen");
  });

  it("collect fees: после торговли комиссии пришли и посчитаны в fees_a / fees_b", async () => {
    await trade(w);
    const before = (await loadView(w.adminCtx))!;
    await collectFees(w.adminCtx);
    const v = (await loadView(w.adminCtx))!;
    const gainA = v.balanceA - before.balanceA;
    const gainB = v.balanceB - before.balanceB;
    assert.isTrue(gainA > 0n && gainA < UNIT, `комиссия A: ${gainA}`);
    assert.isTrue(gainB > 0n && gainB < UNIT, `комиссия B: ${gainB}`);
    assert.equal(v.feesA, gainA);
    assert.equal(v.feesB, gainB);
  });

  it("collect fees не админом — ошибка Unauthorized", async () => {
    await expectError(() => collectFees(w.userCtx), "Unauthorized");
  });

  it("close position: ликвидность вернулась, позиция удалена, рента — у authority", async () => {
    const authority = addresses(w.adminCtx).authority;
    const solBefore = await connection.getBalance(authority);
    const before = (await loadView(w.adminCtx))!;
    await trade(w, 200n * UNIT); // ещё немного комиссий к закрытию
    await closePosition(w.adminCtx);
    const v = (await loadView(w.adminCtx))!;
    assert.isNull(v.position);
    assert.isTrue(v.balanceA > before.balanceA + 190n * UNIT);
    assert.isTrue(v.feesA > before.feesA, "комиссии при закрытии тоже посчитаны");
    assert.isTrue((await connection.getBalance(authority)) > solBefore, "рента позиции вернулась authority");
    assert.isTrue(v.inMarket, "TOKEN_B ещё на vault — всё ещё в рынке");
  });
});
