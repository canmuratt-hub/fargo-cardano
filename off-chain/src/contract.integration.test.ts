import { existsSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import { deserializeAddress, MeshWallet, YaciProvider, type BuiltTx } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { FargoEscrowContract, hasBundledBlueprint } from "./contract.js";
import { resolveNetwork, waitForTx, waitUntil } from "./node.js";
import { launchSettings, ProtocolSettings } from "./settings.js";

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();
const requireDevnet = (process.env.CARDANO_INIT_REQUIRE_DEVNET ?? "").trim() !== "";

if (requireDevnet && indexerUrl !== "" && !hasBundledBlueprint()) {
  describe("FARGO Escrow + ContractsLibrary Settings on a Yaci devnet", () => {
    it("must run under CARDANO_INIT_REQUIRE_DEVNET (devnet is live)", () => {
      throw new Error(
        "Devnet is live but no bundled blueprint — build the on-chain component first.",
      );
    });
  });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function signAndSubmit(built: BuiltTx): Promise<string> {
  await built.sign();
  await built.submit();
  return built.txHash;
}

async function poll<T>(
  fn: () => Promise<T>,
  ok: (v: T) => boolean,
  tries = 60,
  ms = 1000,
): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await fn();
    if (ok(last)) return last;
    await wait(ms);
  }
  throw new Error("timed out waiting for the devnet to reach the expected state");
}

(canRun ? describe : describe.skip)("FARGO Escrow + ContractsLibrary Settings on a Yaci devnet", () => {
  it("releases escrow payment only while ContractsLibrary Settings is not paused", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);

    const brewed = MeshWallet.brew();
    const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
    const wallet = new MeshWallet({
      networkId: 0,
      fetcher: provider,
      submitter: provider,
      key: { type: "mnemonic", words },
    });
    await wallet.init();
    const address = await wallet.getChangeAddress();
    const buyerPkh = deserializeAddress(address).pubKeyHash;

    await provider.addressTopup(address, "10");
    await provider.addressTopup(address, "10000");
    await provider.addressTopup(address, "10000");
    await poll(
      () => provider.fetchAddressUTxOs(address),
      (utxos) => utxos.length >= 3,
    );

    const network = await resolveNetwork(
      {
        network: "preview",
        networkId: 0,
        provider: { kind: "yaci", url: indexerUrl, adminUrl },
        mnemonic: words,
      },
      provider,
    );
    const settingsInput = { provider, wallet, network };

    const launch = await launchSettings({ ...settingsInput, applyDelay: 0 });
    await waitForTx(provider, await signAndSubmit(launch.built));
    const settings = new ProtocolSettings({ ...settingsInput, deployment: launch.deployment });
    expect(await settings.read()).toEqual({ paused: false, pending: null });

    const contract = new FargoEscrowContract({
      provider,
      network,
      wallet,
      settings: settings.ref,
    });

    const setPaused = async (paused: boolean) => {
      const proposal = await settings.proposePaused(paused);
      await waitForTx(provider, await signAndSubmit(proposal.built));
      await waitUntil(provider, proposal.applyAfter);
      await waitForTx(provider, await signAndSubmit(await settings.apply()));
      expect(await settings.read()).toEqual({ paused, pending: null });
    };

    const lock = await contract.lockPayment({
      buyerPkh,
      sellerAddress: address,
      amount: 5_000_000n,
      orderId: "ORD-DEVNET-001",
      deadlinePosix: Date.now() + 3_600_000,
    });
    await waitForTx(provider, await signAndSubmit(lock));
    const escrowUtxo = await contract.getEscrowUtxo(lock.txHash);
    expect(escrowUtxo).toBeDefined();

    await setPaused(true);
    await expect(
      contract.releasePayment({
        escrowUtxo: escrowUtxo!,
        buyerPkh,
        sellerAddress: address,
        amount: 5_000_000n,
      }),
    ).rejects.toThrow();

    await setPaused(false);
    const release = await contract.releasePayment({
      escrowUtxo: escrowUtxo!,
      buyerPkh,
      sellerAddress: address,
      amount: 5_000_000n,
    });
    const releaseHash = await signAndSubmit(release);
    await waitForTx(provider, releaseHash);
    expect(releaseHash).toMatch(/^[0-9a-f]{64}$/);
  }, 600_000);
});
