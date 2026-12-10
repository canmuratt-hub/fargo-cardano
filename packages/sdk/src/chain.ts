// SPDX-License-Identifier: Apache-2.0
//
// Server-side Cardano Preprod verification for the FARGO gateway: confirms
// that a lock tx really paid the order amount to the escrow script, and that a
// release/refund tx really consumed that escrow UTxO.

import { BLOCKFROST_PREPROD_URL } from "@fargo/cardano";
import type { ChainVerificationStatus, StoreOrder } from "./store.js";

export interface ChainCheck {
  readonly status: Exclude<ChainVerificationStatus, "dry-run" | "client-reported"> | "failed";
  readonly note?: string;
}

export interface EscrowChainVerifier {
  readonly kind: string;
  verifyLock(order: StoreOrder, ref: { txHash: string; outputIndex: number }): Promise<ChainCheck>;
  verifySettlement(order: StoreOrder, txHash: string): Promise<ChainCheck>;
}

export interface BlockfrostVerifierOptions {
  readonly projectId: string;
  readonly scriptAddress: string;
  /** policyId + assetNameHex of tUSDrf */
  readonly tusdrfUnit: string;
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

interface BlockfrostTxUtxos {
  readonly inputs: readonly { tx_hash: string; output_index: number }[];
  readonly outputs: readonly {
    address: string;
    output_index: number;
    amount: readonly { unit: string; quantity: string }[];
    inline_datum?: string | null;
  }[];
}

export function createBlockfrostVerifier(opts: BlockfrostVerifierOptions): EscrowChainVerifier {
  const base = opts.baseUrl ?? BLOCKFROST_PREPROD_URL;
  const doFetch = opts.fetchImpl ?? globalThis.fetch;

  async function txUtxos(txHash: string): Promise<BlockfrostTxUtxos | null> {
    const res = await doFetch(`${base}/txs/${txHash}/utxos`, {
      headers: { project_id: opts.projectId },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Blockfrost ${res.status}`);
    return (await res.json()) as BlockfrostTxUtxos;
  }

  return {
    kind: "blockfrost-preprod",
    async verifyLock(order, ref) {
      const utxos = await txUtxos(ref.txHash);
      if (!utxos) return { status: "pending", note: "Transaction not indexed by Blockfrost yet" };
      const out = utxos.outputs.find((o) => o.output_index === ref.outputIndex);
      if (!out || out.address !== opts.scriptAddress) {
        return { status: "failed", note: "Output is not locked at the FARGO escrow script address" };
      }
      const qty = BigInt(out.amount.find((a) => a.unit === opts.tusdrfUnit)?.quantity ?? "0");
      if (qty < BigInt(order.amount)) {
        return { status: "failed", note: `Locked ${qty} < order amount ${order.amount}` };
      }
      if (!out.inline_datum) return { status: "failed", note: "Escrow output has no inline EscrowDatum" };
      return { status: "on-chain", note: `Verified via Blockfrost (${qty} base units locked)` };
    },
    async verifySettlement(order, txHash) {
      const utxos = await txUtxos(txHash);
      if (!utxos) return { status: "pending", note: "Transaction not indexed by Blockfrost yet" };
      const spendsEscrow = utxos.inputs.some(
        (i) => i.tx_hash === order.lock?.txHash && i.output_index === order.lock?.outputIndex,
      );
      return spendsEscrow
        ? { status: "on-chain", note: "Settlement consumed the escrow UTxO" }
        : { status: "failed", note: "Transaction does not spend this order's escrow UTxO" };
    },
  };
}
