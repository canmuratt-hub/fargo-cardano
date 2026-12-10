// SPDX-License-Identifier: Apache-2.0
//
// Real Cardano Preprod backend: Lucid Evolution + Blockfrost + CIP-30 (Lace).
// Loaded through a dynamic import from index.ts so its WASM (CML / UPLC) is
// only fetched when a Blockfrost key is configured.

import {
  Blockfrost,
  Constr,
  Data,
  Koios,
  Lucid,
  type LucidEvolution,
  type MintingPolicy,
  type SpendingValidator,
  type TxSignBuilder,
  type UTxO,
  type WalletApi,
  applyDoubleCborEncoding,
  getAddressDetails,
  mintingPolicyToId,
  validatorToAddress,
} from "@lucid-evolution/lucid";
import { loadEscrowBlueprint } from "./blueprint.js";
import {
  BLOCKFROST_PREPROD_URL,
  type EscrowDatum,
  ESCROW_REDEEMER_INDEX,
  type EscrowRedeemer,
  TUSDRF_ASSET_NAME_HEX,
  TUSDRF_MAX_MINT_PER_TX,
  assetUnit,
  cardanoscanTxUrl,
  formatUnits,
  hexToUtf8,
  paymentKeyHashOf,
  refundValidFrom,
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
import { enableCip30Wallet } from "./wallet.js";

export interface LucidPreprodOptions {
  readonly blockfrostProjectId?: string;
  readonly blockfrostUrl?: string;
  /** Alternative Preprod provider: Koios API token (or "public" for unauthenticated Preprod Koios) */
  readonly koiosApiToken?: string;
  readonly koiosUrl?: string;
  /** Override tUSDrf asset (e.g. a pre-existing test policy). Disables the faucet if it differs. */
  readonly tusdrfPolicyId?: string;
  readonly tusdrfAssetNameHex?: string;
}

export const KOIOS_PREPROD_URL = "https://preprod.koios.rest/api/v1";

const CIP20_LABEL = 674;

/** Inline-datum CBOR for `EscrowDatum` (Constr 0, field order of escrow.ak). */
export function encodeEscrowDatum(d: EscrowDatum): string {
  return Data.to(
    new Constr(0, [
      d.buyerPkh,
      d.sellerPkh,
      d.policyId,
      d.assetName,
      d.amount,
      d.orderIdHex,
      d.deadlinePosix,
      d.zkCommitmentHex,
    ]),
  );
}

export function decodeEscrowDatum(cbor: string): EscrowDatum {
  const c = Data.from(cbor) as Constr<unknown>;
  if (!(c instanceof Constr) || c.index !== 0 || c.fields.length !== 8) {
    throw new CardanoEscrowError("INVALID_INPUT", "UTxO datum is not an EscrowDatum");
  }
  const [buyerPkh, sellerPkh, policyId, assetName, amount, orderIdHex, deadline, zk] =
    c.fields as [string, string, string, string, bigint, string, bigint, string];
  return {
    buyerPkh,
    sellerPkh,
    policyId,
    assetName,
    amount,
    orderIdHex,
    deadlinePosix: deadline,
    zkCommitmentHex: zk,
  };
}

export function escrowRedeemer(r: EscrowRedeemer): string {
  return Data.to(new Constr(ESCROW_REDEEMER_INDEX[r], []));
}

/** CIP-20 strings are limited to 64 bytes each. */
function cip20(lines: string[]): { msg: string[] } {
  return { msg: lines.map((l) => l.slice(0, 64)) };
}

function friendly(err: unknown): CardanoEscrowError {
  if (err instanceof CardanoEscrowError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  if (/declin|reject|cancel|user/i.test(msg) && /sign/i.test(msg)) {
    return new CardanoEscrowError("USER_DECLINED", "Signature was declined in the wallet.");
  }
  if (/insufficient|not enough|InputsExhausted|UTxO Balance/i.test(msg)) {
    return new CardanoEscrowError(
      "INSUFFICIENT_FUNDS",
      `Insufficient funds: ${msg}. Get Preprod tADA from https://docs.cardano.org/cardano-testnets/tools/faucet`,
    );
  }
  if (/OutsideValidityInterval/i.test(msg)) {
    return new CardanoEscrowError(
      "NOT_YET_VALID",
      "The ledger tip has not passed the deadline yet — retry in ~20 seconds.",
    );
  }
  if (/script|validator|evaluat|redeemer/i.test(msg)) {
    return new CardanoEscrowError("VALIDATOR_REJECTED", `escrow.ak rejected the transaction: ${msg}`);
  }
  return new CardanoEscrowError("INVALID_INPUT", msg);
}

export class LucidPreprodBackend implements CardanoEscrowBackend {
  public readonly mode = "preprod" as const;
  public readonly scriptAddress: string;
  public readonly tusdrfPolicyId: string;
  public readonly tusdrfAssetNameHex: string;
  public readonly canMint: boolean;
  private readonly unit: string;
  private readonly escrowValidator: SpendingValidator;
  private readonly mintingPolicy: MintingPolicy;
  private wallet: WalletSession | null = null;

  private constructor(
    private readonly lucid: LucidEvolution,
    private readonly blockfrostUrl: string,
    private readonly blockfrostProjectId: string | undefined,
    opts: LucidPreprodOptions,
  ) {
    const bp = loadEscrowBlueprint();
    if (!bp.compiled || !bp.escrow || !bp.tusdrfPolicy) {
      throw new CardanoEscrowError(
        "NOT_COMPILED",
        "plutus.json has no compiled validators — run `npm run aiken:build`.",
      );
    }
    this.escrowValidator = {
      type: "PlutusV3",
      script: applyDoubleCborEncoding(bp.escrow.compiledCode),
    };
    this.mintingPolicy = {
      type: "PlutusV3",
      script: applyDoubleCborEncoding(bp.tusdrfPolicy.compiledCode),
    };
    this.scriptAddress = validatorToAddress("Preprod", this.escrowValidator);
    const faucetPolicyId = mintingPolicyToId(this.mintingPolicy);
    this.tusdrfPolicyId = opts.tusdrfPolicyId || faucetPolicyId;
    this.tusdrfAssetNameHex = opts.tusdrfAssetNameHex || TUSDRF_ASSET_NAME_HEX;
    this.canMint =
      this.tusdrfPolicyId === faucetPolicyId &&
      this.tusdrfAssetNameHex === TUSDRF_ASSET_NAME_HEX;
    this.unit = assetUnit(this.tusdrfPolicyId, this.tusdrfAssetNameHex);
  }

  public static async create(opts: LucidPreprodOptions): Promise<LucidPreprodBackend> {
    if (opts.blockfrostProjectId) {
      const url = opts.blockfrostUrl ?? BLOCKFROST_PREPROD_URL;
      const lucid = await Lucid(new Blockfrost(url, opts.blockfrostProjectId), "Preprod");
      return new LucidPreprodBackend(lucid, url, opts.blockfrostProjectId, opts);
    }
    const koiosUrl = opts.koiosUrl ?? KOIOS_PREPROD_URL;
    const token = opts.koiosApiToken && opts.koiosApiToken !== "public" ? opts.koiosApiToken : undefined;
    const lucid = await Lucid(new Koios(koiosUrl, token), "Preprod");
    return new LucidPreprodBackend(lucid, koiosUrl, undefined, opts);
  }

  private requireWallet(): WalletSession {
    if (!this.wallet) throw new CardanoEscrowError("NOT_CONNECTED", "Connect Lace first.");
    return this.wallet;
  }

  private async blockfrost<T>(path: string): Promise<T | null> {
    if (!this.blockfrostProjectId) return null;
    const res = await fetch(`${this.blockfrostUrl}${path}`, {
      headers: { project_id: this.blockfrostProjectId },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Blockfrost ${res.status}: ${await res.text()}`);
    return (await res.json()) as T;
  }

  public async connectWallet(preferred = "lace"): Promise<WalletSession> {
    const { key, api } = await enableCip30Wallet(preferred);
    this.lucid.selectWallet.fromAPI(api as unknown as WalletApi);
    const address = await this.lucid.wallet().address();
    const details = getAddressDetails(address);
    if (!details.paymentCredential || details.paymentCredential.type !== "Key") {
      throw new CardanoEscrowError("INVALID_INPUT", "Wallet address has no payment key.");
    }
    this.wallet = {
      walletName: key,
      address,
      paymentKeyHash: details.paymentCredential.hash,
      networkId: details.networkId,
    };
    return this.wallet;
  }

  public getWallet(): WalletSession | null {
    return this.wallet;
  }

  public async getBalances(): Promise<WalletBalances> {
    if (!this.wallet) return { lovelace: 0n, tusdrf: 0n };
    const utxos = await this.lucid.wallet().getUtxos();
    let lovelace = 0n;
    let tusdrf = 0n;
    for (const u of utxos) {
      lovelace += u.assets.lovelace ?? 0n;
      tusdrf += u.assets[this.unit] ?? 0n;
    }
    return { lovelace, tusdrf };
  }

  private async signAndSubmit(
    build: () => Promise<TxSignBuilder>,
  ): Promise<string> {
    try {
      const tx = await build();
      const signed = await tx.sign.withWallet().complete();
      return await signed.submit();
    } catch (err) {
      throw friendly(err);
    }
  }

  public async mintTestUsdrf(amount: bigint): Promise<TxResult> {
    this.requireWallet();
    if (!this.canMint) {
      throw new CardanoEscrowError(
        "INVALID_INPUT",
        "Faucet disabled: VITE_TUSDRF_POLICY_ID points to an external policy.",
      );
    }
    if (amount <= 0n || amount > TUSDRF_MAX_MINT_PER_TX) {
      throw new CardanoEscrowError("INVALID_INPUT", "Mint 0 < amount <= 10,000 tUSDrf per tx.");
    }
    const txHash = await this.signAndSubmit(() =>
      this.lucid
        .newTx()
        .mintAssets({ [this.unit]: amount }, Data.void())
        .attach.MintingPolicy(this.mintingPolicy)
        .attachMetadata(
          CIP20_LABEL,
          cip20([`FARGO faucet: ${formatUnits(amount)} tUSDrf`, "Testnet Demo Token - no value"]),
        )
        .complete(),
    );
    return { txHash, mode: this.mode, explorerUrl: cardanoscanTxUrl(txHash) };
  }

  public async lockOrderPayment(p: LockOrderParams): Promise<LockResult> {
    const w = this.requireWallet();
    if (p.amount <= 0n) throw new CardanoEscrowError("INVALID_INPUT", "Amount must be > 0.");
    if (p.zkCommitmentHex && !/^[0-9a-f]{64}$/i.test(p.zkCommitmentHex)) {
      throw new CardanoEscrowError("INVALID_INPUT", "zkCommitmentHex must be 32 bytes hex.");
    }
    const datum: EscrowDatum = {
      buyerPkh: w.paymentKeyHash,
      sellerPkh: paymentKeyHashOf(p.sellerAddress),
      policyId: this.tusdrfPolicyId,
      assetName: this.tusdrfAssetNameHex,
      amount: p.amount,
      orderIdHex: utf8ToHex(p.orderId),
      deadlinePosix: BigInt(p.deadlinePosix),
      zkCommitmentHex: (p.zkCommitmentHex ?? "").toLowerCase(),
    };
    const lines = [`FARGO escrow lock ${p.orderId}`];
    if (datum.zkCommitmentHex) {
      lines.push("midnight-zk-commitment:", datum.zkCommitmentHex.slice(0, 32), datum.zkCommitmentHex.slice(32));
    }
    let outputIndex = 0;
    let txHash: string;
    try {
      const tx = await this.lucid
        .newTx()
        .pay.ToContract(
          this.scriptAddress,
          { kind: "inline", value: encodeEscrowDatum(datum) },
          { [this.unit]: p.amount },
        )
        .attachMetadata(CIP20_LABEL, cip20(lines))
        .complete();
      const outputs = tx.toTransaction().body().outputs();
      for (let i = 0; i < outputs.len(); i++) {
        if (outputs.get(i).address().to_bech32(undefined) === this.scriptAddress) {
          outputIndex = i;
          break;
        }
      }
      const signed = await tx.sign.withWallet().complete();
      txHash = await signed.submit();
    } catch (err) {
      throw friendly(err);
    }
    return {
      txHash,
      outputIndex,
      mode: this.mode,
      explorerUrl: cardanoscanTxUrl(txHash),
      scriptAddress: this.scriptAddress,
      datum,
    };
  }

  private async fetchEscrowUtxo(ref: EscrowRef): Promise<{ utxo: UTxO; datum: EscrowDatum }> {
    const [utxo] = await this.lucid.utxosByOutRef([ref]);
    if (!utxo) {
      throw new CardanoEscrowError(
        "UTXO_NOT_FOUND",
        "Escrow UTxO not found — it is either already spent or the lock tx is not confirmed yet (wait ~20 s).",
      );
    }
    if (utxo.address !== this.scriptAddress || !utxo.datum) {
      throw new CardanoEscrowError("INVALID_INPUT", "UTxO is not locked at the FARGO escrow script.");
    }
    return { utxo, datum: decodeEscrowDatum(utxo.datum) };
  }

  public async releaseOrderPayment(p: SpendOrderParams): Promise<TxResult> {
    const w = this.requireWallet();
    if (!p.sellerAddress) throw new CardanoEscrowError("INVALID_INPUT", "sellerAddress is required.");
    const { utxo, datum } = await this.fetchEscrowUtxo(p.lock);
    if (datum.buyerPkh !== w.paymentKeyHash) {
      throw new CardanoEscrowError("VALIDATOR_REJECTED", "Only the buyer wallet can release this escrow.");
    }
    if (paymentKeyHashOf(p.sellerAddress) !== datum.sellerPkh) {
      throw new CardanoEscrowError("VALIDATOR_REJECTED", "sellerAddress does not match datum.seller_pkh.");
    }
    const unit = assetUnit(datum.policyId, datum.assetName);
    const orderId = hexToUtf8(datum.orderIdHex);
    const txHash = await this.signAndSubmit(() =>
      this.lucid
        .newTx()
        .collectFrom([utxo], escrowRedeemer("ReleaseByBuyer"))
        .attach.SpendingValidator(this.escrowValidator)
        .addSignerKey(w.paymentKeyHash)
        .pay.ToAddress(p.sellerAddress!, { [unit]: datum.amount })
        .attachMetadata(CIP20_LABEL, cip20([`FARGO escrow release ${orderId}`]))
        .complete(),
    );
    return { txHash, mode: this.mode, explorerUrl: cardanoscanTxUrl(txHash) };
  }

  public async refundOrderPayment(p: SpendOrderParams): Promise<TxResult> {
    const w = this.requireWallet();
    const { utxo, datum } = await this.fetchEscrowUtxo(p.lock);
    if (datum.buyerPkh !== w.paymentKeyHash) {
      throw new CardanoEscrowError("VALIDATOR_REJECTED", "Only the buyer wallet can claim the refund.");
    }
    const validFrom = refundValidFrom(datum.deadlinePosix);
    // The node checks validity against the ledger tip, which trails wall-clock
    // time by up to one block (~20 s): check it before asking for a signature.
    const tip = await this.blockfrost<{ time: number }>("/blocks/latest");
    const tipMs = tip ? tip.time * 1000 : Date.now();
    if (tipMs < validFrom) {
      throw new CardanoEscrowError(
        "NOT_YET_VALID",
        `Deadline not passed on-chain yet — retry in ~${Math.max(1, Math.ceil((validFrom - tipMs) / 1000))} s.`,
      );
    }
    const unit = assetUnit(datum.policyId, datum.assetName);
    const orderId = hexToUtf8(datum.orderIdHex);
    const txHash = await this.signAndSubmit(() =>
      this.lucid
        .newTx()
        .collectFrom([utxo], escrowRedeemer("RefundAfterDeadline"))
        .attach.SpendingValidator(this.escrowValidator)
        .addSignerKey(w.paymentKeyHash)
        .validFrom(validFrom)
        .validTo(Math.max(validFrom, tipMs) + 10 * 60_000)
        .pay.ToAddress(w.address, { [unit]: datum.amount })
        .attachMetadata(CIP20_LABEL, cip20([`FARGO escrow refund ${orderId}`]))
        .complete(),
    );
    return { txHash, mode: this.mode, explorerUrl: cardanoscanTxUrl(txHash) };
  }

  public async verifyEscrowLock(
    ref: EscrowRef,
    expected: { orderId: string; amount: bigint },
  ): Promise<LockVerification> {
    const [utxo] = await this.lucid.utxosByOutRef([ref]);
    if (!utxo) {
      const txUtxos = await this.blockfrost<{
        outputs: { output_index: number; consumed_by_tx?: string | null }[];
      }>(`/txs/${ref.txHash}/utxos`);
      const out = txUtxos?.outputs.find((o) => o.output_index === ref.outputIndex);
      if (out?.consumed_by_tx) {
        return { verified: false, status: "spent", reason: `Spent by ${out.consumed_by_tx}` };
      }
      return { verified: false, status: "not-found", reason: "Not confirmed on Preprod yet" };
    }
    if (utxo.address !== this.scriptAddress || !utxo.datum) {
      return { verified: false, status: "mismatch", reason: "UTxO is not at the escrow script" };
    }
    const datum = decodeEscrowDatum(utxo.datum);
    const locked = utxo.assets[assetUnit(datum.policyId, datum.assetName)] ?? 0n;
    if (datum.orderIdHex !== utf8ToHex(expected.orderId) || locked < expected.amount) {
      return {
        verified: false,
        status: "mismatch",
        datum,
        lockedAmount: locked,
        reason: "Datum order_id or locked amount does not match the order",
      };
    }
    return { verified: true, status: "locked", datum, lockedAmount: locked };
  }

  public async awaitConfirmation(txHash: string): Promise<boolean> {
    try {
      return await this.lucid.awaitTx(txHash, 4_000);
    } catch {
      return false;
    }
  }
}
