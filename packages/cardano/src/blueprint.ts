// SPDX-License-Identifier: Apache-2.0
//
// CIP-57 blueprint access. `plutus.json` is produced by `npm run aiken:build`
// (aiken/ -> src/plutus.json) and shipped with the package so the TypeScript
// app runs the contract without Aiken installed on the user's machine.

import blueprintJson from "./plutus.json" with { type: "json" };
import { TUSDRF_ASSET_NAME_HEX, scriptHashToAddress } from "./core.js";

interface BlueprintValidator {
  readonly title: string;
  readonly compiledCode?: string;
  readonly hash?: string;
}

interface Blueprint {
  readonly preamble: {
    readonly title: string;
    readonly version: string;
    readonly plutusVersion: string;
    readonly compiler?: { readonly name: string; readonly version: string };
  };
  readonly validators: readonly BlueprintValidator[];
}

const blueprint = blueprintJson as unknown as Blueprint;

export const ESCROW_VALIDATOR_TITLE = "escrow.escrow.spend";
export const MANAGED_ESCROW_VALIDATOR_TITLE = "escrow.managed_escrow.spend";
export const TUSDRF_POLICY_TITLE = "tusdrf.tusdrf_faucet.mint";

export interface CompiledScript {
  readonly title: string;
  /** Single-CBOR-wrapped flat UPLC as emitted by Aiken */
  readonly compiledCode: string;
  /** Blake2b-224 script hash */
  readonly hash: string;
}

export interface EscrowBlueprint {
  readonly compiled: boolean;
  readonly compilerVersion: string;
  readonly plutusVersion: string;
  readonly escrow?: CompiledScript;
  /** ContractsLibrary Settings-gated parameterised escrow validator */
  readonly managedEscrow?: CompiledScript;
  readonly tusdrfPolicy?: CompiledScript;
  /** Preprod enterprise script address (only when compiled) */
  readonly escrowAddress?: string;
  readonly tusdrfPolicyId?: string;
  readonly tusdrfAssetNameHex: string;
}

function pick(title: string): CompiledScript | undefined {
  const v = blueprint.validators.find((x) => x.title === title);
  if (!v?.compiledCode || !v.hash) return undefined;
  return { title, compiledCode: v.compiledCode, hash: v.hash };
}

export function loadEscrowBlueprint(): EscrowBlueprint {
  const escrow = pick(ESCROW_VALIDATOR_TITLE);
  const managedEscrow = pick(MANAGED_ESCROW_VALIDATOR_TITLE);
  const tusdrfPolicy = pick(TUSDRF_POLICY_TITLE);
  return {
    compiled: Boolean(escrow && tusdrfPolicy),
    compilerVersion: blueprint.preamble.compiler?.version ?? "unknown",
    plutusVersion: blueprint.preamble.plutusVersion,
    escrow,
    managedEscrow,
    tusdrfPolicy,
    escrowAddress: escrow ? scriptHashToAddress(escrow.hash) : undefined,
    tusdrfPolicyId: tusdrfPolicy?.hash,
    tusdrfAssetNameHex: TUSDRF_ASSET_NAME_HEX,
  };
}
