// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { enterpriseAddress } from "@fargo/cardano";
import { afterEach, describe, expect, it } from "vitest";
import { createBlockfrostVerifier } from "../chain.js";
import { createFargoNodeListener } from "../gateway.js";
import {
  EscrowOrderStore,
  FargoCommerceClient,
  type StoreOrder,
  StoreOrderError,
  verifyFargoWebhookSignature,
} from "../index.js";
import { createJsonFilePersistence } from "../store-file.js";

const BUYER = enterpriseAddress({ type: "Key", hash: "b0".repeat(28) });
const SELLER = enterpriseAddress({ type: "Key", hash: "5e".repeat(28) });
const MAINNET_BUYER = enterpriseAddress({ type: "Key", hash: "b0".repeat(28) }, 1);
const SCRIPT = enterpriseAddress({ type: "Script", hash: "ec".repeat(28) });
const UNIT = `${"0d".repeat(28)}745553447266`;
const TX_LOCK = "a1".repeat(32);
const TX_RELEASE = "b2".repeat(32);
const TX_REFUND = "c3".repeat(32);

const KEY_ITEM = {
  sku: "FARGO-HSK-ENT",
  name: "FARGO Hardware Security Key — Enterprise Edition",
  unitPrice: "100",
  quantity: 1,
};

let activeServer: http.Server | null = null;

afterEach(async () => {
  if (activeServer) {
    const srv = activeServer;
    activeServer = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

async function startGateway(options: Parameters<typeof createFargoNodeListener>[1]): Promise<string> {
  const server = http.createServer(createFargoNodeListener(new FargoCommerceClient(), options));
  activeServer = server;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function post(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

describe("EscrowOrderStore — escrow order state machine", () => {
  it("runs draft -> locked -> shipped -> released and computes the 100 tUSDrf total", () => {
    const store = new EscrowOrderStore();
    const draft = store.create({ buyerAddress: BUYER, sellerAddress: SELLER, items: [KEY_ITEM], network: "dry-run" });
    expect(draft.id).toMatch(/^ORD-\d{4}-1001$/);
    expect(draft.amount).toBe("100000000");
    expect(draft.status).toBe("draft");

    const locked = store.recordLock(draft.id, { txHash: TX_LOCK, outputIndex: 0, verification: "dry-run" });
    expect(locked.status).toBe("locked");
    expect(store.markShipped(draft.id, { carrier: "Yurtiçi Kargo" }).status).toBe("shipped");
    const released = store.recordRelease(draft.id, TX_RELEASE, "dry-run");
    expect(released.status).toBe("released");
    expect(released.events.map((e) => e.type)).toEqual(["created", "locked", "shipped", "released"]);

    // Terminal state: no refund / re-lock possible
    expect(() => store.recordRefund(draft.id, TX_REFUND, "dry-run")).toThrow(StoreOrderError);
    expect(() => store.recordLock(draft.id, { txHash: "d4".repeat(32), verification: "dry-run" })).toThrow(/status/);
  });

  it("allows refund only after the escrow deadline (90 s jury mode)", () => {
    let clock = 1_800_000_000_000;
    const store = new EscrowOrderStore({ now: () => clock });
    const o = store.create({
      buyerAddress: BUYER,
      sellerAddress: SELLER,
      items: [{ ...KEY_ITEM, quantity: 2 }],
      deadlineMode: "jury-90s",
    });
    expect(o.amount).toBe("200000000");
    expect(o.deadlinePosix).toBe(clock + 90_000);
    store.recordLock(o.id, { txHash: TX_LOCK, verification: "client-reported" });
    expect(() => store.recordRefund(o.id, TX_REFUND, "client-reported")).toThrow(/after the escrow deadline/);
    clock += 91_000;
    expect(store.recordRefund(o.id, TX_REFUND, "client-reported").status).toBe("refunded");
  });

  it("rejects shipping before lock, mainnet addresses and malformed tx hashes", () => {
    const store = new EscrowOrderStore();
    expect(() => store.create({ buyerAddress: MAINNET_BUYER, sellerAddress: SELLER, items: [KEY_ITEM] })).toThrow(
      /Mainnet/,
    );
    expect(() => store.create({ buyerAddress: BUYER, sellerAddress: SELLER, items: [] })).toThrow(/non-empty/);
    const o = store.create({ buyerAddress: BUYER, sellerAddress: SELLER, items: [KEY_ITEM] });
    expect(() => store.markShipped(o.id)).toThrow(/payment must be locked/);
    expect(() => store.recordLock(o.id, { txHash: "not-a-hash", verification: "pending" })).toThrow(/txHash/);
  });

  it("persists orders to a JSON file and reloads them", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fargo-store-")), "orders.json");
    const a = new EscrowOrderStore({ persistence: createJsonFilePersistence(file) });
    const o = a.create({ buyerAddress: BUYER, sellerAddress: SELLER, items: [KEY_ITEM] });
    a.recordLock(o.id, { txHash: TX_LOCK, verification: "pending" });
    const b = new EscrowOrderStore({ persistence: createJsonFilePersistence(file) });
    expect(b.get(o.id).lock?.txHash).toBe(TX_LOCK);
    expect(b.create({ buyerAddress: BUYER, sellerAddress: SELLER, items: [KEY_ITEM] }).id).not.toBe(o.id);
  });
});

describe("FARGO Gateway /v1/store/* — Cardano escrow order endpoints", () => {
  it("serves the full lifecycle with HMAC-signed fargo.escrow.* webhooks", async () => {
    const secret = "whsec_store_e2e";
    const base = await startGateway({ webhookSecret: secret });

    const created = await post(`${base}/v1/store/orders`, {
      buyerAddress: BUYER,
      sellerAddress: SELLER,
      items: [KEY_ITEM],
      network: "dry-run",
      deadlineMode: "jury-90s",
      zk: { commitmentHex: "ab".repeat(32) },
    });
    expect(created.status).toBe(201);
    const order = created.json.order as StoreOrder;
    expect(order.zk?.commitmentHex).toBe("ab".repeat(32));

    const lock = await post(`${base}/v1/store/orders/${order.id}/lock`, { txHash: TX_LOCK, outputIndex: 0 });
    expect(lock.status).toBe(200);
    expect(lock.json.order.status).toBe("locked");
    expect(lock.json.order.lock.verification).toBe("dry-run");
    expect(lock.json.webhook.payload.eventType).toBe("fargo.escrow.locked");
    expect(lock.json.webhook.payload.midnight.commitmentHex).toBe("ab".repeat(32));
    expect(
      await verifyFargoWebhookSignature(
        JSON.stringify(lock.json.webhook.payload),
        lock.json.webhook.signatureHeader,
        secret,
      ),
    ).toBe(true);

    expect((await post(`${base}/v1/store/orders/${order.id}/refund`, { txHash: TX_REFUND })).status).toBe(409);
    expect((await post(`${base}/v1/store/orders/${order.id}/ship`, { carrier: "PTT" })).json.order.status).toBe(
      "shipped",
    );
    const release = await post(`${base}/v1/store/orders/${order.id}/release`, { txHash: TX_RELEASE });
    expect(release.json.order.status).toBe("released");
    expect(release.json.webhook.payload.eventType).toBe("fargo.escrow.released");

    const list = (await (await fetch(`${base}/v1/store/orders`)).json()) as { orders: StoreOrder[] };
    expect(list.orders).toHaveLength(1);
    expect((await fetch(`${base}/v1/store/orders/ORD-0000-0000`)).status).toBe(404);
    expect((await post(`${base}/v1/store/orders`, { buyerAddress: "nope", sellerAddress: SELLER, items: [KEY_ITEM] })).status).toBe(400);

    // Existing Midnight routes are untouched
    expect((await fetch(`${base}/v1/health`)).status).toBe(200);
  });

  it("verifies lock & settlement against Blockfrost and rejects mismatching locks (422)", async () => {
    const fakeChain: Record<string, unknown> = {
      [TX_LOCK]: {
        inputs: [],
        outputs: [
          { address: SCRIPT, output_index: 0, amount: [{ unit: "lovelace", quantity: "2000000" }, { unit: UNIT, quantity: "100000000" }], inline_datum: "d8799f" },
        ],
      },
      ["e5".repeat(32)]: {
        inputs: [],
        outputs: [{ address: SCRIPT, output_index: 0, amount: [{ unit: UNIT, quantity: "1" }], inline_datum: "d8799f" }],
      },
      [TX_RELEASE]: { inputs: [{ tx_hash: TX_LOCK, output_index: 0 }], outputs: [] },
    };
    const requested: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      requested.push(url);
      const hash = /\/txs\/([0-9a-f]{64})\/utxos$/.exec(url)?.[1] ?? "";
      const body = fakeChain[hash];
      return new Response(JSON.stringify(body ?? { error: "Not Found" }), { status: body ? 200 : 404 });
    }) as typeof fetch;

    const base = await startGateway({
      chainVerifier: createBlockfrostVerifier({ projectId: "preprodTEST", scriptAddress: SCRIPT, tusdrfUnit: UNIT, fetchImpl }),
    });

    const mk = async () =>
      (await post(`${base}/v1/store/orders`, { buyerAddress: BUYER, sellerAddress: SELLER, items: [KEY_ITEM] })).json
        .order as StoreOrder;

    const good = await mk();
    const lock = await post(`${base}/v1/store/orders/${good.id}/lock`, { txHash: TX_LOCK, outputIndex: 0 });
    expect(lock.json.order.lock.verification).toBe("on-chain");
    expect(lock.json.order.events.map((e: { type: string }) => e.type)).toContain("lock-verified");
    expect(lock.json.webhook.payload.cardano.explorerUrl).toBe(`https://preprod.cardanoscan.io/transaction/${TX_LOCK}`);

    const underpaid = await mk();
    const bad = await post(`${base}/v1/store/orders/${underpaid.id}/lock`, { txHash: "e5".repeat(32) });
    expect(bad.status).toBe(422);

    const unindexed = await mk();
    const pending = await post(`${base}/v1/store/orders/${unindexed.id}/lock`, { txHash: "f6".repeat(32) });
    expect(pending.json.order.lock.verification).toBe("pending");
    // Shipping requires an on-chain-verified lock when a verifier is configured
    expect((await post(`${base}/v1/store/orders/${unindexed.id}/ship`, {})).status).toBe(409);

    await post(`${base}/v1/store/orders/${good.id}/ship`, {});
    const release = await post(`${base}/v1/store/orders/${good.id}/release`, { txHash: TX_RELEASE });
    expect(release.json.order.settlement.verification).toBe("on-chain");

    // Malformed hashes never reach the upstream API
    expect((await post(`${base}/v1/store/orders/${unindexed.id}/lock`, { txHash: "../../accounts" })).status).toBe(400);
    expect(requested.every((u) => /\/txs\/[0-9a-f]{64}\/utxos$/.test(u))).toBe(true);
  });
});
