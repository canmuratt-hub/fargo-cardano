// SPDX-License-Identifier: Apache-2.0
//
// Pure, dependency-free escrow primitives shared by the Lucid Preprod backend,
// the Dry-Run emulator, the FARGO gateway (@fargo/sdk) and the web app.

export const TUSDRF_TICKER = "tUSDrf";
export const TUSDRF_DECIMALS = 6;
/** hex("tUSDrf") */
export const TUSDRF_ASSET_NAME_HEX = "745553447266";
/** Faucet cap enforced on-chain by validators/tusdrf.ak (10,000 tUSDrf / tx). */
export const TUSDRF_MAX_MINT_PER_TX = 10_000n * 10n ** BigInt(TUSDRF_DECIMALS);

export const PREPROD_NETWORK_ID = 0;
export const BLOCKFROST_PREPROD_URL = "https://cardano-preprod.blockfrost.io/api/v0";
export const CARDANOSCAN_PREPROD = "https://preprod.cardanoscan.io";

/** Jury quick-refund test (90 s) or the standard 24 h confirmation window. */
export type EscrowDeadlineMode = "jury-90s" | "standard-24h";

export const ESCROW_DEADLINE_MS: Record<EscrowDeadlineMode, number> = {
  "jury-90s": 90_000,
  "standard-24h": 24 * 60 * 60 * 1000,
};

/** TS mirror of the Aiken `EscrowDatum` (field order matters for Plutus Data). */
export interface EscrowDatum {
  readonly buyerPkh: string;
  readonly sellerPkh: string;
  /** "" for tADA */
  readonly policyId: string;
  /** "" for tADA */
  readonly assetName: string;
  readonly amount: bigint;
  /** hex(utf8(order id)) */
  readonly orderIdHex: string;
  readonly deadlinePosix: bigint;
  /** 32-byte Midnight commitment hex, or "" */
  readonly zkCommitmentHex: string;
}

export type EscrowRedeemer = "ReleaseByBuyer" | "RefundAfterDeadline";

/** Constructor index of each redeemer in the Aiken type declaration. */
export const ESCROW_REDEEMER_INDEX: Record<EscrowRedeemer, number> = {
  ReleaseByBuyer: 0,
  RefundAfterDeadline: 1,
};

// ---------------------------------------------------------------------------
// Units, text & hex helpers
// ---------------------------------------------------------------------------

export function utf8ToHex(text: string): string {
  return Array.from(new TextEncoder().encode(text), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function hexToUtf8(hex: string): string {
  return new TextDecoder().decode(hexToBytes(hex));
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new Error(`Invalid hex string: ${hex.slice(0, 16)}…`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** "100" / "100.5" / 100 -> base units (6 decimals) */
export function toBaseUnits(
  amount: number | string,
  decimals = TUSDRF_DECIMALS,
): bigint {
  const str = typeof amount === "number" ? amount.toFixed(decimals) : amount.trim();
  if (!/^\d+(\.\d+)?$/.test(str)) {
    throw new Error(`Invalid token amount: ${amount}`);
  }
  const [whole, frac = ""] = str.split(".");
  const fracPadded = `${frac}${"0".repeat(decimals)}`.slice(0, decimals);
  return BigInt(whole!) * 10n ** BigInt(decimals) + BigInt(fracPadded || "0");
}

export function formatUnits(
  base: bigint,
  decimals = TUSDRF_DECIMALS,
  maxFraction = 2,
): string {
  const neg = base < 0n;
  const abs = neg ? -base : base;
  const div = 10n ** BigInt(decimals);
  const whole = abs / div;
  const frac = (abs % div).toString().padStart(decimals, "0").slice(0, maxFraction);
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fracTrim = frac.replace(/0+$/, "");
  return `${neg ? "-" : ""}${wholeStr}${fracTrim ? `.${fracTrim}` : ""}`;
}

export function assetUnit(policyId: string, assetNameHex: string): string {
  return policyId === "" ? "lovelace" : `${policyId}${assetNameHex}`;
}

export function computeDeadline(mode: EscrowDeadlineMode, nowMs = Date.now()): number {
  return nowMs + ESCROW_DEADLINE_MS[mode];
}

/**
 * Lower validity bound for a refund tx. Lucid floors POSIX time to a slot
 * (1 s), so +2 s guarantees the on-chain bound is strictly > deadline.
 */
export function refundValidFrom(deadlinePosix: number | bigint): number {
  return Number(deadlinePosix) + 2_000;
}

export function cardanoscanTxUrl(txHash: string): string {
  return `${CARDANOSCAN_PREPROD}/transaction/${txHash}`;
}

export function cardanoscanAddressUrl(address: string): string {
  return `${CARDANOSCAN_PREPROD}/address/${address}`;
}

export function shortAddress(address: string, head = 12, tail = 6): string {
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

// ---------------------------------------------------------------------------
// Bech32 (BIP-173, no length limit — Cardano addresses exceed 90 chars)
// ---------------------------------------------------------------------------

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GENERATORS = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: readonly number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) chk ^= GENERATORS[i]!;
    }
  }
  return chk;
}

function hrpExpand(hrp: string): number[] {
  const codes = Array.from(hrp, (c) => c.charCodeAt(0));
  return [...codes.map((c) => c >> 5), 0, ...codes.map((c) => c & 31)];
}

function convertBits(
  data: ArrayLike<number>,
  from: number,
  to: number,
  pad: boolean,
): number[] {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  const maxv = (1 << to) - 1;
  for (let i = 0; i < data.length; i++) {
    acc = ((acc << from) | data[i]!) & 0xffffff;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (to - bits)) & maxv);
  } else if (bits >= from || ((acc << (to - bits)) & maxv) !== 0) {
    throw new Error("Invalid bech32 padding");
  }
  return out;
}

export function bech32Encode(hrp: string, bytes: Uint8Array): string {
  const data = convertBits(bytes, 8, 5, true);
  const mod = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...data, ...checksum].map((d) => CHARSET[d]).join("")}`;
}

export function bech32Decode(text: string): { hrp: string; bytes: Uint8Array } {
  const lower = text.toLowerCase();
  if (lower !== text && text.toUpperCase() !== text) {
    throw new Error("Mixed-case bech32 string");
  }
  const sep = lower.lastIndexOf("1");
  if (sep < 1 || sep + 7 > lower.length) throw new Error("Invalid bech32 string");
  const hrp = lower.slice(0, sep);
  const values = Array.from(lower.slice(sep + 1), (c) => {
    const v = CHARSET.indexOf(c);
    if (v === -1) throw new Error(`Invalid bech32 character: ${c}`);
    return v;
  });
  if (polymod([...hrpExpand(hrp), ...values]) !== 1) {
    throw new Error("Invalid bech32 checksum");
  }
  return { hrp, bytes: new Uint8Array(convertBits(values.slice(0, -6), 5, 8, false)) };
}

// ---------------------------------------------------------------------------
// Shelley address helpers (CIP-19)
// ---------------------------------------------------------------------------

export interface PaymentCredential {
  readonly type: "Key" | "Script";
  readonly hash: string;
}

export interface ParsedAddress {
  readonly networkId: number;
  readonly payment: PaymentCredential;
  readonly hasStake: boolean;
}

export function parseShelleyAddress(address: string): ParsedAddress {
  const { hrp, bytes } = bech32Decode(address);
  if (hrp !== "addr" && hrp !== "addr_test") {
    throw new Error(`Not a Shelley payment address: ${hrp}`);
  }
  if (bytes.length < 29) throw new Error("Address payload too short");
  const header = bytes[0]!;
  const kind = header >> 4;
  if (kind > 7) throw new Error("Unsupported address type (pointer/byron/reward)");
  return {
    networkId: header & 0x0f,
    payment: {
      type: kind % 2 === 0 ? "Key" : "Script",
      hash: bytesToHex(bytes.slice(1, 29)),
    },
    hasStake: kind <= 3,
  };
}

/** Payment key hash of a (base or enterprise) key address. */
export function paymentKeyHashOf(address: string): string {
  const parsed = parseShelleyAddress(address);
  if (parsed.payment.type !== "Key") {
    throw new Error("Address payment credential is a script, not a key");
  }
  return parsed.payment.hash;
}

export function enterpriseAddress(
  credential: PaymentCredential,
  networkId = PREPROD_NETWORK_ID,
): string {
  const hash = hexToBytes(credential.hash);
  if (hash.length !== 28) throw new Error("Credential hash must be 28 bytes");
  const header = ((credential.type === "Key" ? 0x6 : 0x7) << 4) | (networkId & 0x0f);
  const payload = new Uint8Array(29);
  payload[0] = header;
  payload.set(hash, 1);
  return bech32Encode(networkId === 1 ? "addr" : "addr_test", payload);
}

export function scriptHashToAddress(scriptHash: string, networkId = PREPROD_NETWORK_ID): string {
  return enterpriseAddress({ type: "Script", hash: scriptHash }, networkId);
}

// ---------------------------------------------------------------------------
// TS mirror of validators/escrow.ak (used by the emulator & unit tests)
// ---------------------------------------------------------------------------

export interface EscrowSpendContext {
  /** Required signer payment key hashes (tx.extra_signatories) */
  readonly signers: readonly string[];
  readonly outputs: readonly {
    readonly paymentKeyHash?: string;
    readonly assets: Readonly<Record<string, bigint>>;
  }[];
  /** Inclusive lower validity bound (POSIX ms); undefined = -infinity */
  readonly validFromPosix?: number | bigint;
  /** Number of tx inputs locked at the escrow script address */
  readonly escrowInputCount: number;
}

export type EscrowCheck = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export function evaluateEscrowSpend(
  datum: EscrowDatum,
  redeemer: EscrowRedeemer,
  ctx: EscrowSpendContext,
): EscrowCheck {
  if (datum.amount <= 0n) return { ok: false, reason: "datum.amount must be > 0" };
  if (!ctx.signers.includes(datum.buyerPkh)) {
    return { ok: false, reason: "Transaction is not signed by buyer_pkh" };
  }
  if (ctx.escrowInputCount !== 1) {
    return {
      ok: false,
      reason: "Exactly one escrow input per transaction (double-satisfaction guard)",
    };
  }
  if (redeemer === "ReleaseByBuyer") {
    const unit = assetUnit(datum.policyId, datum.assetName);
    const paid = ctx.outputs.some(
      (o) => o.paymentKeyHash === datum.sellerPkh && (o.assets[unit] ?? 0n) >= datum.amount,
    );
    return paid
      ? { ok: true }
      : { ok: false, reason: "No output pays the full amount to seller_pkh" };
  }
  if (ctx.validFromPosix === undefined) {
    return { ok: false, reason: "Refund requires a finite lower validity bound" };
  }
  return BigInt(ctx.validFromPosix) > datum.deadlinePosix
    ? { ok: true }
    : { ok: false, reason: "Refund is only valid after deadline_posix" };
}
