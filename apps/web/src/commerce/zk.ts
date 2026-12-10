// SPDX-License-Identifier: Apache-2.0
//
// Phase-2 bridge: Midnight `fargo.compact` (FargoCommerceClient) -> Cardano
// EscrowDatum.zk_commitment. The ZK layer is optional and never blocks the
// escrow payment (golden rule): on failure the buyer can continue without it.

import {
  type FargoCommerceClient,
  type FargoVerificationOutcome,
  type KycTierLevel,
  deriveSecretKeyFromSeed,
} from "@fargo/sdk";

export const STORE_ZK_POLICY = {
  slug: "fargo-hardware-store",
  displayName: "FARGO Hardware Store (Cardano Escrow)",
  seed: "merchant:fargo-hardware-store-v1",
  minAge: 18,
  requiredKycTier: 1 as KycTierLevel,
  minCreditLimit: 100,
} as const;

export interface ZkWitnessInput {
  readonly buyerAge: number;
  readonly kycTier: KycTierLevel;
  readonly creditLimit: number;
}

export function ensureStorePolicy(client: FargoCommerceClient): void {
  const exists = client
    .inspectDualLedger()
    .policies.some((p) => p.merchantSlug === STORE_ZK_POLICY.slug && p.active);
  if (exists) return;
  client.registerOrUpdatePolicy({
    merchantSecretKey: deriveSecretKeyFromSeed(STORE_ZK_POLICY.seed),
    merchantSlug: STORE_ZK_POLICY.slug,
    displayName: STORE_ZK_POLICY.displayName,
    minAge: STORE_ZK_POLICY.minAge,
    requiredKycTier: STORE_ZK_POLICY.requiredKycTier,
    minCreditLimit: STORE_ZK_POLICY.minCreditLimit,
  });
}

/** Runs verify_commerce_order locally; witnesses never leave the browser. */
export function proveCheckoutEligibility(
  client: FargoCommerceClient,
  params: { buyerPaymentKeyHash: string; orderAmount: number; witness: ZkWitnessInput },
): FargoVerificationOutcome {
  ensureStorePolicy(client);
  return client.verifyCheckoutOrder({
    buyerSecretKey: deriveSecretKeyFromSeed(`buyer:cardano:${params.buyerPaymentKeyHash}`),
    merchantSlug: STORE_ZK_POLICY.slug,
    orderNumber: `CHK-${Date.now().toString(36).toUpperCase()}`,
    buyerAge: params.witness.buyerAge,
    kycTier: params.witness.kycTier,
    creditLimit: params.witness.creditLimit,
    orderAmount: Math.ceil(params.orderAmount),
  });
}
