// SPDX-License-Identifier: Apache-2.0
//
// FARGO order API client. Uses the Node gateway (packages/sdk server-cli,
// default http://localhost:8787) when reachable; otherwise runs the very same
// EscrowOrderStore state machine in the browser (localStorage), so the demo
// works on static hosting too.

import {
  type ChainVerificationStatus,
  type CreateStoreOrderInput,
  EscrowOrderStore,
  type FargoEscrowWebhookPayload,
  type OrderPersistence,
  type StoreOrder,
  buildEscrowWebhookPayload,
  createSignedEscrowWebhook,
} from "@fargo/sdk";

export interface SignedEvent {
  readonly signatureHeader: string;
  readonly payload: FargoEscrowWebhookPayload;
}

export interface OrderMutation {
  readonly order: StoreOrder;
  readonly webhook?: SignedEvent;
}

export interface LockBody {
  readonly txHash: string;
  readonly outputIndex: number;
  readonly deadlinePosix: number;
  readonly scriptAddress: string;
  /** Result of the browser's own chain check (in-browser registry only) */
  readonly clientVerification?: ChainVerificationStatus;
}

export interface OrderApi {
  readonly kind: "gateway" | "in-browser";
  readonly baseUrl?: string;
  list(): Promise<StoreOrder[]>;
  create(input: CreateStoreOrderInput): Promise<OrderMutation>;
  lock(id: string, body: LockBody): Promise<OrderMutation>;
  ship(id: string, body?: { carrier?: string; trackingCode?: string }): Promise<OrderMutation>;
  release(id: string, txHash: string): Promise<OrderMutation>;
  refund(id: string, txHash: string): Promise<OrderMutation>;
}

class GatewayOrderApi implements OrderApi {
  public readonly kind = "gateway" as const;
  constructor(public readonly baseUrl: string) {}

  private async call<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(json.error ?? `FARGO API ${res.status}`);
    return json as T;
  }

  async list() {
    return (await this.call<{ orders: StoreOrder[] }>("/v1/store/orders")).orders;
  }
  create(input: CreateStoreOrderInput) {
    return this.call<OrderMutation>("/v1/store/orders", input);
  }
  lock(id: string, body: LockBody) {
    const { clientVerification: _ignored, ...rest } = body;
    return this.call<OrderMutation>(`/v1/store/orders/${encodeURIComponent(id)}/lock`, rest);
  }
  ship(id: string, body: { carrier?: string; trackingCode?: string } = {}) {
    return this.call<OrderMutation>(`/v1/store/orders/${encodeURIComponent(id)}/ship`, body);
  }
  release(id: string, txHash: string) {
    return this.call<OrderMutation>(`/v1/store/orders/${encodeURIComponent(id)}/release`, { txHash });
  }
  refund(id: string, txHash: string) {
    return this.call<OrderMutation>(`/v1/store/orders/${encodeURIComponent(id)}/refund`, { txHash });
  }
}

const LOCAL_ORDERS_KEY = "fargo.store.orders.v1";
/** Demo-only signing secret for in-browser webhook previews (no real merchant receives them). */
const LOCAL_WEBHOOK_SECRET = "whsec_fargo_browser_demo";

function localStoragePersistence(): OrderPersistence {
  return {
    load() {
      try {
        const raw = window.localStorage.getItem(LOCAL_ORDERS_KEY);
        return raw ? (JSON.parse(raw) as StoreOrder[]) : [];
      } catch {
        return [];
      }
    },
    save(orders) {
      try {
        window.localStorage.setItem(LOCAL_ORDERS_KEY, JSON.stringify(orders));
      } catch {
        // storage full or disabled: keep in memory only
      }
    },
  };
}

class InBrowserOrderApi implements OrderApi {
  public readonly kind = "in-browser" as const;
  private readonly store = new EscrowOrderStore({ persistence: localStoragePersistence() });

  private async signed(order: StoreOrder): Promise<OrderMutation> {
    const w = await createSignedEscrowWebhook(buildEscrowWebhookPayload(order), LOCAL_WEBHOOK_SECRET);
    return { order, webhook: { signatureHeader: w.signatureHeader, payload: w.payload } };
  }

  private run<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      throw err instanceof Error ? new Error(err.message) : err;
    }
  }

  async list() {
    return this.store.list();
  }
  async create(input: CreateStoreOrderInput) {
    return this.signed(this.run(() => this.store.create(input)));
  }
  async lock(id: string, body: LockBody) {
    const order = this.store.get(id);
    const verification: ChainVerificationStatus =
      order.network === "dry-run" ? "dry-run" : (body.clientVerification ?? "client-reported");
    return this.signed(
      this.run(() =>
        this.store.recordLock(id, {
          txHash: body.txHash,
          outputIndex: body.outputIndex,
          deadlinePosix: body.deadlinePosix,
          scriptAddress: body.scriptAddress,
          verification,
          note: verification === "on-chain" ? "Verified by the buyer's browser via Blockfrost" : undefined,
        }),
      ),
    );
  }
  async ship(id: string, body: { carrier?: string; trackingCode?: string } = {}) {
    return this.signed(this.run(() => this.store.markShipped(id, body)));
  }
  async release(id: string, txHash: string) {
    const order = this.store.get(id);
    return this.signed(
      this.run(() =>
        this.store.recordRelease(id, txHash, order.network === "dry-run" ? "dry-run" : "client-reported"),
      ),
    );
  }
  async refund(id: string, txHash: string) {
    const order = this.store.get(id);
    return this.signed(
      this.run(() =>
        this.store.recordRefund(id, txHash, order.network === "dry-run" ? "dry-run" : "client-reported"),
      ),
    );
  }
}

export const DEFAULT_GATEWAY_URL = "http://localhost:8787";

/** Pings the gateway briefly; falls back to the in-browser registry. */
export async function detectOrderApi(
  baseUrl: string = import.meta.env.VITE_FARGO_GATEWAY_URL || DEFAULT_GATEWAY_URL,
): Promise<OrderApi> {
  try {
    const res = await fetch(`${baseUrl}/v1/store/config`, { signal: AbortSignal.timeout(1_200) });
    if (res.ok) return new GatewayOrderApi(baseUrl);
  } catch {
    // offline / CSP-blocked / static hosting
  }
  return new InBrowserOrderApi();
}
