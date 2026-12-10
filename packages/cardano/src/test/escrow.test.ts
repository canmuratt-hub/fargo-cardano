// SPDX-License-Identifier: Apache-2.0

import {
  Constr,
  Data,
  credentialToAddress,
  getAddressDetails,
  keyHashToCredential,
  scriptHashToCredential,
} from "@lucid-evolution/lucid";
import { describe, expect, it } from "vitest";
import {
  DRY_RUN_SELLER_ADDRESS,
  DryRunEscrowBackend,
  type EscrowDatum,
  TUSDRF_ASSET_NAME_HEX,
  CardanoEscrowError,
  createCardanoEscrowClient,
  enterpriseAddress,
  evaluateEscrowSpend,
  formatUnits,
  hexToUtf8,
  loadEscrowBlueprint,
  paymentKeyHashOf,
  scriptHashToAddress,
  toBaseUnits,
  utf8ToHex,
} from "../index.js";
import { decodeEscrowDatum } from "../lucid-backend.js";

const BUYER = "b0".repeat(28);
const SELLER = "5e".repeat(28);
const ATTACKER = "de".repeat(28);
const POLICY = "0d".repeat(28);
const UNIT = `${POLICY}${TUSDRF_ASSET_NAME_HEX}`;
const DEADLINE = 1_765_000_000_000n;
const AMOUNT = 100_000_000n;

const datum: EscrowDatum = {
  buyerPkh: BUYER,
  sellerPkh: SELLER,
  policyId: POLICY,
  assetName: TUSDRF_ASSET_NAME_HEX,
  amount: AMOUNT,
  orderIdHex: utf8ToHex("ORD-2026-1001"),
  deadlinePosix: DEADLINE,
  zkCommitmentHex: "",
};

const payTo = (pkh: string, qty: bigint) => ({ paymentKeyHash: pkh, assets: { [UNIT]: qty } });

describe("escrow.ak rules (TS mirror — same cases as `aiken check`)", () => {
  it("release: buyer-signed and full amount to seller succeeds", () => {
    expect(
      evaluateEscrowSpend(datum, "ReleaseByBuyer", {
        signers: [BUYER],
        outputs: [payTo(SELLER, AMOUNT)],
        escrowInputCount: 1,
      }).ok,
    ).toBe(true);
  });

  it("release: rejects unauthorized withdrawal (no buyer signature)", () => {
    const r = evaluateEscrowSpend(datum, "ReleaseByBuyer", {
      signers: [SELLER],
      outputs: [payTo(SELLER, AMOUNT)],
      escrowInputCount: 1,
    });
    expect(r.ok).toBe(false);
  });

  it("release: rejects partial payment and payment to a wrong address", () => {
    for (const out of [payTo(SELLER, AMOUNT - 1n), payTo(ATTACKER, AMOUNT)]) {
      expect(
        evaluateEscrowSpend(datum, "ReleaseByBuyer", {
          signers: [BUYER],
          outputs: [out],
          escrowInputCount: 1,
        }).ok,
      ).toBe(false);
    }
  });

  it("refund: only strictly after deadline, only with a finite lower bound, only by buyer", () => {
    const base = { outputs: [payTo(BUYER, AMOUNT)], escrowInputCount: 1 };
    expect(
      evaluateEscrowSpend(datum, "RefundAfterDeadline", {
        ...base,
        signers: [BUYER],
        validFromPosix: DEADLINE + 1_000n,
      }).ok,
    ).toBe(true);
    expect(
      evaluateEscrowSpend(datum, "RefundAfterDeadline", {
        ...base,
        signers: [BUYER],
        validFromPosix: DEADLINE - 60_000n,
      }).ok,
    ).toBe(false);
    expect(
      evaluateEscrowSpend(datum, "RefundAfterDeadline", {
        ...base,
        signers: [BUYER],
        validFromPosix: DEADLINE,
      }).ok,
    ).toBe(false);
    expect(
      evaluateEscrowSpend(datum, "RefundAfterDeadline", { ...base, signers: [BUYER] }).ok,
    ).toBe(false);
    expect(
      evaluateEscrowSpend(datum, "RefundAfterDeadline", {
        ...base,
        signers: [ATTACKER],
        validFromPosix: DEADLINE + 1_000n,
      }).ok,
    ).toBe(false);
  });

  it("rejects double satisfaction / batched double refunds (two escrow inputs)", () => {
    expect(
      evaluateEscrowSpend(datum, "ReleaseByBuyer", {
        signers: [BUYER],
        outputs: [payTo(SELLER, AMOUNT)],
        escrowInputCount: 2,
      }).ok,
    ).toBe(false);
    expect(
      evaluateEscrowSpend(datum, "RefundAfterDeadline", {
        signers: [BUYER],
        outputs: [payTo(BUYER, AMOUNT * 2n)],
        validFromPosix: DEADLINE + 1_000n,
        escrowInputCount: 2,
      }).ok,
    ).toBe(false);
  });
});

describe("encoding helpers cross-checked against Lucid Evolution", () => {
  it("bech32 enterprise script & key addresses match Lucid credentialToAddress", () => {
    const scriptHash = "ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec";
    expect(scriptHashToAddress(scriptHash)).toBe(
      credentialToAddress("Preprod", scriptHashToCredential(scriptHash)),
    );
    expect(enterpriseAddress({ type: "Key", hash: SELLER })).toBe(
      credentialToAddress("Preprod", keyHashToCredential(SELLER)),
    );
  });

  it("extracts payment key hash from base addresses like Lucid does", () => {
    const base = credentialToAddress(
      "Preprod",
      keyHashToCredential(BUYER),
      keyHashToCredential(SELLER),
    );
    expect(paymentKeyHashOf(base)).toBe(getAddressDetails(base).paymentCredential?.hash);
    expect(paymentKeyHashOf(base)).toBe(BUYER);
  });

  it("EscrowDatum CBOR (Constr 0, 8 fields) round-trips through decodeEscrowDatum", () => {
    const cbor = Data.to(
      new Constr(0, [
        datum.buyerPkh,
        datum.sellerPkh,
        datum.policyId,
        datum.assetName,
        datum.amount,
        datum.orderIdHex,
        datum.deadlinePosix,
        "ab".repeat(32),
      ]),
    );
    const decoded = decodeEscrowDatum(cbor);
    expect(decoded.amount).toBe(AMOUNT);
    expect(hexToUtf8(decoded.orderIdHex)).toBe("ORD-2026-1001");
    expect(decoded.zkCommitmentHex).toBe("ab".repeat(32));
  });

  it("formats and parses 6-decimal tUSDrf amounts", () => {
    expect(toBaseUnits(100)).toBe(100_000_000n);
    expect(toBaseUnits("12.5")).toBe(12_500_000n);
    expect(formatUnits(1_234_500_000n)).toBe("1,234.5");
  });
});

describe("Dry-Run emulator — end-to-end Lock / Release / Refund", () => {
  function setup() {
    let clock = 1_800_000_000_000;
    const backend = new DryRunEscrowBackend({ now: () => clock });
    return { backend, advance: (ms: number) => (clock += ms), now: () => clock };
  }

  it("falls back to dry-run (never crashes) when no Blockfrost key or blueprint is present", async () => {
    const client = await createCardanoEscrowClient({});
    expect(client.backend.mode).toBe("dry-run");
    expect(client.fallbackReason).toMatch(/BLOCKFROST/);
    expect(typeof loadEscrowBlueprint().compiled).toBe("boolean");
  });

  it("mints faucet tUSDrf, locks 100 tUSDrf and releases it to the seller", async () => {
    const { backend, now } = setup();
    const wallet = await backend.connectWallet();
    await backend.mintTestUsdrf(toBaseUnits(500));
    expect((await backend.getBalances()).tusdrf).toBe(toBaseUnits(500));

    const lock = await backend.lockOrderPayment({
      orderId: "ORD-2026-1001",
      sellerAddress: DRY_RUN_SELLER_ADDRESS,
      amount: toBaseUnits(100),
      deadlinePosix: now() + 90_000,
    });
    expect(lock.datum.buyerPkh).toBe(wallet.paymentKeyHash);
    expect((await backend.getBalances()).tusdrf).toBe(toBaseUnits(400));

    const verification = await backend.verifyEscrowLock(lock, {
      orderId: "ORD-2026-1001",
      amount: toBaseUnits(100),
    });
    expect(verification).toMatchObject({ verified: true, status: "locked" });

    const release = await backend.releaseOrderPayment({
      lock,
      sellerAddress: DRY_RUN_SELLER_ADDRESS,
    });
    expect(release.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(release.explorerUrl).toBeUndefined();
    expect(backend.balanceOf(DRY_RUN_SELLER_ADDRESS).tusdrf).toBe(toBaseUnits(100));

    // Spent UTxO cannot be released or refunded again
    await expect(
      backend.releaseOrderPayment({ lock, sellerAddress: DRY_RUN_SELLER_ADDRESS }),
    ).rejects.toThrow(/already spent/);
    expect((await backend.verifyEscrowLock(lock, { orderId: "ORD-2026-1001", amount: 1n })).status).toBe(
      "spent",
    );
  });

  it("rejects refunds before the 90 s jury deadline and accepts them after", async () => {
    const { backend, advance, now } = setup();
    await backend.connectWallet();
    await backend.mintTestUsdrf(toBaseUnits(100));
    const lock = await backend.lockOrderPayment({
      orderId: "ORD-2026-1002",
      sellerAddress: DRY_RUN_SELLER_ADDRESS,
      amount: toBaseUnits(100),
      deadlinePosix: now() + 90_000,
    });

    await expect(backend.refundOrderPayment({ lock })).rejects.toMatchObject({
      code: "NOT_YET_VALID",
    });
    advance(92_500);
    await backend.refundOrderPayment({ lock });
    expect((await backend.getBalances()).tusdrf).toBe(toBaseUnits(100));
    await expect(backend.refundOrderPayment({ lock })).rejects.toBeInstanceOf(CardanoEscrowError);
  });

  it("validator rejects releasing to an address other than datum.seller_pkh", async () => {
    const { backend, now } = setup();
    await backend.connectWallet();
    await backend.mintTestUsdrf(toBaseUnits(100));
    const lock = await backend.lockOrderPayment({
      orderId: "ORD-2026-1003",
      sellerAddress: DRY_RUN_SELLER_ADDRESS,
      amount: toBaseUnits(100),
      deadlinePosix: now() + 90_000,
    });
    await expect(
      backend.releaseOrderPayment({
        lock,
        sellerAddress: enterpriseAddress({ type: "Key", hash: ATTACKER }),
      }),
    ).rejects.toMatchObject({ code: "VALIDATOR_REJECTED" });
  });

  it("enforces the tusdrf_faucet 10,000 per-tx cap and persists state", async () => {
    let saved = "";
    const backend = new DryRunEscrowBackend({ onStateChange: (s) => (saved = s) });
    await backend.connectWallet();
    await expect(backend.mintTestUsdrf(toBaseUnits(10_001))).rejects.toMatchObject({
      code: "VALIDATOR_REJECTED",
    });
    await backend.mintTestUsdrf(toBaseUnits(250));
    const restored = new DryRunEscrowBackend({ state: saved });
    expect((await restored.getBalances()).tusdrf).toBe(toBaseUnits(250));
    expect(restored.getWallet()?.address).toBe(backend.getWallet()?.address);
  });
});
