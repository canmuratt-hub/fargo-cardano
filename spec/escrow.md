# FARGO Escrow & Private Commerce Specification

## 1. Overview

FARGO is a delivery-confirmed stablecoin escrow protocol for e-commerce and B2B
trade on Cardano (Plutus V3), integrated with **`contracts-library` Settings**
as an on-chain emergency circuit breaker and optional **Midnight Network
Compact** zero-knowledge compliance commitments.

## 2. Actors

- **Buyer (`buyer_pkh`)**: Locks payment (`tUSDrf` or `ADA`) into the escrow
  script, confirms delivery to release funds to the seller, or reclaims funds
  after `deadline_posix` expires.
- **Seller (`seller_pkh`)**: Verifies on-chain payment lock before shipping and
  receives `>= amount` upon `ReleaseByBuyer`.
- **Protocol Administrator (`authKeyHash`)**: Manages the `contracts-library`
  Settings UTxO (`pause_protocol: Bool`) via `propose` and `apply` transactions.

## 3. Assets

- **Settings NFT (`settings_policy` + `"settings"`)**: Minted and governed by
  `@contracts-library/meshjs` (`settingsTypedScript`), referenced as a read-only
  reference input by `managed_escrow`.
- **`tUSDrf` (`tusdrf_faucet`)**: Clearly-labelled Cardano Preprod/Preview
  Testnet Demo Token representing RealFi `USDrf` (6 decimals, max 10,000
  `tUSDrf` per faucet transaction).

## 4. Validators (`on-chain/validators/`)

### 4.1 `escrow.managed_escrow(settings_policy, settings_token_name)`

- **Datum (`EscrowDatum`)**:
  `buyer_pkh`, `seller_pkh`, `policy_id`, `asset_name`, `amount`, `order_id`,
  `deadline_posix`, `zk_commitment`.
- **Redeemer (`EscrowRedeemer`)**:
  - `ReleaseByBuyer` (`Constr 0 []`)
  - `RefundAfterDeadline` (`Constr 1 []`)
- **Rules Enforced**:
  1. Reads `ProtocolSettings { pause_protocol }` from the reference input
     carrying `(settings_policy, settings_token_name)` via
     `contracts_library/settings/utils.get_settings_datum`.
  2. `amount > 0`.
  3. `buyer_pkh` must sign (`extra_signatories`).
  4. **Single escrow input invariant**: `count(inputs at own script credential) == 1`
     (prevents double-satisfaction and batched double-refund attacks).
  5. If `ReleaseByBuyer`: `!settings.pause_protocol` AND at least one output
     pays `>= amount` of `(policy_id, asset_name)` to `VerificationKey(seller_pkh)`.
  6. If `RefundAfterDeadline`: `validity_range` is strictly after
     `deadline_posix` (buyers may still recover expired funds even while
     releases are paused).

### 4.2 `escrow.escrow`

Unparameterised standalone escrow enforcing rules 2–6 directly for zero-setup
Preprod / browser-emulator checkout flows.

### 4.3 `tusdrf.tusdrf_faucet`

Allows minting or burning exclusively the token name `"tUSDrf"` with
`qty != 0` and `qty <= 10_000_000_000` (10,000 `tUSDrf`) per transaction.

## 5. Key Invariants

- **No seller rug-pull / unauthorized release**: Seller cannot spend locked
  funds without `buyer_pkh` signature.
- **No premature buyer clawback**: Buyer cannot refund prior to or at
  `deadline_posix`; an unbounded validity interval is rejected.
- **No double-satisfaction**: One seller output cannot satisfy two escrow inputs.
- **Emergency circuit breaker (`ContractsLibrary`)**: Pausing the Settings
  instance immediately halts `ReleaseByBuyer` across `managed_escrow` without
  trapping expired buyer refunds.
