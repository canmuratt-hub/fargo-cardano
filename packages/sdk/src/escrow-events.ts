// SPDX-License-Identifier: Apache-2.0

import { cardanoscanTxUrl } from "@fargo/cardano";
import type { StoreOrder } from "./store.js";
import type { FargoEscrowEventType, FargoEscrowWebhookPayload } from "./webhooks.js";

const EVENT_BY_STATUS: Record<StoreOrder["status"], FargoEscrowEventType> = {
  draft: "fargo.escrow.created",
  locked: "fargo.escrow.locked",
  shipped: "fargo.escrow.shipped",
  released: "fargo.escrow.released",
  refunded: "fargo.escrow.refunded",
};

/** Maps an order's current state to its merchant webhook payload. */
export function buildEscrowWebhookPayload(
  order: StoreOrder,
  issuedAt = new Date().toISOString(),
): FargoEscrowWebhookPayload {
  const eventType = EVENT_BY_STATUS[order.status];
  const latestTx = order.settlement?.txHash ?? order.lock?.txHash;
  return {
    eventId: `evt_${order.id}_${order.status}_${order.events.length}`,
    eventType,
    issuedAt,
    orderId: order.id,
    status: order.status,
    network: order.network,
    amount: order.amount,
    currency: order.currency,
    deadlinePosix: order.deadlinePosix,
    cardano: {
      lockTxHash: order.lock?.txHash,
      lockOutputIndex: order.lock?.outputIndex,
      lockVerification: order.lock?.verification,
      settlementTxHash: order.settlement?.txHash,
      explorerUrl:
        latestTx && order.network === "preprod" ? cardanoscanTxUrl(latestTx) : undefined,
    },
    midnight: order.zk ? { commitmentHex: order.zk.commitmentHex } : undefined,
  };
}
