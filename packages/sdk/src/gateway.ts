// SPDX-License-Identifier: Apache-2.0

import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type FargoCommerceClient,
  type KycTierLevel,
  deriveSecretKeyFromSeed,
} from "./index.js";
import type { EscrowChainVerifier } from "./chain.js";
import { buildEscrowWebhookPayload } from "./escrow-events.js";
import {
  type ChainVerificationStatus,
  EscrowOrderStore,
  type StoreOrder,
  type StoreOrderItem,
  StoreOrderError,
} from "./store.js";
import { createSignedEscrowWebhook, createSignedFargoWebhook } from "./webhooks.js";

export interface FargoGatewayOptions {
  readonly webhookSecret?: string;
  /** Cardano escrow order registry (defaults to an in-memory store) */
  readonly orderStore?: EscrowOrderStore;
  /** Server-side Cardano Preprod verification, e.g. createBlockfrostVerifier() */
  readonly chainVerifier?: EscrowChainVerifier;
  /** Merchant backend endpoint that receives signed `fargo.escrow.*` webhooks */
  readonly merchantWebhookUrl?: string;
  /** Public escrow configuration exposed at GET /v1/store/config */
  readonly storeConfig?: Readonly<Record<string, unknown>>;
}

const MAX_BODY_BYTES = 256 * 1024;
const TX_HASH_RE = /^[0-9a-f]{64}$/;
const ORDER_ROUTE_RE = /^\/v1\/store\/orders\/([A-Za-z0-9-]{1,40})(?:\/(lock|ship|release|refund))?$/;

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body too large");
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,x-fargo-signature",
  });
  res.end(payload);
}

/**
 * Node.js HTTP request listener exposing FARGO's Midnight Compact verification
 * engine as a drop-in REST API gateway for e-commerce & B2B backends.
 */
export function createFargoNodeListener(
  client: FargoCommerceClient,
  options: FargoGatewayOptions = {},
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const webhookSecret = options.webhookSecret ?? "whsec_fargo_default_dev_key";
  const store = options.orderStore ?? new EscrowOrderStore();
  const verifier = options.chainVerifier;

  async function emitEscrowWebhook(order: StoreOrder) {
    const signed = await createSignedEscrowWebhook(buildEscrowWebhookPayload(order), webhookSecret);
    let delivered: boolean | undefined;
    if (options.merchantWebhookUrl) {
      try {
        const r = await fetch(options.merchantWebhookUrl, {
          method: "POST",
          headers: { "content-type": "application/json", "x-fargo-signature": signed.signatureHeader },
          body: signed.bodyJson,
          signal: AbortSignal.timeout(3_000),
        });
        delivered = r.ok;
      } catch {
        delivered = false;
      }
    }
    return { signatureHeader: signed.signatureHeader, payload: signed.payload, delivered };
  }

  function requireTxHash(body: Record<string, unknown>): string {
    const txHash = String(body.txHash ?? "").toLowerCase();
    if (!TX_HASH_RE.test(txHash)) throw new StoreOrderError(400, "txHash must be a 32-byte hex string");
    return txHash;
  }

  async function settlementVerification(
    order: StoreOrder,
    txHash: string,
  ): Promise<{ verification: ChainVerificationStatus; note?: string }> {
    if (order.network === "dry-run") return { verification: "dry-run" };
    if (!verifier) return { verification: "client-reported" };
    const check = await verifier.verifySettlement(order, txHash);
    if (check.status === "failed") throw new StoreOrderError(422, check.note ?? "Settlement tx rejected");
    return { verification: check.status, note: check.note };
  }

  async function handleStoreRoute(
    method: string,
    pathname: string,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<boolean> {
    if (method === "GET" && pathname === "/v1/store/config") {
      sendJson(res, 200, {
        service: "fargo-cardano-escrow",
        network: "preprod",
        chainVerification: verifier?.kind ?? "none",
        merchantWebhook: Boolean(options.merchantWebhookUrl),
        ...options.storeConfig,
      });
      return true;
    }

    if (pathname === "/v1/store/orders") {
      if (method === "GET") {
        sendJson(res, 200, { orders: store.list() });
        return true;
      }
      if (method === "POST") {
        const body = await readJsonBody(req);
        const zk = body.zk as { commitmentHex?: unknown; nullifierHex?: unknown; merchantSlug?: unknown } | undefined;
        const order = store.create({
          buyerAddress: String(body.buyerAddress ?? ""),
          sellerAddress: String(body.sellerAddress ?? ""),
          items: (Array.isArray(body.items) ? body.items : []) as StoreOrderItem[],
          network: body.network === "dry-run" ? "dry-run" : "preprod",
          deadlineMode: body.deadlineMode === "jury-90s" ? "jury-90s" : "standard-24h",
          zk: zk?.commitmentHex
            ? {
                commitmentHex: String(zk.commitmentHex).toLowerCase(),
                nullifierHex: zk.nullifierHex ? String(zk.nullifierHex) : undefined,
                merchantSlug: zk.merchantSlug ? String(zk.merchantSlug) : undefined,
              }
            : undefined,
        });
        sendJson(res, 201, { order, webhook: await emitEscrowWebhook(order) });
        return true;
      }
    }

    const match = ORDER_ROUTE_RE.exec(pathname);
    if (!match) return false;
    const [, id, action] = match as unknown as [string, string, string | undefined];

    if (method === "GET" && !action) {
      sendJson(res, 200, { order: store.get(id) });
      return true;
    }
    if (method !== "POST" || !action) return false;

    const body = await readJsonBody(req);
    const order = store.get(id);
    let updated: StoreOrder;

    if (action === "lock") {
      const txHash = requireTxHash(body);
      const outputIndex = Number(body.outputIndex ?? 0);
      let verification: ChainVerificationStatus = "client-reported";
      let note: string | undefined;
      if (order.network === "dry-run") {
        verification = "dry-run";
      } else if (verifier) {
        const check = await verifier.verifyLock(order, { txHash, outputIndex });
        if (check.status === "failed") throw new StoreOrderError(422, check.note ?? "Lock tx rejected");
        verification = check.status;
        note = check.note;
      }
      updated = store.recordLock(id, {
        txHash,
        outputIndex,
        deadlinePosix: body.deadlinePosix === undefined ? undefined : Number(body.deadlinePosix),
        scriptAddress: body.scriptAddress ? String(body.scriptAddress) : undefined,
        verification,
        note,
      });
    } else if (action === "ship") {
      updated = store.markShipped(id, {
        carrier: body.carrier ? String(body.carrier) : undefined,
        trackingCode: body.trackingCode ? String(body.trackingCode) : undefined,
        requireOnChainLock: Boolean(verifier),
      });
    } else {
      const txHash = requireTxHash(body);
      const { verification, note } = await settlementVerification(order, txHash);
      updated =
        action === "release"
          ? store.recordRelease(id, txHash, verification, note)
          : store.recordRefund(id, txHash, verification, note);
    }

    sendJson(res, 200, { order: updated, webhook: await emitEscrowWebhook(updated) });
    return true;
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://localhost");

    if (method === "OPTIONS") {
      sendJson(res, 204, {});
      return;
    }

    try {
      if (method === "GET" && url.pathname === "/v1/health") {
        const snapshot = client.inspectDualLedger();
        sendJson(res, 200, {
          status: "ok",
          service: "fargo-midnight-gateway",
          compactLanguageVersion: "0.22",
          contractAddress: snapshot.contractAddress,
          metrics: {
            totalMerchants: snapshot.totalMerchants,
            totalVerifiedOrders: snapshot.totalVerifiedOrders,
            totalSettledOrders: snapshot.totalSettledOrders,
          },
        });
        return;
      }

      if (method === "GET" && url.pathname === "/v1/ledger") {
        const snapshot = client.inspectDualLedger();
        sendJson(res, 200, {
          ...snapshot,
          policies: snapshot.policies.map((p) => ({
            ...p,
            minCreditLimit: p.minCreditLimit.toString(),
          })),
        });
        return;
      }

      if (method === "POST" && url.pathname === "/v1/policies") {
        const body = await readJsonBody(req);
        const merchantSeed = String(body.merchantSeed ?? "");
        const merchantSlug = String(body.merchantSlug ?? "");
        if (!merchantSeed || !merchantSlug) {
          sendJson(res, 400, { error: "merchantSeed and merchantSlug are required" });
          return;
        }

        const policy = client.registerOrUpdatePolicy({
          merchantSecretKey: deriveSecretKeyFromSeed(merchantSeed),
          merchantSlug,
          displayName: body.displayName ? String(body.displayName) : merchantSlug,
          minAge: Number(body.minAge ?? 18),
          requiredKycTier: Number(body.requiredKycTier ?? 1) as KycTierLevel,
          minCreditLimit: BigInt(String(body.minCreditLimit ?? 0)),
        });

        sendJson(res, 201, {
          policy: {
            ...policy,
            minCreditLimit: policy.minCreditLimit.toString(),
          },
        });
        return;
      }

      if (method === "POST" && url.pathname === "/v1/orders/verify") {
        const body = await readJsonBody(req);
        const buyerSeed = String(body.buyerSeed ?? "");
        const merchantSlug = String(body.merchantSlug ?? "");
        const orderNumber = String(body.orderNumber ?? "");
        if (!buyerSeed || !merchantSlug || !orderNumber) {
          sendJson(res, 400, {
            error: "buyerSeed, merchantSlug, and orderNumber are required",
          });
          return;
        }

        const outcome = client.verifyCheckoutOrder({
          buyerSecretKey: deriveSecretKeyFromSeed(buyerSeed),
          merchantSlug,
          orderNumber,
          buyerAge: Number(body.buyerAge ?? 0),
          kycTier: Number(body.kycTier ?? 0) as KycTierLevel,
          creditLimit: BigInt(String(body.creditLimit ?? 0)),
          orderAmount: BigInt(String(body.orderAmount ?? 0)),
        });

        if (!outcome.verified) {
          sendJson(res, 422, { outcome });
          return;
        }

        const webhook = await createSignedFargoWebhook(
          {
            eventId: `evt_${outcome.orderIdHex.slice(0, 16)}`,
            eventType: "fargo.order.verified",
            issuedAt: new Date().toISOString(),
            merchantSlug,
            orderNumber,
            midnightProof: {
              contractAddress: String(client.contractAddress),
              commitmentHex: outcome.commitmentHex!,
              nullifierHex: outcome.nullifierHex!,
              buyerPseudonymHex: outcome.buyerPseudonymHex!,
            },
            redactedComplianceSummary: {
              ageRequirementMet: true,
              kycTierRequirementMet: true,
              creditSolvencyMet: true,
              rawPiiDisclosed: false,
            },
          },
          webhookSecret,
        );

        sendJson(res, 200, {
          outcome,
          webhook: {
            signatureHeader: webhook.signatureHeader,
            payload: webhook.payload,
          },
        });
        return;
      }

      if (method === "POST" && url.pathname === "/v1/orders/settle") {
        const body = await readJsonBody(req);
        const merchantSeed = String(body.merchantSeed ?? "");
        const orderNumber = String(body.orderNumber ?? "");
        if (!merchantSeed || !orderNumber) {
          sendJson(res, 400, {
            error: "merchantSeed and orderNumber are required",
          });
          return;
        }

        const settled = client.settleOrder({
          merchantSecretKey: deriveSecretKeyFromSeed(merchantSeed),
          orderNumber,
        });
        sendJson(res, 200, { attestation: settled });
        return;
      }

      if (
        url.pathname.startsWith("/v1/store/") &&
        (await handleStoreRoute(method, url.pathname, req, res))
      ) {
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${url.pathname}` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendJson(res, err instanceof StoreOrderError ? err.status : 400, { error: msg });
    }
  };
}
