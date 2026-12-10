import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  deserializeAddress,
  mConStr0,
  MeshWallet,
  OfflineFetcher,
  serializeData,
  stringToHex,
} from "@meshsdk/core";
import { settingsDatumToData } from "@contracts-library/meshjs";
import { describe, expect, it } from "vitest";

import {
  type EscrowProvider,
  FargoEscrowContract,
  getBundledValidators,
  hasBundledBlueprint,
  type SettingsRef,
  TUSDRF_TOKEN_NAME_HEX,
} from "./contract.js";
import { protocolSettingsData, settingsRefFor } from "./settings.js";

const bundled = hasBundledBlueprint();

const SEED_UTXO = {
  txHash: "0000000000000000000000000000000000000000000000000000000000000000",
  outputIndex: 0,
};

function settingsRef(outputIndex: number): SettingsRef {
  return settingsRefFor(
    {
      seedUtxo: { ...SEED_UTXO, outputIndex },
      authKeyHash: "00000000000000000000000000000000000000000000000000000000",
      applyDelay: 0,
    },
    0,
  );
}

function offlineContract(settings: SettingsRef): FargoEscrowContract {
  return new FargoEscrowContract({
    provider: undefined as never,
    wallet: undefined as never,
    network: "preprod",
    settings,
  });
}

function makeOfflineUplcProvider(): OfflineFetcher & EscrowProvider {
  const fetcher = new OfflineFetcher("preprod");
  fetcher.addProtocolParameters(DEFAULT_PROTOCOL_PARAMETERS);
  (fetcher as unknown as { fetchCostModels: () => Promise<number[][]> }).fetchCostModels =
    async () => [
      DEFAULT_V1_COST_MODEL_LIST,
      DEFAULT_V2_COST_MODEL_LIST,
      DEFAULT_V3_COST_MODEL_LIST,
    ];
  return Object.assign(fetcher, {
    submitTx: async () => "00".repeat(32),
  });
}

describe("FargoEscrowContract off-chain (ContractsLibrary + MeshJS)", () => {
  it.runIf(bundled)("bundles managed_escrow, escrow, and tusdrf_faucet validators", () => {
    const { managedEscrow, escrow, tusdrfFaucet } = getBundledValidators();
    expect(managedEscrow.length).toBeGreaterThan(0);
    expect(escrow.length).toBeGreaterThan(0);
    expect(tusdrfFaucet.length).toBeGreaterThan(0);
  });

  it.runIf(bundled)(
    "derives Preprod script addresses and tUSDrf asset unit from bundled blueprint",
    () => {
      const scripts = offlineContract(settingsRef(0)).getScripts();
      expect(scripts.managedEscrowHash).toMatch(/^[0-9a-f]{56}$/);
      expect(scripts.standaloneEscrowHash).toMatch(/^[0-9a-f]{56}$/);
      expect(scripts.tusdrfPolicyId).toMatch(/^[0-9a-f]{56}$/);
      expect(scripts.managedEscrowAddress.startsWith("addr_test")).toBe(true);
      expect(scripts.standaloneEscrowAddress.startsWith("addr_test")).toBe(true);
      expect(scripts.tusdrfUnit).toBe(scripts.tusdrfPolicyId + TUSDRF_TOKEN_NAME_HEX);
    },
  );

  it.runIf(bundled)(
    "binds managed_escrow script address to the ContractsLibrary Settings NFT instance",
    () => {
      const a = offlineContract(settingsRef(0)).getScripts();
      const b = offlineContract(settingsRef(1)).getScripts();
      expect(a.standaloneEscrowAddress).toBe(b.standaloneEscrowAddress);
      expect(a.tusdrfPolicyId).toBe(b.tusdrfPolicyId);
      expect(a.managedEscrowAddress).not.toBe(b.managedEscrowAddress);
    },
  );

  it.runIf(bundled)(
    "evaluates Plutus V3 UPLC for lock, mint, live release, deadline refund, and paused circuit-breaker",
    async () => {
      const words = Array<string>(24).fill("abandon");
      words[23] = "art";

      const provider = makeOfflineUplcProvider();
      const wallet = new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words },
      });
      await wallet.init();
      const addr = await wallet.getChangeAddress();
      const buyerPkh = deserializeAddress(addr).pubKeyHash;

      const deployment = {
        seedUtxo: { txHash: "22".repeat(32), outputIndex: 0 },
        authKeyHash: buyerPkh,
        applyDelay: 0,
      };
      const ref = settingsRefFor(deployment, 0);

      const liveSettingsCbor = serializeData(
        settingsDatumToData({
          current: protocolSettingsData(false),
          next: null,
          nextApply: null,
        }),
        "Mesh",
      );

      const baseWalletUtxos = [
        {
          input: { txHash: "11".repeat(32), outputIndex: 0 },
          output: { address: addr, amount: [{ unit: "lovelace", quantity: "10000000" }] },
        },
        {
          input: { txHash: "22".repeat(32), outputIndex: 0 },
          output: { address: addr, amount: [{ unit: "lovelace", quantity: "50000000" }] },
        },
      ];

      provider.addUTxOs([
        ...baseWalletUtxos,
        {
          input: { txHash: "33".repeat(32), outputIndex: 0 },
          output: {
            address: ref.address,
            amount: [
              { unit: "lovelace", quantity: "2000000" },
              { unit: ref.policyId + ref.tokenName, quantity: "1" },
            ],
            plutusData: liveSettingsCbor,
          },
        },
      ]);

      const contract = new FargoEscrowContract({
        provider,
        network: "preprod",
        wallet,
        settings: ref,
      });
      const scripts = contract.getScripts();

      // 1. Lock payment
      const lockBuilt = await contract.lockPayment({
        buyerPkh,
        sellerAddress: addr,
        amount: 5_000_000n,
        orderId: "ORD-UPLC-001",
        deadlinePosix: 1_765_000_000_000,
      });
      expect(lockBuilt.txHash).toMatch(/^[0-9a-f]{64}$/);

      // 2. Mint tUSDrf via faucet policy
      const mintBuilt = await contract.mintTestUsdrf(500_000_000n);
      expect(mintBuilt.txHash).toMatch(/^[0-9a-f]{64}$/);

      const escrowDatumCbor = serializeData(
        mConStr0([
          buyerPkh,
          buyerPkh,
          "",
          "",
          5_000_000n,
          stringToHex("ORD-UPLC-001"),
          1_765_000_000_000,
          "",
        ]),
        "Mesh",
      );
      const escrowUtxo = {
        input: { txHash: "44".repeat(32), outputIndex: 0 },
        output: {
          address: scripts.managedEscrowAddress,
          amount: [{ unit: "lovelace", quantity: "5000000" }],
          plutusData: escrowDatumCbor,
        },
      };
      provider.addUTxOs([escrowUtxo]);

      // 3. Release when ContractsLibrary Settings is unpaused
      const releaseBuilt = await contract.releasePayment({
        escrowUtxo,
        buyerPkh,
        sellerAddress: addr,
        amount: 5_000_000n,
      });
      expect(releaseBuilt.txHash).toMatch(/^[0-9a-f]{64}$/);

      // 4. Refund after deadline
      const refundBuilt = await contract.refundPayment({
        escrowUtxo,
        buyerPkh,
        validFromPosix: 1_765_000_010_000,
      });
      expect(refundBuilt.txHash).toMatch(/^[0-9a-f]{64}$/);

      // 5. Circuit breaker: when pause_protocol = true, Release MUST fail UPLC evaluation
      const pausedProvider = makeOfflineUplcProvider();
      const pausedWallet = new MeshWallet({
        networkId: 0,
        fetcher: pausedProvider,
        submitter: pausedProvider,
        key: { type: "mnemonic", words },
      });
      await pausedWallet.init();
      const pausedSettingsCbor = serializeData(
        settingsDatumToData({
          current: protocolSettingsData(true),
          next: null,
          nextApply: null,
        }),
        "Mesh",
      );
      pausedProvider.addUTxOs([
        ...baseWalletUtxos,
        {
          input: { txHash: "33".repeat(32), outputIndex: 0 },
          output: {
            address: ref.address,
            amount: [
              { unit: "lovelace", quantity: "2000000" },
              { unit: ref.policyId + ref.tokenName, quantity: "1" },
            ],
            plutusData: pausedSettingsCbor,
          },
        },
        escrowUtxo,
      ]);

      const pausedContract = new FargoEscrowContract({
        provider: pausedProvider,
        network: "preprod",
        wallet: pausedWallet,
        settings: ref,
      });
      await expect(
        pausedContract.releasePayment({
          escrowUtxo,
          buyerPkh,
          sellerAddress: addr,
          amount: 5_000_000n,
        }),
      ).rejects.toThrow(/script evaluation failed/i);
    },
  );
});
