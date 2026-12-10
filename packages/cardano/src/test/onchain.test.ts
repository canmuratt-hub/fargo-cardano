// SPDX-License-Identifier: Apache-2.0
//
// Runs the *compiled* Aiken validators (src/plutus.json) inside Lucid's ledger
// Emulator: real transactions, real UPLC evaluation, no network. Skipped while
// plutus.json is still the uncompiled placeholder (`npm run aiken:build`).

import {
  Data,
  Emulator,
  type LucidEvolution,
  type MintingPolicy,
  type SpendingValidator,
  type TxSignBuilder,
  type UTxO,
  applyDoubleCborEncoding,
  generateEmulatorAccount,
  Lucid,
  mintingPolicyToId,
  validatorToAddress,
} from "@lucid-evolution/lucid";
import { beforeAll, describe, expect, it } from "vitest";
import { loadEscrowBlueprint } from "../blueprint.js";
import {
  type EscrowDatum,
  TUSDRF_ASSET_NAME_HEX,
  assetUnit,
  paymentKeyHashOf,
  refundValidFrom,
  utf8ToHex,
} from "../core.js";
import { encodeEscrowDatum, escrowRedeemer } from "../lucid-backend.js";

const bp = loadEscrowBlueprint();
const ADA = 1_000_000n;
const USDRF = 1_000_000n; // 6 decimals
/** Lucid surfaces a validator rejection (UPLC evaluation) with this message. */
const SCRIPT_FAILED = /failed script execution/;

describe.skipIf(!bp.compiled)("compiled escrow.ak + tusdrf.ak in the Lucid Emulator", () => {
  const buyer = generateEmulatorAccount({ lovelace: 200n * ADA });
  const seller = generateEmulatorAccount({ lovelace: 20n * ADA });
  const stranger = generateEmulatorAccount({ lovelace: 20n * ADA });
  let emulator: Emulator;
  let lucid: LucidEvolution;
  let escrow: SpendingValidator;
  let policy: MintingPolicy;
  let scriptAddress: string;
  let unit: string;

  beforeAll(async () => {
    emulator = new Emulator([buyer, seller, stranger]);
    lucid = await Lucid(emulator, "Custom");
    escrow = { type: "PlutusV3", script: applyDoubleCborEncoding(bp.escrow!.compiledCode) };
    policy = { type: "PlutusV3", script: applyDoubleCborEncoding(bp.tusdrfPolicy!.compiledCode) };
    scriptAddress = validatorToAddress("Custom", escrow);
    unit = assetUnit(mintingPolicyToId(policy), TUSDRF_ASSET_NAME_HEX);
  });

  const asBuyer = () => lucid.selectWallet.fromSeed(buyer.seedPhrase);

  async function submit(build: () => Promise<TxSignBuilder>): Promise<string> {
    const tx = await build();
    const signed = await tx.sign.withWallet().complete();
    const hash = await signed.submit();
    emulator.awaitBlock(1);
    return hash;
  }

  async function lock(orderId: string, amount: bigint, deadlinePosix: number): Promise<{ utxo: UTxO; datum: EscrowDatum }> {
    asBuyer();
    const datum: EscrowDatum = {
      buyerPkh: paymentKeyHashOf(buyer.address),
      sellerPkh: paymentKeyHashOf(seller.address),
      policyId: mintingPolicyToId(policy),
      assetName: TUSDRF_ASSET_NAME_HEX,
      amount,
      orderIdHex: utf8ToHex(orderId),
      deadlinePosix: BigInt(deadlinePosix),
      zkCommitmentHex: "ab".repeat(32),
    };
    const txHash = await submit(() =>
      lucid
        .newTx()
        .pay.ToContract(scriptAddress, { kind: "inline", value: encodeEscrowDatum(datum) }, { [unit]: amount })
        .complete(),
    );
    const utxo = (await lucid.utxosAt(scriptAddress)).find((u) => u.txHash === txHash);
    if (!utxo) throw new Error("lock output not found");
    return { utxo, datum };
  }

  const balance = async (address: string) =>
    (await lucid.utxosAt(address)).reduce((n, u) => n + (u.assets[unit] ?? 0n), 0n);

  it("faucet mints 500 tUSDrf and rejects mints over the 10,000 cap", async () => {
    asBuyer();
    await submit(() =>
      lucid.newTx().mintAssets({ [unit]: 500n * USDRF }, Data.void()).attach.MintingPolicy(policy).complete(),
    );
    expect(await balance(buyer.address)).toBe(500n * USDRF);

    await expect(
      lucid.newTx().mintAssets({ [unit]: 10_001n * USDRF }, Data.void()).attach.MintingPolicy(policy).complete(),
    ).rejects.toThrow(SCRIPT_FAILED);
  });

  it("ReleaseByBuyer pays the seller 100 tUSDrf", async () => {
    const { utxo } = await lock("ORD-EMU-1", 100n * USDRF, emulator.now() + 24 * 3600_000);
    expect(utxo.assets[unit]).toBe(100n * USDRF);
    asBuyer();
    await submit(() =>
      lucid
        .newTx()
        .collectFrom([utxo], escrowRedeemer("ReleaseByBuyer"))
        .attach.SpendingValidator(escrow)
        .addSigner(buyer.address)
        .pay.ToAddress(seller.address, { [unit]: 100n * USDRF })
        .complete(),
    );
    expect(await balance(seller.address)).toBe(100n * USDRF);
    expect((await lucid.utxosAt(scriptAddress)).some((u) => u.txHash === utxo.txHash)).toBe(false);
  });

  it("rejects a partial payment to the seller and a release to another address", async () => {
    const { utxo } = await lock("ORD-EMU-2", 100n * USDRF, emulator.now() + 24 * 3600_000);
    asBuyer();
    await expect(
      lucid
        .newTx()
        .collectFrom([utxo], escrowRedeemer("ReleaseByBuyer"))
        .attach.SpendingValidator(escrow)
        .addSigner(buyer.address)
        .pay.ToAddress(seller.address, { [unit]: 99n * USDRF })
        .complete(),
    ).rejects.toThrow(SCRIPT_FAILED);
    await expect(
      lucid
        .newTx()
        .collectFrom([utxo], escrowRedeemer("ReleaseByBuyer"))
        .attach.SpendingValidator(escrow)
        .addSigner(buyer.address)
        .pay.ToAddress(stranger.address, { [unit]: 100n * USDRF })
        .complete(),
    ).rejects.toThrow(SCRIPT_FAILED);
  });

  it("rejects a release that the buyer did not sign", async () => {
    const { utxo } = await lock("ORD-EMU-3", 100n * USDRF, emulator.now() + 24 * 3600_000);
    lucid.selectWallet.fromSeed(stranger.seedPhrase);
    await expect(
      lucid
        .newTx()
        .collectFrom([utxo], escrowRedeemer("ReleaseByBuyer"))
        .attach.SpendingValidator(escrow)
        .pay.ToAddress(seller.address, { [unit]: 100n * USDRF })
        .complete(),
    ).rejects.toThrow(SCRIPT_FAILED);
  });

  it("RefundAfterDeadline fails inside the 90 s window and succeeds after it", async () => {
    const before = await balance(buyer.address);
    const deadline = emulator.now() + 90_000;
    const { utxo } = await lock("ORD-EMU-4", 100n * USDRF, deadline);
    asBuyer();

    await expect(
      lucid
        .newTx()
        .collectFrom([utxo], escrowRedeemer("RefundAfterDeadline"))
        .attach.SpendingValidator(escrow)
        .addSigner(buyer.address)
        .validFrom(emulator.now())
        .validTo(emulator.now() + 10 * 60_000)
        .pay.ToAddress(buyer.address, { [unit]: 100n * USDRF })
        .complete(),
    ).rejects.toThrow(SCRIPT_FAILED);

    emulator.awaitBlock(6); // 6 × 20 s = 120 s > 90 s
    const validFrom = refundValidFrom(deadline);
    expect(emulator.now()).toBeGreaterThan(validFrom);
    await submit(() =>
      lucid
        .newTx()
        .collectFrom([utxo], escrowRedeemer("RefundAfterDeadline"))
        .attach.SpendingValidator(escrow)
        .addSigner(buyer.address)
        .validFrom(validFrom)
        .validTo(emulator.now() + 10 * 60_000)
        .pay.ToAddress(buyer.address, { [unit]: 100n * USDRF })
        .complete(),
    );
    expect(await balance(buyer.address)).toBe(before);
  });

  it("rejects spending two escrows with a single seller payment (double satisfaction)", async () => {
    const far = emulator.now() + 24 * 3600_000;
    const a = await lock("ORD-EMU-5", 100n * USDRF, far);
    const b = await lock("ORD-EMU-6", 100n * USDRF, far);
    asBuyer();
    await expect(
      lucid
        .newTx()
        .collectFrom([a.utxo, b.utxo], escrowRedeemer("ReleaseByBuyer"))
        .attach.SpendingValidator(escrow)
        .addSigner(buyer.address)
        .pay.ToAddress(seller.address, { [unit]: 100n * USDRF })
        .pay.ToAddress(buyer.address, { [unit]: 100n * USDRF })
        .complete(),
    ).rejects.toThrow(SCRIPT_FAILED);
  });
});
