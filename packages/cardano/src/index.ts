// SPDX-License-Identifier: Apache-2.0
//
// @fargo/cardano — delivery-confirmed tUSDrf escrow on Cardano Preprod.
//
//   const { backend } = await createCardanoEscrowClient({ blockfrostProjectId });
//   await backend.connectWallet("lace");
//   await backend.mintTestUsdrf(toBaseUnits(500));
//   const lock = await backend.lockOrderPayment({ orderId, sellerAddress, amount, deadlinePosix });
//   await backend.releaseOrderPayment({ lock, sellerAddress });   // or refundOrderPayment({ lock })
//
// Without a Blockfrost key (or before `npm run aiken:build`), the client falls
// back to the clearly-labelled Local Testnet Emulator / Dry-Run backend.

import { loadEscrowBlueprint } from "./blueprint.js";
import { DryRunEscrowBackend } from "./emulator.js";
import type {
  CardanoEscrowBackend,
  LockOrderParams,
  LockResult,
  SpendOrderParams,
  TxResult,
  WalletSession,
} from "./types.js";
import { CardanoEscrowError } from "./types.js";

export * from "./core.js";
export * from "./types.js";
export * from "./wallet.js";
export {
  ESCROW_VALIDATOR_TITLE,
  TUSDRF_POLICY_TITLE,
  loadEscrowBlueprint,
  type CompiledScript,
  type EscrowBlueprint,
} from "./blueprint.js";
export {
  DRY_RUN_ESCROW_SCRIPT_HASH,
  DRY_RUN_SELLER_ADDRESS,
  DRY_RUN_SELLER_PKH,
  DRY_RUN_TUSDRF_POLICY_ID,
  DryRunEscrowBackend,
  type DryRunOptions,
} from "./emulator.js";

export interface CardanoClientConfig {
  /** VITE_BLOCKFROST_PREPROD_KEY — enables real Preprod mode via Blockfrost / Demeter */
  readonly blockfrostProjectId?: string;
  readonly blockfrostUrl?: string;
  /** VITE_KOIOS_PREPROD_TOKEN — enables real Preprod mode via Koios (pass token or "public") */
  readonly koiosApiToken?: string;
  readonly koiosUrl?: string;
  /** Force the emulator even when a key is present */
  readonly forceDryRun?: boolean;
  readonly tusdrfPolicyId?: string;
  readonly tusdrfAssetNameHex?: string;
  /** Emulator persistence */
  readonly dryRunState?: string;
  readonly onDryRunStateChange?: (serialized: string) => void;
}

export interface CardanoClient {
  readonly backend: CardanoEscrowBackend;
  /** Why the client is in dry-run mode (undefined in preprod mode) */
  readonly fallbackReason?: string;
}

function createDryRun(cfg: CardanoClientConfig): DryRunEscrowBackend {
  const bp = loadEscrowBlueprint();
  return new DryRunEscrowBackend({
    escrowScriptHash: bp.escrow?.hash,
    tusdrfPolicyId: cfg.tusdrfPolicyId || bp.tusdrfPolicyId,
    tusdrfAssetNameHex: cfg.tusdrfAssetNameHex,
    state: cfg.dryRunState,
    onStateChange: cfg.onDryRunStateChange,
  });
}

export async function createCardanoEscrowClient(
  cfg: CardanoClientConfig = {},
): Promise<CardanoClient> {
  if (cfg.forceDryRun) {
    return { backend: createDryRun(cfg), fallbackReason: "Dry-Run mode selected" };
  }
  if (!cfg.blockfrostProjectId && !cfg.koiosApiToken) {
    return {
      backend: createDryRun(cfg),
      fallbackReason: "VITE_BLOCKFROST_PREPROD_KEY / VITE_KOIOS_PREPROD_TOKEN is not set",
    };
  }
  if (!loadEscrowBlueprint().compiled) {
    return {
      backend: createDryRun(cfg),
      fallbackReason: "plutus.json is not compiled yet (npm run aiken:build)",
    };
  }
  try {
    const { LucidPreprodBackend } = await import("./lucid-backend.js");
    const backend = await LucidPreprodBackend.create({
      blockfrostProjectId: cfg.blockfrostProjectId,
      blockfrostUrl: cfg.blockfrostUrl,
      koiosApiToken: cfg.koiosApiToken,
      koiosUrl: cfg.koiosUrl,
      tusdrfPolicyId: cfg.tusdrfPolicyId,
      tusdrfAssetNameHex: cfg.tusdrfAssetNameHex,
    });
    return { backend };
  } catch (err) {
    return {
      backend: createDryRun(cfg),
      fallbackReason: `Preprod backend failed to start: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ---------------------------------------------------------------------------
// Module-level convenience API (spec: connectLaceWallet, mintTestUsdrf,
// lockOrderPayment, releaseOrderPayment, refundOrderPayment)
// ---------------------------------------------------------------------------

let active: CardanoClient | null = null;

export async function configureCardano(cfg: CardanoClientConfig = {}): Promise<CardanoClient> {
  active = await createCardanoEscrowClient(cfg);
  return active;
}

function requireBackend(): CardanoEscrowBackend {
  if (!active) {
    throw new CardanoEscrowError("NOT_CONNECTED", "Call configureCardano() first.");
  }
  return active.backend;
}

export function connectLaceWallet(preferred = "lace"): Promise<WalletSession> {
  return requireBackend().connectWallet(preferred);
}

export function mintTestUsdrf(amount: bigint): Promise<TxResult> {
  return requireBackend().mintTestUsdrf(amount);
}

export function lockOrderPayment(params: LockOrderParams): Promise<LockResult> {
  return requireBackend().lockOrderPayment(params);
}

export function releaseOrderPayment(params: SpendOrderParams): Promise<TxResult> {
  return requireBackend().releaseOrderPayment(params);
}

export function refundOrderPayment(params: SpendOrderParams): Promise<TxResult> {
  return requireBackend().refundOrderPayment(params);
}
