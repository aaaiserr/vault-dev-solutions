/**
 * Тесты для Simple Vault
 *
 * Сценарий:
 *   1. Admin создаёт vault (initialize_vault) с аккаунтом для комиссии
 *   2. Пользователи A и B создают свои карточки (create_user_card)
 *   3. Повторное создание карточки A падает
 *   4. close_user_card (неделя 8): закрыть свою пустую карточку, чужую — нельзя
 *   5. A вносит 100 токенов → 1% комиссии → 99 shares, B вносит 50 → 49.5 shares
 *   6. Депозит без карточки, депозит 0, меньше минимума, чужой fee-аккаунт — ошибки
 *   7. Нельзя закрыть карточку с shares
 *   8. withdraw / withdraw_all (неделя 10): вывод части и всех shares, ошибки вывода
 *   9. set_paused: админ ставит паузу — депозиты падают, вывод работает
 *  10. Трое пользователей вносят разные суммы — доли по shares совпадают с долями взносов
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { createMint, createAccount, mintTo, getAccount } from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { assert } from "chai";
import { SimpleVault } from "../target/types/simple_vault";

// Переводим SOL от admin → pubkey (обходит rate limit devnet airdrop)
async function fundFromAdmin(
  provider: anchor.AnchorProvider,
  admin: Keypair,
  pubkey: PublicKey,
  lamports = 0.05 * LAMPORTS_PER_SOL
) {
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: pubkey, lamports })
  );
  await provider.sendAndConfirm(tx, [admin]);
}

// Ожидаем, что вызов упадёт с конкретной ошибкой контракта (или любой, если code не задан)
async function expectError(fn: () => Promise<unknown>, code?: string) {
  try {
    await fn();
  } catch (e: any) {
    if (code) {
      const got = e?.error?.errorCode?.code ?? String(e);
      assert.include(got, code, `ожидалась ошибка ${code}`);
    }
    return;
  }
  assert.fail(`вызов должен был упасть${code ? " с " + code : ""}`);
}

const UNIT = 1_000_000; // decimals = 6
const fee = (amount: number) => Math.floor((amount * 100) / 10_000); // 1%

describe("simple_vault", () => {
  // commitment "confirmed", как в tests/raydium.ts: оба файла делят одну программу из anchor.workspace,
  // и с "processed" созданный здесь токен может быть ещё не виден ноде, через которую идёт вызов программы
  const env = anchor.AnchorProvider.env();
  const provider = new anchor.AnchorProvider(new Connection(env.connection.rpcEndpoint, "confirmed"), env.wallet, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  anchor.setProvider(provider);

  const program = anchor.workspace.SimpleVault as Program<SimpleVault>;
  const admin = (provider.wallet as anchor.Wallet).payer;
  const userA = Keypair.generate();
  const userB = Keypair.generate();
  const userC = Keypair.generate(); // без карточки
  const userD = Keypair.generate(); // для проверки close_user_card

  let tokenMint: PublicKey;
  let vaultStatePDA: PublicKey;
  let vaultTokenAccountPDA: PublicKey;
  let shareMintPDA: PublicKey;
  let feeAccount: PublicKey; // fee_wallet: токен-аккаунт admin

  // Токен-аккаунты (токен vault) и share-аккаунты пользователей
  const tokenAcc: Record<string, PublicKey> = {};
  const shareAcc: Record<string, PublicKey> = {};

  const cardPda = (user: PublicKey, vault = vaultStatePDA) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("user_card"), vault.toBuffer(), user.toBuffer()],
      program.programId
    )[0];

  const deposit = (user: Keypair, amount: number, feeTokenAccount = feeAccount) =>
    program.methods
      .deposit(new anchor.BN(amount))
      .accounts({
        vaultState: vaultStatePDA,
        userCard: cardPda(user.publicKey),
        vaultTokenAccount: vaultTokenAccountPDA,
        shareMint: shareMintPDA,
        userTokenAccount: tokenAcc[user.publicKey.toBase58()],
        userShareAccount: shareAcc[user.publicKey.toBase58()],
        feeTokenAccount,
        user: user.publicKey,
      } as any)
      .signers([user])
      .rpc();

  const withdrawAccounts = (user: Keypair) => ({
    vaultState: vaultStatePDA,
    userCard: cardPda(user.publicKey),
    vaultTokenAccount: vaultTokenAccountPDA,
    shareMint: shareMintPDA,
    userTokenAccount: tokenAcc[user.publicKey.toBase58()],
    userShareAccount: shareAcc[user.publicKey.toBase58()],
    user: user.publicKey,
  });

  const withdraw = (user: Keypair, sharesAmount: number) =>
    program.methods
      .withdraw(new anchor.BN(sharesAmount))
      .accounts(withdrawAccounts(user) as any)
      .signers([user])
      .rpc();

  const withdrawAll = (user: Keypair) =>
    program.methods
      .withdrawAll()
      .accounts(withdrawAccounts(user) as any)
      .signers([user])
      .rpc();

  const setPaused = (paused: boolean) =>
    program.methods
      .setPaused(paused)
      .accounts({ vaultState: vaultStatePDA, admin: admin.publicKey } as any)
      .rpc();

  const balance = async (account: PublicKey) =>
    Number((await getAccount(provider.connection, account)).amount);

  const createCard = (user: Keypair) =>
    program.methods
      .createUserCard()
      .accounts({ vaultState: vaultStatePDA, userCard: cardPda(user.publicKey), user: user.publicKey } as any)
      .signers([user])
      .rpc();

  const closeCard = (user: Keypair, userCard = cardPda(user.publicKey)) =>
    program.methods
      .closeUserCard()
      .accounts({ vaultState: vaultStatePDA, userCard, user: user.publicKey } as any)
      .signers([user])
      .rpc();

  before(async () => {
    for (const u of [userA, userB, userC, userD]) await fundFromAdmin(provider, admin, u.publicKey);

    tokenMint = await createMint(provider.connection, admin, admin.publicKey, null, 6);
    feeAccount = await createAccount(provider.connection, admin, tokenMint, admin.publicKey);

    [vaultStatePDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), tokenMint.toBuffer()],
      program.programId
    );
    [vaultTokenAccountPDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault_tokens"), tokenMint.toBuffer()],
      program.programId
    );
    [shareMintPDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("share_mint"), tokenMint.toBuffer()],
      program.programId
    );
  });

  it("initialize_vault: vault создан", async () => {
    await program.methods
      .initializeVault()
      .accounts({
        vaultState: vaultStatePDA,
        vaultTokenAccount: vaultTokenAccountPDA,
        shareMint: shareMintPDA,
        tokenMint,
        feeTokenAccount: feeAccount,
        admin: admin.publicKey,
      } as any)
      .rpc();

    const vault = await program.account.vaultState.fetch(vaultStatePDA);
    assert.equal(vault.admin.toBase58(), admin.publicKey.toBase58());
    assert.equal(vault.tokenMint.toBase58(), tokenMint.toBase58());
    assert.equal(vault.shareMint.toBase58(), shareMintPDA.toBase58());
    assert.equal(vault.feeTokenAccount.toBase58(), feeAccount.toBase58());
    assert.equal(vault.minDeposit.toNumber(), 1 * UNIT, "минимум — 1 целый токен");
  });

  it("create_user_card: у каждого пользователя своя карточка", async () => {
    for (const user of [userA, userB]) {
      await createCard(user);
      const card = await program.account.userCard.fetch(cardPda(user.publicKey));
      assert.equal(card.owner.toBase58(), user.publicKey.toBase58());
      assert.equal(card.vault.toBase58(), vaultStatePDA.toBase58());
    }
    assert.notEqual(cardPda(userA.publicKey).toBase58(), cardPda(userB.publicKey).toBase58());
  });

  it("create_user_card: вторая карточка для того же пользователя — ошибка", async () => {
    await expectError(() => createCard(userA));
  });

  // ── неделя 8: закрытие карточки ──────────────────────────────────────────

  it("close_user_card: чужую карточку закрыть нельзя", async () => {
    await createCard(userD);
    // userA подписывает, но передаёт карточку userD — seeds не сойдутся
    await expectError(() => closeCard(userA, cardPda(userD.publicKey)));
    assert.isNotNull(await provider.connection.getAccountInfo(cardPda(userD.publicKey)));
  });

  it("close_user_card: D закрывает пустую карточку и получает ренту назад", async () => {
    const userCard = cardPda(userD.publicKey);
    const rent = (await provider.connection.getAccountInfo(userCard))!.lamports;
    const before = await provider.connection.getBalance(userD.publicKey);

    await closeCard(userD);

    assert.isNull(await provider.connection.getAccountInfo(userCard), "аккаунт карточки удалён");
    // комиссию за транзакцию платит admin (fee payer провайдера), поэтому D получает ровно ренту
    const after = await provider.connection.getBalance(userD.publicKey);
    assert.equal(after, before + rent, "рента вернулась владельцу");
  });

  it("create_user_card: после закрытия карточку можно создать снова", async () => {
    await createCard(userD);
    const card = await program.account.userCard.fetch(cardPda(userD.publicKey));
    assert.equal(card.owner.toBase58(), userD.publicKey.toBase58());
  });

  // ── неделя 9: депозит, комиссия 1%, минимальный депозит ──────────────────

  it("deposit: A вносит 100 токенов → 1 токен комиссии, 99 shares", async () => {
    for (const user of [userA, userB, userC, userD]) {
      const key = user.publicKey.toBase58();
      tokenAcc[key] = await createAccount(provider.connection, admin, tokenMint, user.publicKey);
      shareAcc[key] = await createAccount(provider.connection, admin, shareMintPDA, user.publicKey);
      await mintTo(provider.connection, admin, tokenMint, tokenAcc[key], admin, 1000 * UNIT);
    }

    await deposit(userA, 100 * UNIT);

    const shares = await getAccount(provider.connection, shareAcc[userA.publicKey.toBase58()]);
    assert.equal(shares.amount, BigInt(99 * UNIT));

    const card = await program.account.userCard.fetch(cardPda(userA.publicKey));
    assert.equal(card.deposited.toNumber(), 99 * UNIT);
    assert.equal(card.shares.toNumber(), 99 * UNIT);

    const feeBal = await getAccount(provider.connection, feeAccount);
    assert.equal(feeBal.amount, BigInt(1 * UNIT), "1% ушёл на fee_wallet");
  });

  it("deposit: B вносит 50 токенов → 0.5 комиссии, 49.5 shares", async () => {
    await deposit(userB, 50 * UNIT);

    const shares = await getAccount(provider.connection, shareAcc[userB.publicKey.toBase58()]);
    assert.equal(shares.amount, BigInt(49.5 * UNIT));

    const vault = await program.account.vaultState.fetch(vaultStatePDA);
    assert.equal(vault.totalTokens.toNumber(), 148.5 * UNIT);
    assert.equal(vault.totalShares.toNumber(), 148.5 * UNIT);

    const vaultTokens = await getAccount(provider.connection, vaultTokenAccountPDA);
    assert.equal(vaultTokens.amount, BigInt(148.5 * UNIT));

    const feeBal = await getAccount(provider.connection, feeAccount);
    assert.equal(feeBal.amount, BigInt(1.5 * UNIT));
  });

  it("deposit: без карточки — ошибка", async () => {
    await expectError(() => deposit(userC, 10 * UNIT));
  });

  it("deposit: сумма 0 — ошибка ZeroAmount", async () => {
    await expectError(() => deposit(userA, 0), "ZeroAmount");
  });

  it("deposit: меньше 1 токена — ошибка DepositTooSmall", async () => {
    await expectError(() => deposit(userA, 0.5 * UNIT), "DepositTooSmall");
    await expectError(() => deposit(userA, 1 * UNIT - 1), "DepositTooSmall");
  });

  it("deposit: ровно 1 токен — проходит", async () => {
    const before = await program.account.vaultState.fetch(vaultStatePDA);
    await deposit(userD, 1 * UNIT);
    const after = await program.account.vaultState.fetch(vaultStatePDA);
    assert.equal(after.totalTokens.sub(before.totalTokens).toNumber(), 1 * UNIT - fee(1 * UNIT));
  });

  it("deposit: подменённый fee-аккаунт — ошибка WrongFeeAccount", async () => {
    // пользователь пытается отправить комиссию самому себе
    await expectError(
      () => deposit(userA, 10 * UNIT, tokenAcc[userA.publicKey.toBase58()]),
      "WrongFeeAccount"
    );
  });

  it("close_user_card: с shares — ошибка CardNotEmpty", async () => {
    await expectError(() => closeCard(userA), "CardNotEmpty");
  });

  // ── неделя 10: вывод, withdraw_all, пауза ────────────────────────────────
  // Состояние здесь: A = 99 shares, B = 49.5, D = 0.99; цена 1 share = 1 токен.

  it("withdraw: A возвращает 49.5 shares → получает 49.5 токенов", async () => {
    const before = await balance(tokenAcc[userA.publicKey.toBase58()]);
    const vaultBefore = await program.account.vaultState.fetch(vaultStatePDA);

    await withdraw(userA, 49.5 * UNIT);

    assert.equal((await balance(tokenAcc[userA.publicKey.toBase58()])) - before, 49.5 * UNIT);
    assert.equal(await balance(shareAcc[userA.publicKey.toBase58()]), 49.5 * UNIT);

    const vault = await program.account.vaultState.fetch(vaultStatePDA);
    assert.equal(vaultBefore.totalTokens.sub(vault.totalTokens).toNumber(), 49.5 * UNIT);
    assert.equal(vaultBefore.totalShares.sub(vault.totalShares).toNumber(), 49.5 * UNIT);

    const card = await program.account.userCard.fetch(cardPda(userA.publicKey));
    assert.equal(card.deposited.toNumber(), 49.5 * UNIT);
    assert.equal(card.shares.toNumber(), 49.5 * UNIT);
  });

  it("withdraw_all: B выводит всё одним вызовом → shares = 0", async () => {
    await withdrawAll(userB);

    // внёс 50 (0.5 ушло в комиссию), вернул 49.5
    assert.equal(await balance(tokenAcc[userB.publicKey.toBase58()]), 999.5 * UNIT);
    assert.equal(await balance(shareAcc[userB.publicKey.toBase58()]), 0);
    const card = await program.account.userCard.fetch(cardPda(userB.publicKey));
    assert.equal(card.shares.toNumber(), 0);
  });

  it("withdraw_all: shares нет — ошибка ZeroAmount", async () => {
    await expectError(() => withdrawAll(userB), "ZeroAmount");
  });

  it("close_user_card: после withdraw_all карточку B можно закрыть", async () => {
    await closeCard(userB);
    assert.isNull(await provider.connection.getAccountInfo(cardPda(userB.publicKey)));
  });

  it("withdraw: сумма 0 — ошибка", async () => {
    await expectError(() => withdraw(userA, 0), "ZeroAmount");
  });

  it("withdraw: больше своих shares — ошибка", async () => {
    await expectError(() => withdraw(userA, 50 * UNIT));
  });

  it("withdraw: без карточки — ошибка", async () => {
    await expectError(() => withdraw(userC, 1 * UNIT));
  });

  it("set_paused: не админ — ошибка Unauthorized", async () => {
    await expectError(
      () =>
        program.methods
          .setPaused(true)
          .accounts({ vaultState: vaultStatePDA, admin: userA.publicKey } as any)
          .signers([userA])
          .rpc(),
      "Unauthorized"
    );
  });

  it("set_paused: на паузе депозит — ошибка VaultPaused, вывод работает", async () => {
    await setPaused(true);
    assert.isTrue((await program.account.vaultState.fetch(vaultStatePDA)).paused);

    await expectError(() => deposit(userA, 10 * UNIT), "VaultPaused");

    const before = await balance(shareAcc[userA.publicKey.toBase58()]);
    await withdraw(userA, 1 * UNIT);
    assert.equal(before - (await balance(shareAcc[userA.publicKey.toBase58()])), 1 * UNIT);
  });

  it("set_paused(false): депозиты снова работают", async () => {
    await setPaused(false);
    await deposit(userA, 10 * UNIT);
    assert.isFalse((await program.account.vaultState.fetch(vaultStatePDA)).paused);
  });

  // ── неделя 9: трое пользователей, проверка долей ─────────────────────────

  it("три пользователя вносят 300 / 200 / 100 — доли 1/2, 1/3, 1/6", async () => {
    // отдельный vault на новом токене, чтобы старые депозиты не мешали
    const mint = await createMint(provider.connection, admin, admin.publicKey, null, 6);
    const pda = (seed: string) =>
      PublicKey.findProgramAddressSync([Buffer.from(seed), mint.toBuffer()], program.programId)[0];
    const vault = pda("vault");
    const vaultTokens = pda("vault_tokens");
    const shareMint = pda("share_mint");
    const feeAcc = await createAccount(provider.connection, admin, mint, admin.publicKey);

    await program.methods
      .initializeVault()
      .accounts({
        vaultState: vault,
        vaultTokenAccount: vaultTokens,
        shareMint,
        tokenMint: mint,
        feeTokenAccount: feeAcc,
        admin: admin.publicKey,
      } as any)
      .rpc();

    const users = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
    const amounts = [300 * UNIT, 200 * UNIT, 100 * UNIT];
    const shareAccounts: PublicKey[] = [];

    for (let i = 0; i < users.length; i++) {
      const u = users[i];
      await fundFromAdmin(provider, admin, u.publicKey);
      const tAcc = await createAccount(provider.connection, admin, mint, u.publicKey);
      const sAcc = await createAccount(provider.connection, admin, shareMint, u.publicKey);
      shareAccounts.push(sAcc);
      await mintTo(provider.connection, admin, mint, tAcc, admin, amounts[i]);

      await program.methods
        .createUserCard()
        .accounts({ vaultState: vault, userCard: cardPda(u.publicKey, vault), user: u.publicKey } as any)
        .signers([u])
        .rpc();
      await program.methods
        .deposit(new anchor.BN(amounts[i]))
        .accounts({
          vaultState: vault,
          userCard: cardPda(u.publicKey, vault),
          vaultTokenAccount: vaultTokens,
          shareMint,
          userTokenAccount: tAcc,
          userShareAccount: sAcc,
          feeTokenAccount: feeAcc,
          user: u.publicKey,
        } as any)
        .signers([u])
        .rpc();
    }

    const state = await program.account.vaultState.fetch(vault);
    const totalShares = state.totalShares.toNumber();
    const expected = [1 / 2, 1 / 3, 1 / 6];

    for (let i = 0; i < users.length; i++) {
      const s = Number((await getAccount(provider.connection, shareAccounts[i])).amount);
      assert.equal(s, amounts[i] - fee(amounts[i]), "shares = взнос минус 1%");
      assert.closeTo(s / totalShares, expected[i], 1e-9, `доля пользователя ${i + 1}`);
    }

    const net = amounts.reduce((a, x) => a + x - fee(x), 0);
    assert.equal(state.totalTokens.toNumber(), net);
    assert.equal(Number((await getAccount(provider.connection, feeAcc)).amount), 6 * UNIT);
  });
});
