// SPDX-License-Identifier: Apache-2.0

import type { EscrowDatum } from "./core.js";

/** "preprod" = real Cardano Preprod via Lucid + Blockfrost; "dry-run" = local emulator. */
export type CardanoMode = "preprod" | "dry-run";

export interface WalletSession {
  /** CIP-30 key ("lace", "eternl", "nami") or "dry-run" */
  readonly walletName: string;
  readonly address: string;
  readonly paymentKeyHash: string;
  readonly networkId: number;
}

export interface WalletBalances {
  readonly lovelace: bigint;
  readonly tusdrf: bigint;
}

export interface TxResult {
  readonly txHash: string;
  readonly mode: CardanoMode;
  /** Cardanoscan Preprod link — only for real on-chain transactions */
  readonly explorerUrl?: string;
}

export interface EscrowRef {
  readonly txHash: string;
  readonly outputIndex: number;
}

export interface LockOrderParams {
  readonly orderId: string;
  readonly sellerAddress: string;
  /** tUSDrf base units (6 decimals) */
  readonly amount: bigint;
  readonly deadlinePosix: number;
  /** Optional Midnight `fargo.compact` commitmentHex (32 bytes) */
  readonly zkCommitmentHex?: string;
}

export interface LockResult extends TxResult, EscrowRef {
  readonly scriptAddress: string;
  readonly datum: EscrowDatum;
}

export interface SpendOrderParams {
  readonly lock: EscrowRef;
  /** Required for release: must match datum.seller_pkh */
  readonly sellerAddress?: string;
}

export interface LockVerification {
  readonly verified: boolean;
  readonly status: "locked" | "spent" | "not-found" | "mismatch";
  readonly datum?: EscrowDatum;
  readonly lockedAmount?: bigint;
  readonly reason?: string;
}

export interface CardanoEscrowBackend {
  readonly mode: CardanoMode;
  readonly scriptAddress: string;
  readonly tusdrfPolicyId: string;
  readonly tusdrfAssetNameHex: string;
  readonly canMint: boolean;
  connectWallet(preferred?: string): Promise<WalletSession>;
  getWallet(): WalletSession | null;
  getBalances(): Promise<WalletBalances>;
  mintTestUsdrf(amount: bigint): Promise<TxResult>;
  lockOrderPayment(params: LockOrderParams): Promise<LockResult>;
  releaseOrderPayment(params: SpendOrderParams): Promise<TxResult>;
  refundOrderPayment(params: SpendOrderParams): Promise<TxResult>;
  verifyEscrowLock(
    ref: EscrowRef,
    expected: { readonly orderId: string; readonly amount: bigint },
  ): Promise<LockVerification>;
  awaitConfirmation(txHash: string): Promise<boolean>;
}

export type CardanoErrorCode =
  | "WALLET_NOT_FOUND"
  | "WRONG_NETWORK"
  | "NOT_CONNECTED"
  | "NOT_COMPILED"
  | "VALIDATOR_REJECTED"
  | "INSUFFICIENT_FUNDS"
  | "UTXO_NOT_FOUND"
  | "NOT_YET_VALID"
  | "INVALID_INPUT"
  | "USER_DECLINED";

export class CardanoEscrowError extends Error {
  public readonly code: CardanoErrorCode;
  constructor(code: CardanoErrorCode, message: string) {
    super(message);
    this.name = "CardanoEscrowError";
    this.code = code;
  }
}
