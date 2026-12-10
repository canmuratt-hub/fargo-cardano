// SPDX-License-Identifier: Apache-2.0

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TUSDRF_ASSET_NAME_HEX, TUSDRF_DECIMALS, assetUnit, loadEscrowBlueprint } from "@fargo/cardano";
import { createBlockfrostVerifier } from "./chain.js";
import { createFargoNodeListener } from "./gateway.js";
import { FargoCommerceClient, deriveSecretKeyFromSeed } from "./index.js";
import { EscrowOrderStore } from "./store.js";
import { createJsonFilePersistence } from "./store-file.js";

// Load the monorepo-root .env (Node >= 20.12) when present.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
for (const candidate of [path.join(process.cwd(), ".env"), path.join(repoRoot, ".env")]) {
  if (fs.existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

const port = Number(process.env.FARGO_GATEWAY_PORT || process.env.FARGO_PORT || 8787);
const client = new FargoCommerceClient();

// Seed default enterprise policy for instant REST testing
client.registerOrUpdatePolicy({
  merchantSecretKey: deriveSecretKeyFromSeed("merchant:anatolia-b2b-supply-v1"),
  merchantSlug: "anatolia-b2b-supply",
  displayName: "Anatolia Industrial Supply (B2B Net-30)",
  minAge: 21,
  requiredKycTier: 2,
  minCreditLimit: 50_000,
});

// Cardano escrow order registry (JSON file persistence)
const storeFile = process.env.FARGO_STORE_FILE || path.join(repoRoot, ".fargo-data", "store-orders.json");
const orderStore = new EscrowOrderStore({ persistence: createJsonFilePersistence(storeFile) });

const blueprint = loadEscrowBlueprint();
const tusdrfPolicyId = process.env.VITE_TUSDRF_POLICY_ID || blueprint.tusdrfPolicyId || "";
const tusdrfAssetNameHex = process.env.VITE_TUSDRF_ASSET_NAME || TUSDRF_ASSET_NAME_HEX;
const blockfrostKey = process.env.BLOCKFROST_PREPROD_KEY || process.env.VITE_BLOCKFROST_PREPROD_KEY;
const chainVerifier =
  blockfrostKey && blueprint.escrowAddress && tusdrfPolicyId
    ? createBlockfrostVerifier({
        projectId: blockfrostKey,
        scriptAddress: blueprint.escrowAddress,
        tusdrfUnit: assetUnit(tusdrfPolicyId, tusdrfAssetNameHex),
      })
    : undefined;

const server = http.createServer(
  createFargoNodeListener(client, {
    webhookSecret: process.env.FARGO_WEBHOOK_SECRET || "whsec_fargo_live_demo",
    orderStore,
    chainVerifier,
    merchantWebhookUrl: process.env.FARGO_MERCHANT_WEBHOOK_URL || undefined,
    storeConfig: {
      blueprintCompiled: blueprint.compiled,
      escrowScriptAddress: blueprint.escrowAddress ?? null,
      tusdrf: { policyId: tusdrfPolicyId || null, assetNameHex: tusdrfAssetNameHex, decimals: TUSDRF_DECIMALS },
    },
  }),
);

server.listen(port, () => {
  console.log(
    `[FARGO Gateway] Midnight Compact REST API listening on http://localhost:${port}/v1/health`,
  );
  console.log(
    `[FARGO Gateway] Cardano escrow orders: http://localhost:${port}/v1/store/orders (store: ${storeFile}, chain verification: ${chainVerifier?.kind ?? "none"})`,
  );
});
