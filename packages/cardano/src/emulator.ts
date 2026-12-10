// SPDX-License-Identifier: Apache-2.0
//
// "Local Testnet Emulator / Dry-Run Fallback".
//
// Runs the full Lock / Release / Refund flow in memory when no Blockfrost key
// (or no compiled blueprint) is available, so the UI never crashes and a jury
// can inspect every step. Spends are checked with `evaluateEscrowSpend`, the
// TS mirror of validators/escrow.ak. Transaction hashes are synthetic and are
// NOT on-chain — the UI labels them as such and never links them to an
// explorer.

import {
  type EscrowDatum,
  type EscrowRedeemer,
  TUSDRF_ASSET_NAME_HEX,
  TUSDRF_MAX_MINT_PER_TX,
  assetUnit,
  bytesToHex,
  enterpriseAddress,
  evaluateEscrowSpend,
  formatUnits,
  paymentKeyHashOf,
  refundValidFrom,
  scriptHashToAddress,
  utf8ToHex,
} from "./core.js";
import {
  type CardanoEscrowBackend,
  CardanoEscrowError,
  type EscrowRef,
  type LockOrderParams,
  type LockResult,
  type LockVerification,
  type SpendOrderParams,
  type TxResult,
  type WalletBalances,
  type WalletSession,
} from "./types.js";

/** Placeholder hashes used only when no compiled blueprint exists. */
export const DRY_RUN_ESCROW_SCRIPT_HASH =
  "d1a0000000000000000000000000000000000000000000000fa260e5";
export const DRY_RUN_TUSDRF_POLICY_ID =
  "d1a0000000000000000000000000000000000000000000000075d0f0";
/** Deterministic demo seller wallet for Dry-Run mode. */
export const DRY_RUN_SELLER_PKH =
  "5e11e5000000000000000000000000000000000000000000fa260001";
export const DRY_RUN_SELLER_ADDRESS = enterpriseAddress({
  type: "Key",
  hash: DRY_RUN_SELLER_PKH,
});

const ADA = 1_000_000n;
const STARTING_LOVELACE = 50n * ADA;
const ESCROW_MIN_LOVELACE = 2n * ADA;
const PAYOUT_MIN_LOVELACE = 1_200_000n;
const FEE = { mint: 180_000n, lock: 240_000n, spend: 420_000n } as const;

interface WalletState {
  lovelace: bigint;
  units: Record<string, bigint>;
}

interface EscrowUtxo {
  readonly datum: EscrowDatum;
  readonly lovelace: bigint;
  readonly amount: bigint;
  readonly lockedAt: number;
  spentBy?: string;
}

interface TxLogEntry {
  readonly txHash: string;
  readonly kind: "faucet" | "mint" | "lock" | "release" | "refund";
  readonly at: number;
  readonly note: string;
}

interface EmulatorState {
  activeWallet: WalletSession | null;
  wallets: Record<string, WalletState>;
  escrow: Record<string, EscrowUtxo>;
  txLog: TxLogEntry[];
  counter: number;
}

export interface DryRunOptions {
  readonly escrowScriptHash?: string;
  readonly tusdrfPolicyId?: string;
  readonly tusdrfAssetNameHex?: string;
  /** Previously exported state (see `exportState`) */
  readonly state?: string;
  readonly onStateChange?: (serialized: string) => void;
  /** Injectable clock for tests */
  readonly now?: () => number;
}

function refKey(ref: EscrowRef): string {
  return `${ref.txHash}#${ref.outputIndex}`;
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return bytesToHex(new Uint8Array(digest));
}

const BIGINT_TAG = "__bigint__:";

function serialize(state: EmulatorState): string {
  return JSON.stringify(state, (_k, v) =>
    typeof v === "bigint" ? `${BIGINT_TAG}${v.toString()}` : v,
  );
}

function deserialize(json: string): EmulatorState {
  return JSON.parse(json, (_k, v) =>
    typeof v === "string" && v.startsWith(BIGINT_TAG) ? BigInt(v.slice(BIGINT_TAG.length)) : v,
  ) as EmulatorState;
}

export class DryRunEscrowBackend implements CardanoEscrowBackend {
  public readonly mode = "dry-run" as const;
  public readonly scriptAddress: string;
  public readonly tusdrfPolicyId: string;
  public readonly tusdrfAssetNameHex: string;
  public readonly canMint = true;
  private readonly unit: string;
  private readonly now: () => number;
  private readonly onStateChange?: (serialized: string) => void;
  private state: EmulatorState;

  constructor(options: DryRunOptions = {}) {
    this.scriptAddress = scriptHashToAddress(
      options.escrowScriptHash ?? DRY_RUN_ESCROW_SCRIPT_HASH,
    );
    this.tusdrfPolicyId = options.tusdrfPolicyId ?? DRY_RUN_TUSDRF_POLICY_ID;
    this.tusdrfAssetNameHex = options.tusdrfAssetNameHex ?? TUSDRF_ASSET_NAME_HEX;
    this.unit = assetUnit(this.tusdrfPolicyId, this.tusdrfAssetNameHex);
    this.now = options.now ?? (() => Date.now());
    this.onStateChange = options.onStateChange;
    let restored: EmulatorState | null = null;
    if (options.state) {
      try {
        restored = deserialize(options.state);
      } catch {
        restored = null;
      }
    }
    this.state = restored ?? {
      activeWallet: null,
      wallets: {},
      escrow: {},
      txLog: [],
      counter: 0,
    };
  }

  public exportState(): string {
    return serialize(this.state);
  }

  public getTxLog(): readonly TxLogEntry[] {
    return this.state.txLog;
  }

  private persist(): void {
    this.onStateChange?.(serialize(this.state));
  }

  private wallet(address: string): WalletState {
    let w = this.state.wallets[address];
    if (!w) {
      w = { lovelace: 0n, units: {} };
      this.state.wallets[address] = w;
    }
    return w;
  }

  private requireWallet(): WalletSession {
    const w = this.state.activeWallet;
    if (!w) throw new CardanoEscrowError("NOT_CONNECTED", "Connect a wallet first.");
    return w;
  }

  private async newTxHash(kind: TxLogEntry["kind"], note: string): Promise<string> {
    this.state.counter += 1;
    const txHash = await sha256Hex(
      `fargo-dry-run:${kind}:${this.state.counter}:${this.now()}:${randomHex(8)}:${note}`,
    );
    this.state.txLog.unshift({ txHash, kind, at: this.now(), note });
    this.state.txLog = this.state.txLog.slice(0, 100);
    return txHash;
  }

  private debit(address: string, lovelace: bigint, tokens = 0n): void {
    const w = this.wallet(address);
    if (w.lovelace < lovelace) {
      throw new CardanoEscrowError(
        "INSUFFICIENT_FUNDS",
        `Insufficient tADA: need ${formatUnits(lovelace)} tADA, have ${formatUnits(w.lovelace)}.`,
      );
    }
    const have = w.units[this.unit] ?? 0n;
    if (have < tokens) {
      throw new CardanoEscrowError(
        "INSUFFICIENT_FUNDS",
        `Insufficient tUSDrf: need ${formatUnits(tokens)}, have ${formatUnits(have)}. Use "+500 Test USDrf".`,
      );
    }
    w.lovelace -= lovelace;
    w.units[this.unit] = have - tokens;
  }

  private credit(address: string, lovelace: bigint, tokens = 0n): void {
    const w = this.wallet(address);
    w.lovelace += lovelace;
    if (tokens !== 0n) w.units[this.unit] = (w.units[this.unit] ?? 0n) + tokens;
  }

  public async connectWallet(): Promise<WalletSession> {
    if (this.state.activeWallet) return this.state.activeWallet;
    const paymentKeyHash = randomHex(28);
    const address = enterpriseAddress({ type: "Key", hash: paymentKeyHash });
    const session: WalletSession = {
      walletName: "dry-run",
      address,
      paymentKeyHash,
      networkId: 0,
    };
    this.state.activeWallet = session;
    this.credit(address, STARTING_LOVELACE);
    await this.newTxHash("faucet", "Emulated Preprod tADA faucet (50 tADA)");
    this.persist();
    return session;
  }

  public disconnect(): void {
    this.state.activeWallet = null;
    this.persist();
  }

  public getWallet(): WalletSession | null {
    return this.state.activeWallet;
  }

  public async getBalances(): Promise<WalletBalances> {
    const w = this.state.activeWallet;
    if (!w) return { lovelace: 0n, tusdrf: 0n };
    const s = this.wallet(w.address);
    return { lovelace: s.lovelace, tusdrf: s.units[this.unit] ?? 0n };
  }

  public async mintTestUsdrf(amount: bigint): Promise<TxResult> {
    const w = this.requireWallet();
    if (amount <= 0n || amount > TUSDRF_MAX_MINT_PER_TX) {
      throw new CardanoEscrowError(
        "VALIDATOR_REJECTED",
        "tusdrf_faucet policy: amount must be between 0 and 10,000 tUSDrf per tx.",
      );
    }
    this.debit(w.address, FEE.mint);
    this.credit(w.address, 0n, amount);
    const txHash = await this.newTxHash("mint", `Minted ${formatUnits(amount)} tUSDrf`);
    this.persist();
    return { txHash, mode: this.mode };
  }

  public async lockOrderPayment(p: LockOrderParams): Promise<LockResult> {
    const w = this.requireWallet();
    if (p.amount <= 0n) throw new CardanoEscrowError("INVALID_INPUT", "Amount must be > 0.");
    const sellerPkh = paymentKeyHashOf(p.sellerAddress);
    const datum: EscrowDatum = {
      buyerPkh: w.paymentKeyHash,
      sellerPkh,
      policyId: this.tusdrfPolicyId,
      assetName: this.tusdrfAssetNameHex,
      amount: p.amount,
      orderIdHex: utf8ToHex(p.orderId),
      deadlinePosix: BigInt(p.deadlinePosix),
      zkCommitmentHex: p.zkCommitmentHex ?? "",
    };
    this.debit(w.address, ESCROW_MIN_LOVELACE + FEE.lock, p.amount);
    const txHash = await this.newTxHash(
      "lock",
      `Locked ${formatUnits(p.amount)} tUSDrf for ${p.orderId}`,
    );
    this.state.escrow[refKey({ txHash, outputIndex: 0 })] = {
      datum,
      lovelace: ESCROW_MIN_LOVELACE,
      amount: p.amount,
      lockedAt: this.now(),
    };
    this.persist();
    return {
      txHash,
      outputIndex: 0,
      mode: this.mode,
      scriptAddress: this.scriptAddress,
      datum,
    };
  }

  private spend(
    ref: EscrowRef,
    redeemer: EscrowRedeemer,
    sellerAddress?: string,
  ): { utxo: EscrowUtxo; wallet: WalletSession } {
    const wallet = this.requireWallet();
    const utxo = this.state.escrow[refKey(ref)];
    if (!utxo) {
      throw new CardanoEscrowError("UTXO_NOT_FOUND", "Escrow UTxO not found at script address.");
    }
    if (utxo.spentBy) {
      throw new CardanoEscrowError(
        "UTXO_NOT_FOUND",
        `Escrow UTxO already spent by ${utxo.spentBy.slice(0, 12)}… (no double spend).`,
      );
    }
    let validFromPosix: number | undefined;
    if (redeemer === "RefundAfterDeadline") {
      validFromPosix = refundValidFrom(utxo.datum.deadlinePosix);
      if (this.now() < validFromPosix) {
        throw new CardanoEscrowError(
          "NOT_YET_VALID",
          `Refund not valid yet: deadline passes in ${Math.ceil((validFromPosix - this.now()) / 1000)} s.`,
        );
      }
    }
    const payee = redeemer === "ReleaseByBuyer" ? sellerAddress : wallet.address;
    if (!payee) {
      throw new CardanoEscrowError("INVALID_INPUT", "sellerAddress is required to release.");
    }
    const check = evaluateEscrowSpend(utxo.datum, redeemer, {
      signers: [wallet.paymentKeyHash],
      outputs: [
        {
          paymentKeyHash: paymentKeyHashOf(payee),
          assets: { [this.unit]: utxo.amount },
        },
      ],
      validFromPosix,
      escrowInputCount: 1,
    });
    if (!check.ok) {
      throw new CardanoEscrowError("VALIDATOR_REJECTED", `escrow.ak rejected: ${check.reason}`);
    }
    return { utxo, wallet };
  }

  public async releaseOrderPayment(p: SpendOrderParams): Promise<TxResult> {
    const { utxo, wallet } = this.spend(p.lock, "ReleaseByBuyer", p.sellerAddress);
    this.credit(p.sellerAddress!, PAYOUT_MIN_LOVELACE, utxo.amount);
    this.credit(wallet.address, utxo.lovelace - PAYOUT_MIN_LOVELACE);
    this.debit(wallet.address, FEE.spend);
    const txHash = await this.newTxHash(
      "release",
      `Released ${formatUnits(utxo.amount)} tUSDrf to seller`,
    );
    utxo.spentBy = txHash;
    this.persist();
    return { txHash, mode: this.mode };
  }

  public async refundOrderPayment(p: SpendOrderParams): Promise<TxResult> {
    const { utxo, wallet } = this.spend(p.lock, "RefundAfterDeadline");
    this.credit(wallet.address, utxo.lovelace, utxo.amount);
    this.debit(wallet.address, FEE.spend);
    const txHash = await this.newTxHash(
      "refund",
      `Refunded ${formatUnits(utxo.amount)} tUSDrf to buyer`,
    );
    utxo.spentBy = txHash;
    this.persist();
    return { txHash, mode: this.mode };
  }

  public async verifyEscrowLock(
    ref: EscrowRef,
    expected: { orderId: string; amount: bigint },
  ): Promise<LockVerification> {
    const utxo = this.state.escrow[refKey(ref)];
    if (!utxo) return { verified: false, status: "not-found", reason: "UTxO not found" };
    if (utxo.spentBy) {
      return { verified: false, status: "spent", datum: utxo.datum, lockedAmount: utxo.amount };
    }
    if (utxo.datum.orderIdHex !== utf8ToHex(expected.orderId) || utxo.amount < expected.amount) {
      return {
        verified: false,
        status: "mismatch",
        datum: utxo.datum,
        lockedAmount: utxo.amount,
        reason: "Datum order_id or locked amount does not match the order",
      };
    }
    return { verified: true, status: "locked", datum: utxo.datum, lockedAmount: utxo.amount };
  }

  public async awaitConfirmation(): Promise<boolean> {
    return true;
  }

  /** Test/demo helper: seller-side balance (seller never signs in this flow). */
  public balanceOf(address: string): WalletBalances {
    const w = this.state.wallets[address];
    return { lovelace: w?.lovelace ?? 0n, tusdrf: w?.units[this.unit] ?? 0n };
  }
}
