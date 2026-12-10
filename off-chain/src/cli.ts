import { deserializeAddress } from "@meshsdk/core";

import { getBundledValidators, hasBundledBlueprint } from "./contract.js";
import {
  createEscrowContractFromEnv,
  createWalletFromEnv,
  DEPLOYMENT_FILE,
  type GiftCardEnv,
  loadDeployment,
  loadEnv,
  resolveNetwork,
  saveDeployment,
  topupOnDevnet,
  waitForTx,
  waitUntil,
} from "./node.js";
import { launchSettings } from "./settings.js";

// CLI entry point for FARGO Escrow + ContractsLibrary Settings management:
//   npm start                                 # status: blueprint + env + settings
//   npx tsx src/cli.ts settings-init [delayMs] # launch ContractsLibrary Settings
//   npx tsx src/cli.ts pause | unpause         # propose + apply pause_protocol
//   npx tsx src/cli.ts mint-tusdrf <amount>    # mint demo tUSDrf stablecoins
//   npx tsx src/cli.ts lock <orderId> <lovelace>
//   npx tsx src/cli.ts release <lockTxHash> <lovelace>

async function printStatus(): Promise<void> {
  if (!hasBundledBlueprint()) {
    console.log("No blueprint bundled.");
    console.log(
      "Build the on-chain component first:  just -f ../on-chain/Justfile build",
    );
    return;
  }

  const { managedEscrow, escrow, tusdrfFaucet } = getBundledValidators();
  console.log("Bundled FARGO on-chain blueprint (Plutus V3):");
  console.log(`  managed_escrow (spend, ContractsLibrary): ${managedEscrow.length} hex chars`);
  console.log(`  escrow         (spend, standalone):       ${escrow.length} hex chars`);
  console.log(`  tusdrf_faucet  (mint, demo USDrf):        ${tusdrfFaucet.length} hex chars`);
  console.log("");

  const env = loadEnv();
  if (!env.ok) {
    console.log("To submit transactions, set the following (see .env.example):");
    for (const key of env.missing) console.log(`  - ${key}`);
    return;
  }

  const deployment = loadDeployment();
  if (deployment === null) {
    console.log("Environment ready. No ContractsLibrary Settings instance yet; launch one with:");
    console.log("  npx tsx src/cli.ts settings-init");
    return;
  }
  const { settings } = await createEscrowContractFromEnv({ env: env.env, deployment });
  try {
    const state = await settings.read();
    console.log(`ContractsLibrary Settings: pause_protocol = ${state.paused}`);
    if (state.pending) {
      const at = new Date(state.pending.applyAfter).toISOString();
      console.log(`  pending: pause_protocol = ${state.pending.paused} (apply after ${at})`);
    }
  } catch (err) {
    console.log(err instanceof Error ? err.message : String(err));
  }
}

function requireEnv(): GiftCardEnv {
  if (!hasBundledBlueprint()) {
    throw new Error(
      "No blueprint bundled. Build on-chain first: " +
        "just -f ../on-chain/Justfile build",
    );
  }
  const env = loadEnv();
  if (!env.ok) {
    throw new Error(
      `Missing required configuration: ${env.missing.join(", ")}. ` +
        "See .env.example.",
    );
  }
  return env.env;
}

async function connect() {
  const env = requireEnv();
  const deployment = loadDeployment();
  if (deployment === null) {
    throw new Error(
      `No Settings instance (${DEPLOYMENT_FILE} missing). Launch one first: ` +
        "npx tsx src/cli.ts settings-init",
    );
  }
  return createEscrowContractFromEnv({ env, deployment });
}

async function settingsInit(applyDelay: number): Promise<void> {
  const env = requireEnv();
  const { wallet, provider } = await createWalletFromEnv(env);
  const address = await wallet.getChangeAddress();
  if (await topupOnDevnet(provider, address, "10000")) {
    console.log(`Funded ${address.slice(0, 20)}… from the devnet faucet.`);
  }

  const { built, deployment } = await launchSettings({
    provider,
    wallet,
    network: await resolveNetwork(env, provider),
    applyDelay,
  });
  await built.sign();
  await built.submit();
  const { txHash } = built;
  await waitForTx(provider, txHash, address);
  saveDeployment(deployment);

  console.log("ContractsLibrary Settings launched with pause_protocol = false.");
  console.log(`  tx: ${txHash}`);
  console.log(`  saved to ${DEPLOYMENT_FILE}; managed_escrow is bound to it.`);
}

async function setPaused(paused: boolean): Promise<void> {
  const { settings, provider, wallet } = await connect();
  const address = await wallet.getChangeAddress();

  const state = await settings.read();
  if (state.paused === paused && state.pending === null) {
    console.log(`Already pause_protocol = ${paused}; nothing to do.`);
    return;
  }

  let applyAfter: number;
  if (state.pending?.paused === paused) {
    applyAfter = state.pending.applyAfter;
    console.log(`pause_protocol = ${paused} is already proposed; applying it.`);
  } else {
    const proposal = await settings.proposePaused(paused);
    await proposal.built.sign();
    await proposal.built.submit();
    const proposeTx = proposal.built.txHash;
    console.log(`Proposed pause_protocol = ${paused}.`);
    console.log(`  tx: ${proposeTx}`);
    await waitForTx(provider, proposeTx, address);
    applyAfter = proposal.applyAfter;
  }

  console.log(`Waiting until ${new Date(applyAfter).toISOString()} to apply it…`);
  await waitUntil(provider, applyAfter);

  const apply = await settings.apply();
  await apply.sign();
  await apply.submit();
  const applyTx = apply.txHash;
  await waitForTx(provider, applyTx, address);
  console.log(`Applied: pause_protocol = ${paused}.`);
  console.log(`  tx: ${applyTx}`);
}

async function mintTusdrf(units: string): Promise<void> {
  const { contract, wallet, provider } = await connect();
  const address = await wallet.getChangeAddress();
  await topupOnDevnet(provider, address, "10000");

  const built = await contract.mintTestUsdrf(BigInt(units));
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, address);
  console.log(`Minted ${units} base units of tUSDrf. tx: ${built.txHash}`);
}

async function lock(orderId: string, lovelace: string): Promise<void> {
  const { contract, wallet, provider } = await connect();
  const address = await wallet.getChangeAddress();
  await topupOnDevnet(provider, address, "10000");
  const buyerPkh = deserializeAddress(address).pubKeyHash;

  const built = await contract.lockPayment({
    buyerPkh,
    sellerAddress: address,
    amount: BigInt(lovelace),
    orderId,
    deadlinePosix: Date.now() + 3_600_000,
  });
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, address);
  console.log(`Escrow order "${orderId}" locked. tx: ${built.txHash}`);
}

async function release(lockTxHash: string, lovelace: string): Promise<void> {
  const { contract, provider, wallet } = await connect();
  const address = await wallet.getChangeAddress();
  const buyerPkh = deserializeAddress(address).pubKeyHash;

  const escrowUtxo = await contract.getEscrowUtxo(lockTxHash);
  if (!escrowUtxo) {
    throw new Error(`No escrow UTxO found in tx ${lockTxHash}.`);
  }

  const built = await contract.releasePayment({
    escrowUtxo,
    buyerPkh,
    sellerAddress: address,
    amount: BigInt(lovelace),
  });
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, address);
  console.log(`Escrow payment released to seller. tx: ${built.txHash}`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case undefined:
    case "status":
      await printStatus();
      break;
    case "settings-init": {
      const delay = Number(args[0] ?? "0");
      if (!Number.isSafeInteger(delay) || delay < 0) {
        throw new Error("usage: settings-init [applyDelayMs]");
      }
      await settingsInit(delay);
      break;
    }
    case "pause":
      await setPaused(true);
      break;
    case "unpause":
      await setPaused(false);
      break;
    case "mint-tusdrf":
      if (args.length < 1) throw new Error("usage: mint-tusdrf <baseUnits>");
      await mintTusdrf(args[0]!);
      break;
    case "lock":
      if (args.length < 2) throw new Error("usage: lock <orderId> <lovelace>");
      await lock(args[0]!, args[1]!);
      break;
    case "release":
      if (args.length < 2) throw new Error("usage: release <lockTxHash> <lovelace>");
      await release(args[0]!, args[1]!);
      break;
    default:
      throw new Error(
        `Unknown command "${command}". ` +
          "Use: status | settings-init | pause | unpause | mint-tusdrf | lock | release",
      );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
