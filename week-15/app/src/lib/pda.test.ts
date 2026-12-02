import { describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { PROGRAM_ID } from "../config";
import { cardPdaFor, vaultPdaFor } from "./vault";

// Проверяем, что сайт считает адреса с теми же seeds и в том же порядке, что lib.rs.
// Ожидаемые адреса считаются здесь заново прямо из seeds контракта:
//   vault     = ["vault", token_mint]
//   user_card = ["user_card", vault_state, user]
const MINT = new PublicKey("HPQhcuZG2dVbkDXraoE8mnNQZmuir42fDQ7Jc3ooDppi");
const USER = new PublicKey("9dxphrAwvbknrvjBnGg3FsN5nQooW3uLeK2kzJy9WiLG");
const find = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];

describe("PDA совпадают с seeds контракта", () => {
  it("vault: seeds [vault, token_mint]", () => {
    expect(vaultPdaFor(MINT).toBase58()).toBe(find(Buffer.from("vault"), MINT.toBuffer()).toBase58());
  });

  it("карточка: seeds [user_card, vault, user], а не [user_card, user, vault]", () => {
    const vault = vaultPdaFor(MINT);
    const right = find(Buffer.from("user_card"), vault.toBuffer(), USER.toBuffer());
    const wrong = find(Buffer.from("user_card"), USER.toBuffer(), vault.toBuffer());
    expect(cardPdaFor(vault, USER).toBase58()).toBe(right.toBase58());
    expect(cardPdaFor(vault, USER).toBase58()).not.toBe(wrong.toBase58());
  });
});
