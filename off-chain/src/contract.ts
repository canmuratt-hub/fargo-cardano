import {
  applyParamsToScript,
  type BuiltTx,
  deserializeAddress,
  guard,
  type IFetcher,
  type ISubmitter,
  mConStr0,
  mConStr1,
  mint,
  type NetworkInput,
  output,
  referenceInput,
  resolveScriptHash,
  spend,
  stringToHex,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.generated.js";

// Core, framework-agnostic MeshJS bindings for FARGO Escrow, gated by the
// contracts-library Settings protocol (beta). Safe to import in browser or Node.

export const LANGUAGE_VERSION = "V3" as const;
export const TUSDRF_TOKEN_NAME = "tUSDrf";
export const TUSDRF_TOKEN_NAME_HEX = stringToHex(TUSDRF_TOKEN_NAME);

export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};

export type EscrowValidators = {
  /** Compiled code of `escrow.managed_escrow.spend` (ContractsLibrary Settings-gated). */
  managedEscrow: string;
  /** Compiled code of `escrow.escrow.spend` (standalone). */
  escrow: string;
  /** Compiled code of `tusdrf.tusdrf_faucet.mint`. */
  tusdrfFaucet: string;
};

export type SettingsRef = {
  policyId: string;
  tokenName: string;
  address: string;
};

export type EscrowScripts = {
  managedEscrowScript: string;
  managedEscrowHash: string;
  managedEscrowAddress: string;
  standaloneEscrowScript: string;
  standaloneEscrowHash: string;
  standaloneEscrowAddress: string;
  tusdrfFaucetScript: string;
  tusdrfPolicyId: string;
  tusdrfAssetNameHex: string;
  tusdrfUnit: string;
};

export type EscrowOrderParams = {
  buyerPkh: string;
  sellerAddress: string;
  sellerPkh?: string;
  policyId?: string;
  assetNameHex?: string;
  amount: bigint;
  orderId: string;
  deadlinePosix: number;
  zkCommitmentHex?: string;
  lovelaceDeposit?: bigint;
};

export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith(`.${suffix}`),
  );
  if (!validator) {
    const known = blueprint.validators.map((v) => v.title).join(", ");
    throw new Error(
      `Validator "${suffix}" not found in blueprint. Available: ${known}`,
    );
  }
  return validator.compiledCode;
}

export function getEscrowValidators(blueprint: Blueprint): EscrowValidators {
  return {
    managedEscrow: findValidator(blueprint, "managed_escrow.spend"),
    escrow: findValidator(blueprint, "escrow.spend"),
    tusdrfFaucet: findValidator(blueprint, "tusdrf_faucet.mint"),
  };
}

export { bundledBlueprint };

export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}

export function getBundledValidators(): EscrowValidators {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run the " +
        "off-chain `just build`.",
    );
  }
  return getEscrowValidators(bundledBlueprint);
}

export type EscrowProvider = IFetcher & ISubmitter;
/** Backwards-compatible alias used by ./settings.ts */
export type GiftCardProvider = EscrowProvider;

export async function findSettingsUtxo(
  fetcher: IFetcher,
  settings: SettingsRef,
): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(
    settings.address,
    settings.policyId + settings.tokenName,
  );
  return utxos.find((u) => u.output.plutusData !== undefined);
}

export type FargoEscrowContractInput = {
  provider: EscrowProvider;
  network: NetworkInput;
  wallet: TxWallet;
  settings: SettingsRef;
};

export class FargoEscrowContract {
  private readonly provider: EscrowProvider;
  private readonly wallet: TxWallet;
  private readonly settings: SettingsRef;
  private readonly builder: TxBuilder;
  private readonly validators: EscrowValidators;

  constructor(input: FargoEscrowContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.settings = input.settings;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.validators = getBundledValidators();
  }

  /** Apply ContractsLibrary Settings NFT parameters to `managed_escrow.spend`. */
  private managedEscrowCbor(): string {
    return applyParamsToScript(this.validators.managedEscrow, [
      this.settings.policyId,
      this.settings.tokenName,
    ]);
  }

  /** Derive all script hashes, addresses, and tUSDrf asset identifiers (pure). */
  getScripts(): EscrowScripts {
    const managedEscrowScript = this.managedEscrowCbor();
    const managedEscrowHash = resolveScriptHash(managedEscrowScript, LANGUAGE_VERSION);
    const standaloneEscrowScript = this.validators.escrow;
    const standaloneEscrowHash = resolveScriptHash(standaloneEscrowScript, LANGUAGE_VERSION);
    const tusdrfFaucetScript = this.validators.tusdrfFaucet;
    const tusdrfPolicyId = resolveScriptHash(tusdrfFaucetScript, LANGUAGE_VERSION);

    return {
      managedEscrowScript,
      managedEscrowHash,
      managedEscrowAddress: this.builder.scriptAddress({
        code: managedEscrowScript,
        version: LANGUAGE_VERSION,
      }),
      standaloneEscrowScript,
      standaloneEscrowHash,
      standaloneEscrowAddress: this.builder.scriptAddress({
        code: standaloneEscrowScript,
        version: LANGUAGE_VERSION,
      }),
      tusdrfFaucetScript,
      tusdrfPolicyId,
      tusdrfAssetNameHex: TUSDRF_TOKEN_NAME_HEX,
      tusdrfUnit: tusdrfPolicyId + TUSDRF_TOKEN_NAME_HEX,
    };
  }

  /** Mint demo `tUSDrf` stablecoins via the on-chain `tusdrf_faucet` policy. */
  mintTestUsdrf = async (amountBaseUnits: bigint): Promise<BuiltTx> => {
    const { tusdrfFaucetScript, tusdrfAssetNameHex } = this.getScripts();
    return this.builder.build(
      [
        mint.plutus({
          script: { code: tusdrfFaucetScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([]) },
          assets: { [tusdrfAssetNameHex]: amountBaseUnits },
        }),
      ],
      { payer: this.wallet },
    );
  };

  /** Lock payment into the ContractsLibrary Settings-gated `managed_escrow` script. */
  lockPayment = async (params: EscrowOrderParams): Promise<BuiltTx> => {
    const scripts = this.getScripts();
    const sellerPkh =
      params.sellerPkh ?? deserializeAddress(params.sellerAddress).pubKeyHash;
    if (!sellerPkh) {
      throw new Error("Seller address does not contain a payment key hash");
    }
    const policyId = params.policyId ?? "";
    const assetNameHex = params.assetNameHex ?? "";
    const unit = policyId + assetNameHex;

    const lockValue: { lovelace: bigint } & Record<string, bigint> = unit
      ? { lovelace: params.lovelaceDeposit ?? 2_000_000n, [unit]: params.amount }
      : { lovelace: params.amount };

    const datum = mConStr0([
      params.buyerPkh,
      sellerPkh,
      policyId,
      assetNameHex,
      params.amount,
      stringToHex(params.orderId),
      params.deadlinePosix,
      params.zkCommitmentHex ?? "",
    ]);

    return this.builder.build(
      [
        output({
          address: scripts.managedEscrowAddress,
          value: lockValue,
          datum: { type: "inline", data: datum },
          label: "escrowLock",
        }),
      ],
      { payer: this.wallet },
    );
  };

  /**
   * Release locked escrow payment to the seller. Attaches the ContractsLibrary
   * Settings UTxO as a reference input — fails script evaluation when
   * `pause_protocol` is true.
   */
  releasePayment = async (options: {
    escrowUtxo: UTxO;
    buyerPkh: string;
    sellerAddress: string;
    amount: bigint;
    assetUnit?: string;
  }): Promise<BuiltTx> => {
    const settingsUtxo = await findSettingsUtxo(this.provider, this.settings);
    if (settingsUtxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.settings.address}. ` +
          "Launch the Settings instance first (`just settings-init`).",
      );
    }
    const { managedEscrowScript } = this.getScripts();
    const payoutValue: { lovelace: bigint } & Record<string, bigint> = options.assetUnit
      ? { lovelace: 2_000_000n, [options.assetUnit]: options.amount }
      : { lovelace: options.amount };

    return this.builder.build(
      [
        spend.plutus({
          utxo: options.escrowUtxo,
          script: { code: managedEscrowScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr0([]) },
          label: "escrowRelease",
        }),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        guard.pubKey({ keyHash: options.buyerPkh }),
        output({
          address: options.sellerAddress,
          value: payoutValue,
          label: "sellerPayout",
        }),
      ],
      { payer: this.wallet },
    );
  };

  /** Refund an expired escrow UTxO back to the buyer after `deadlinePosix`. */
  refundPayment = async (options: {
    escrowUtxo: UTxO;
    buyerPkh: string;
    validFromPosix: number;
  }): Promise<BuiltTx> => {
    const settingsUtxo = await findSettingsUtxo(this.provider, this.settings);
    if (settingsUtxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.settings.address}. ` +
          "Launch the Settings instance first (`just settings-init`).",
      );
    }
    const { managedEscrowScript } = this.getScripts();

    return this.builder.build(
      [
        spend.plutus({
          utxo: options.escrowUtxo,
          script: { code: managedEscrowScript, version: LANGUAGE_VERSION },
          redeemer: { data: mConStr1([]) },
          label: "escrowRefund",
        }),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        guard.pubKey({ keyHash: options.buyerPkh }),
        validity({ from: options.validFromPosix }),
      ],
      { payer: this.wallet },
    );
  };

  getEscrowUtxo = async (txHash: string): Promise<UTxO | undefined> => {
    const utxos = await this.provider.fetchUTxOs(txHash);
    return utxos.find((u) => u.output.plutusData !== undefined);
  };
}
