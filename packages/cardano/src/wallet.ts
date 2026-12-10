// SPDX-License-Identifier: Apache-2.0
//
// CIP-30 wallet discovery: Lace first, Eternl / Nami as fallbacks.

import { CardanoEscrowError } from "./types.js";

export const PREFERRED_WALLETS = ["lace", "eternl", "nami"] as const;

export interface Cip30Provider {
  readonly name?: string;
  readonly icon?: string;
  readonly apiVersion?: string;
  enable(): Promise<Cip30Api>;
  isEnabled?(): Promise<boolean>;
}

/** Subset of the CIP-30 API that FARGO uses (structurally compatible with Lucid's WalletApi). */
export interface Cip30Api {
  getNetworkId(): Promise<number>;
  getUtxos(): Promise<string[] | undefined>;
  getBalance(): Promise<string>;
  getUsedAddresses(): Promise<string[]>;
  getUnusedAddresses(): Promise<string[]>;
  getChangeAddress(): Promise<string>;
  getRewardAddresses(): Promise<string[]>;
  signTx(tx: string, partialSign: boolean): Promise<string>;
  signData(address: string, payload: string): Promise<{ signature: string; key: string }>;
  submitTx(tx: string): Promise<string>;
  getCollateral?(): Promise<string[] | undefined>;
  experimental?: unknown;
}

export interface DetectedWallet {
  readonly key: string;
  readonly name: string;
  readonly icon?: string;
}

function cardanoNamespace(): Record<string, Cip30Provider> | undefined {
  const g = globalThis as unknown as { cardano?: Record<string, Cip30Provider> };
  return g.cardano;
}

export function detectCip30Wallets(): DetectedWallet[] {
  const ns = cardanoNamespace();
  if (!ns) return [];
  return PREFERRED_WALLETS.filter((k) => typeof ns[k]?.enable === "function").map((k) => ({
    key: k,
    name: ns[k]?.name ?? k,
    icon: ns[k]?.icon,
  }));
}

/**
 * Enables the preferred CIP-30 wallet (window.cardano.lace by default) and
 * enforces Testnet (network id 0).
 */
export async function enableCip30Wallet(
  preferred: string = "lace",
): Promise<{ key: string; api: Cip30Api }> {
  const ns = cardanoNamespace();
  const order = [preferred, ...PREFERRED_WALLETS.filter((w) => w !== preferred)];
  const key = order.find((k) => typeof ns?.[k]?.enable === "function");
  if (!ns || !key) {
    throw new CardanoEscrowError(
      "WALLET_NOT_FOUND",
      "No CIP-30 wallet found. Install Lace (lace.io) and switch it to Preprod, or use Dry-Run mode.",
    );
  }
  let api: Cip30Api;
  try {
    api = await ns[key]!.enable();
  } catch (err) {
    throw new CardanoEscrowError(
      "USER_DECLINED",
      `Wallet connection was declined: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const networkId = await api.getNetworkId();
  if (networkId !== 0) {
    throw new CardanoEscrowError(
      "WRONG_NETWORK",
      "Your wallet is on Mainnet. FARGO's demo runs on Cardano Preprod Testnet only — switch Lace to Preprod (Settings → Network).",
    );
  }
  return { key, api };
}
