// SPDX-License-Identifier: Apache-2.0
//
// FARGO store order registry: the lifecycle of an escrow-backed order
//   draft -> locked -> shipped -> released
//                 \-----------\-> refunded (only after deadline)
// Browser-safe (no node: imports) so the web app can run the same state
// machine in-browser when the gateway is offline. File persistence lives in
// store-file.ts (Node only).

import {
  ESCROW_DEADLINE_MS,
  type EscrowDeadlineMode,
  PREPROD_NETWORK_ID,
  TUSDRF_TICKER,
  parseShelleyAddress,
  toBaseUnits,
} from "@fargo/cardano";

export type StoreOrderStatus = "draft" | "locked" | "shipped" | "released" | "refunded";
export type StoreNetwork = "preprod" | "dry-run";
/**
 * on-chain:        verified against Cardano Preprod (Blockfrost)
 * pending:         tx not indexed yet — re-verify shortly
 * client-reported: preprod order but the gateway has no chain verifier configured
 * dry-run:         local emulator transaction (not on-chain)
 */
export type ChainVerificationStatus = "on-chain" | "pending" | "client-reported" | "dry-run";

export interface StoreOrderItem {
  readonly sku: string;
  readonly name: string;
  /** Decimal tUSDrf string, e.g. "100" or "24.5" */
  readonly unitPrice: string;
  readonly quantity: number;
}

export interface StoreOrderEvent {
  readonly type: "created" | "locked" | "lock-verified" | "shipped" | "released" | "refunded";
  readonly at: string;
  readonly txHash?: string;
  readonly note?: string;
}

export interface StoreOrderZk {
  readonly commitmentHex: string;
  readonly nullifierHex?: string;
  readonly merchantSlug?: string;
}

export interface StoreOrderLock {
  readonly txHash: string;
  readonly outputIndex: number;
  readonly verification: ChainVerificationStatus;
  readonly scriptAddress?: string;
  readonly note?: string;
  readonly at: string;
}

export interface StoreOrderSettlement {
  readonly kind: "release" | "refund";
  readonly txHash: string;
  readonly verification: ChainVerificationStatus;
  readonly note?: string;
  readonly at: string;
}

export interface StoreOrder {
  readonly id: string;
  readonly status: StoreOrderStatus;
  readonly network: StoreNetwork;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly buyerAddress: string;
  readonly sellerAddress: string;
  readonly items: readonly StoreOrderItem[];
  /** Total in tUSDrf base units (6 decimals), integer string */
  readonly amount: string;
  readonly currency: typeof TUSDRF_TICKER;
  readonly deadlineMode: EscrowDeadlineMode;
  /** POSIX ms written into EscrowDatum.deadline_posix */
  readonly deadlinePosix: number;
  readonly zk?: StoreOrderZk;
  readonly lock?: StoreOrderLock;
  readonly shipment?: { readonly at: string; readonly carrier?: string; readonly trackingCode?: string };
  readonly settlement?: StoreOrderSettlement;
  readonly events: readonly StoreOrderEvent[];
}

export interface CreateStoreOrderInput {
  readonly buyerAddress: string;
  readonly sellerAddress: string;
  readonly items: readonly StoreOrderItem[];
  readonly network?: StoreNetwork;
  readonly deadlineMode?: EscrowDeadlineMode;
  readonly zk?: StoreOrderZk;
}

export interface OrderPersistence {
  load(): readonly StoreOrder[];
  save(orders: readonly StoreOrder[]): void;
}

export class StoreOrderError extends Error {
  public readonly status: 400 | 404 | 409 | 422;
  constructor(status: 400 | 404 | 409 | 422, message: string) {
    super(message);
    this.name = "StoreOrderError";
    this.status = status;
  }
}

const TX_HASH_RE = /^[0-9a-f]{64}$/;
const HEX32_RE = /^[0-9a-f]{64}$/;

function assertTxHash(txHash: unknown): string {
  const h = String(txHash ?? "").toLowerCase();
  if (!TX_HASH_RE.test(h)) throw new StoreOrderError(400, "txHash must be a 32-byte hex string");
  return h;
}

function assertTestnetAddress(label: string, address: unknown): string {
  const a = String(address ?? "").trim();
  try {
    const parsed = parseShelleyAddress(a);
    if (parsed.networkId !== PREPROD_NETWORK_ID) {
      throw new StoreOrderError(422, `${label} is a Mainnet address — Preprod only`);
    }
    if (parsed.payment.type !== "Key") {
      throw new StoreOrderError(422, `${label} must be a key (wallet) address`);
    }
  } catch (err) {
    if (err instanceof StoreOrderError) throw err;
    throw new StoreOrderError(400, `${label} is not a valid Cardano address`);
  }
  return a;
}

export function computeOrderAmount(items: readonly StoreOrderItem[]): bigint {
  if (!Array.isArray(items) || items.length === 0) {
    throw new StoreOrderError(400, "items must be a non-empty array");
  }
  let total = 0n;
  for (const it of items) {
    if (!it || typeof it.sku !== "string" || !it.sku || typeof it.name !== "string") {
      throw new StoreOrderError(400, "each item needs sku and name");
    }
    if (!Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 99) {
      throw new StoreOrderError(400, `invalid quantity for ${it.sku}`);
    }
    let unit: bigint;
    try {
      unit = toBaseUnits(String(it.unitPrice));
    } catch {
      throw new StoreOrderError(400, `invalid unitPrice for ${it.sku}`);
    }
    if (unit <= 0n) throw new StoreOrderError(400, `unitPrice must be > 0 for ${it.sku}`);
    total += unit * BigInt(it.quantity);
  }
  return total;
}

export class EscrowOrderStore {
  private orders = new Map<string, StoreOrder>();
  private readonly persistence?: OrderPersistence;
  private readonly now: () => number;

  constructor(options: { persistence?: OrderPersistence; now?: () => number } = {}) {
    this.persistence = options.persistence;
    this.now = options.now ?? (() => Date.now());
    for (const o of this.persistence?.load() ?? []) this.orders.set(o.id, o);
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private commit(order: StoreOrder): StoreOrder {
    this.orders.set(order.id, order);
    this.persistence?.save(this.list());
    return order;
  }

  private nextId(): string {
    const year = new Date(this.now()).getUTCFullYear();
    let seq = 1001 + this.orders.size;
    while (this.orders.has(`ORD-${year}-${seq}`)) seq += 1;
    return `ORD-${year}-${seq}`;
  }

  public list(): StoreOrder[] {
    return [...this.orders.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  public get(id: string): StoreOrder {
    const o = this.orders.get(id);
    if (!o) throw new StoreOrderError(404, `Order not found: ${id}`);
    return o;
  }

  public create(input: CreateStoreOrderInput): StoreOrder {
    const buyerAddress = assertTestnetAddress("buyerAddress", input.buyerAddress);
    const sellerAddress = assertTestnetAddress("sellerAddress", input.sellerAddress);
    const amount = computeOrderAmount(input.items);
    const deadlineMode = input.deadlineMode ?? "standard-24h";
    if (!(deadlineMode in ESCROW_DEADLINE_MS)) {
      throw new StoreOrderError(400, "deadlineMode must be jury-90s or standard-24h");
    }
    const network = input.network ?? "preprod";
    if (network !== "preprod" && network !== "dry-run") {
      throw new StoreOrderError(400, "network must be preprod or dry-run");
    }
    if (input.zk && !HEX32_RE.test(input.zk.commitmentHex)) {
      throw new StoreOrderError(400, "zk.commitmentHex must be 32 bytes hex");
    }
    const at = this.iso();
    return this.commit({
      id: this.nextId(),
      status: "draft",
      network,
      createdAt: at,
      updatedAt: at,
      buyerAddress,
      sellerAddress,
      items: input.items.map((i) => ({
        sku: i.sku,
        name: i.name,
        unitPrice: String(i.unitPrice),
        quantity: i.quantity,
      })),
      amount: amount.toString(),
      currency: TUSDRF_TICKER,
      deadlineMode,
      deadlinePosix: this.now() + ESCROW_DEADLINE_MS[deadlineMode],
      zk: input.zk,
      events: [{ type: "created", at }],
    });
  }

  /** Records (or re-verifies) the Cardano lock transaction. */
  public recordLock(
    id: string,
    lock: {
      txHash: string;
      outputIndex?: number;
      deadlinePosix?: number;
      verification: ChainVerificationStatus;
      scriptAddress?: string;
      note?: string;
    },
  ): StoreOrder {
    const order = this.get(id);
    const txHash = assertTxHash(lock.txHash);
    const outputIndex = Number(lock.outputIndex ?? 0);
    if (!Number.isInteger(outputIndex) || outputIndex < 0) {
      throw new StoreOrderError(400, "outputIndex must be a non-negative integer");
    }
    const isReverify = order.lock?.txHash === txHash;
    if (order.status !== "draft" && !(isReverify && (order.status === "locked" || order.status === "shipped"))) {
      throw new StoreOrderError(409, `Cannot lock an order in status "${order.status}"`);
    }
    const at = this.iso();
    const events = [...order.events];
    if (!isReverify) events.push({ type: "locked", at, txHash, note: lock.verification });
    if (lock.verification === "on-chain" && order.lock?.verification !== "on-chain") {
      events.push({ type: "lock-verified", at, txHash });
    }
    const deadlinePosix =
      !isReverify && lock.deadlinePosix !== undefined && Number.isFinite(lock.deadlinePosix)
        ? Number(lock.deadlinePosix)
        : order.deadlinePosix;
    return this.commit({
      ...order,
      status: isReverify ? order.status : "locked",
      updatedAt: at,
      deadlinePosix,
      lock: {
        txHash,
        outputIndex,
        verification: lock.verification,
        scriptAddress: lock.scriptAddress ?? order.lock?.scriptAddress,
        note: lock.note,
        at: order.lock?.at ?? at,
      },
      events,
    });
  }

  public markShipped(
    id: string,
    shipment: { carrier?: string; trackingCode?: string; requireOnChainLock?: boolean } = {},
  ): StoreOrder {
    const order = this.get(id);
    if (order.status !== "locked") {
      throw new StoreOrderError(409, `Cannot ship an order in status "${order.status}" (payment must be locked)`);
    }
    if (shipment.requireOnChainLock && order.network === "preprod" && order.lock?.verification !== "on-chain") {
      throw new StoreOrderError(409, "Escrow lock is not verified on-chain yet — verify before shipping");
    }
    const at = this.iso();
    return this.commit({
      ...order,
      status: "shipped",
      updatedAt: at,
      shipment: {
        at,
        carrier: shipment.carrier?.slice(0, 64),
        trackingCode: shipment.trackingCode?.slice(0, 64),
      },
      events: [...order.events, { type: "shipped", at, note: shipment.carrier }],
    });
  }

  private settle(
    id: string,
    kind: "release" | "refund",
    txHashRaw: string,
    verification: ChainVerificationStatus,
    note?: string,
  ): StoreOrder {
    const order = this.get(id);
    const txHash = assertTxHash(txHashRaw);
    if (order.settlement?.txHash === txHash && order.settlement.kind === kind) {
      // idempotent re-verify
      return this.commit({ ...order, settlement: { ...order.settlement, verification, note } });
    }
    if (order.status !== "locked" && order.status !== "shipped") {
      throw new StoreOrderError(409, `Cannot ${kind} an order in status "${order.status}"`);
    }
    if (kind === "refund" && this.now() <= order.deadlinePosix) {
      throw new StoreOrderError(409, "Refund is only possible after the escrow deadline");
    }
    const at = this.iso();
    return this.commit({
      ...order,
      status: kind === "release" ? "released" : "refunded",
      updatedAt: at,
      settlement: { kind, txHash, verification, note, at },
      events: [...order.events, { type: kind === "release" ? "released" : "refunded", at, txHash }],
    });
  }

  public recordRelease(id: string, txHash: string, verification: ChainVerificationStatus, note?: string): StoreOrder {
    return this.settle(id, "release", txHash, verification, note);
  }

  public recordRefund(id: string, txHash: string, verification: ChainVerificationStatus, note?: string): StoreOrder {
    return this.settle(id, "refund", txHash, verification, note);
  }

  /** Demo helper: wipe all orders. */
  public clear(): void {
    this.orders.clear();
    this.persistence?.save([]);
  }
}
