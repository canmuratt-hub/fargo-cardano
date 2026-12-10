import { describe, expect, it } from "vitest";

import {
  FargoEscrowContract,
  getBundledValidators,
  hasBundledBlueprint,
  type SettingsRef,
  TUSDRF_TOKEN_NAME_HEX,
} from "./contract.js";
import { settingsRefFor } from "./settings.js";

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
});
