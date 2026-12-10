//// FARGO — Delivery-confirmed stablecoin escrow on Cardano (Plutus V3),
//// integrated with the `contracts-library` Settings protocol (circuit breaker).
////
//// Validators exported in this module:
//// 1. `managed_escrow(settings_policy, settings_token_name)`:
////    Parameterised by a `contracts-library` Settings NFT. Reads the Settings
////    UTxO as a reference input via `protocol_settings.read(...)`.
////    - `ReleaseByBuyer`: requires `!settings.pause_protocol`, buyer signature,
////      single escrow input (anti-double-satisfaction), and full seller payout.
////    - `RefundAfterDeadline`: requires buyer signature, single escrow input,
////      and transaction lower validity bound strictly after `deadline_posix`
////      (buyers can still recover expired funds even during a protocol pause,
////      provided the valid Settings reference input is attached).
//// 2. `escrow`:
////    Unparameterised standalone variant with identical payment, deadline, and
////    anti-double-satisfaction invariants for direct Preprod / emulator flows.

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/interval
use cardano/address.{Credential, VerificationKey}
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Input, Output, OutputReference, Transaction}
use helpers.{test_settings_policy, test_settings_token_name, with_settings}
use protocol_settings

pub type EscrowDatum {
  /// Buyer wallet payment key hash (28 bytes)
  buyer_pkh: VerificationKeyHash,
  /// Seller wallet payment key hash (28 bytes)
  seller_pkh: VerificationKeyHash,
  /// tUSDrf policy id (or #"" for ADA/tADA)
  policy_id: PolicyId,
  /// "tUSDrf" as hex (or #"" for ADA/tADA)
  asset_name: AssetName,
  /// Base units, e.g. 100_000_000 = 100 tUSDrf (6 decimals)
  amount: Int,
  /// Store order reference, e.g. "ORD-2026-1001"
  order_id: ByteArray,
  /// Delivery-confirmation deadline (POSIX milliseconds)
  deadline_posix: Int,
  /// Optional Midnight `fargo.compact` ZK commitment (32 bytes) or #""
  zk_commitment: ByteArray,
}

pub type EscrowRedeemer {
  ReleaseByBuyer
  RefundAfterDeadline
}

/// ContractsLibrary Settings-gated escrow validator.
validator managed_escrow(
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  spend(
    datum: Option<EscrowDatum>,
    redeemer: EscrowRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    let settings =
      protocol_settings.read(self, settings_policy, settings_token_name)
    expect Some(d) = datum

    let allowed_under_settings =
      when redeemer is {
        ReleaseByBuyer -> !settings.pause_protocol
        RefundAfterDeadline -> True
      }

    allowed_under_settings? && check_escrow_spend(d, redeemer, own_ref, self)
  }

  else(_) {
    fail
  }
}

/// Standalone escrow validator (used by browser emulator & direct Preprod flows).
validator escrow {
  spend(
    datum: Option<EscrowDatum>,
    redeemer: EscrowRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(d) = datum
    check_escrow_spend(d, redeemer, own_ref, self)
  }

  else(_) {
    fail
  }
}

fn check_escrow_spend(
  d: EscrowDatum,
  redeemer: EscrowRedeemer,
  own_ref: OutputReference,
  self: Transaction,
) -> Bool {
  expect Some(own_input) = transaction.find_input(self.inputs, own_ref)
  let own_credential = own_input.output.address.payment_credential

  and {
    (d.amount > 0)?,
    list.has(self.extra_signatories, d.buyer_pkh)?,
    single_escrow_input(self.inputs, own_credential)?,
    when redeemer is {
      ReleaseByBuyer -> paid_to_seller(self.outputs, d)?
      RefundAfterDeadline ->
        interval.is_entirely_after(self.validity_range, d.deadline_posix)?
    },
  }
}

fn paid_to_seller(outputs: List<Output>, d: EscrowDatum) -> Bool {
  list.any(
    outputs,
    fn(o) {
      and {
        o.address.payment_credential == VerificationKey(d.seller_pkh),
        assets.quantity_of(o.value, d.policy_id, d.asset_name) >= d.amount,
      }
    },
  )
}

fn single_escrow_input(inputs: List<Input>, own_credential: Credential) -> Bool {
  list.count(
    inputs,
    fn(i) { i.output.address.payment_credential == own_credential },
  ) == 1
}

// ---------------------------------------------------------------------------
// Unit tests (`aiken check`) — Standalone + ContractsLibrary Settings tests
// ---------------------------------------------------------------------------

const buyer: ByteArray =
  #"b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0"

const seller: ByteArray =
  #"5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e"

const attacker: ByteArray =
  #"dededededededededededededededededededededededededededede"

const script_hash: ByteArray =
  #"ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec0ec"

const usd_policy: ByteArray =
  #"0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d"

const usd_name: ByteArray = "tUSDrf"

const deadline: Int = 1_765_000_000_000

const amount: Int = 100_000_000

fn test_datum() -> EscrowDatum {
  EscrowDatum {
    buyer_pkh: buyer,
    seller_pkh: seller,
    policy_id: usd_policy,
    asset_name: usd_name,
    amount,
    order_id: "ORD-2026-1001",
    deadline_posix: deadline,
    zk_commitment: #"",
  }
}

fn escrow_ref(ix: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000001",
    output_index: ix,
  }
}

fn escrow_input(ix: Int) -> Input {
  Input {
    output_reference: escrow_ref(ix),
    output: Output {
      address: address.from_script(script_hash),
      value: assets.from_lovelace(2_000_000)
        |> assets.add(usd_policy, usd_name, amount),
      datum: transaction.InlineDatum(test_datum()),
      reference_script: None,
    },
  }
}

fn pay_to(pkh: ByteArray, qty: Int) -> Output {
  Output {
    address: address.from_verification_key(pkh),
    value: assets.from_lovelace(1_500_000)
      |> assets.add(usd_policy, usd_name, qty),
    datum: transaction.NoDatum,
    reference_script: None,
  }
}

fn base_tx(signers: List<ByteArray>, outputs: List<Output>) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [escrow_input(0)],
    outputs: outputs,
    extra_signatories: signers,
  }
}

fn run_managed(redeemer: EscrowRedeemer, tx: Transaction) -> Bool {
  managed_escrow.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(test_datum()),
    redeemer,
    escrow_ref(0),
    tx,
  )
}

test managed_release_when_protocol_live() {
  let tx = base_tx([buyer], [pay_to(seller, amount)]) |> with_settings(False)
  run_managed(ReleaseByBuyer, tx)
}

test managed_release_blocked_when_protocol_paused() {
  let tx = base_tx([buyer], [pay_to(seller, amount)]) |> with_settings(True)
  !run_managed(ReleaseByBuyer, tx)
}

test managed_release_fails_without_settings_reference() fail {
  let tx = base_tx([buyer], [pay_to(seller, amount)])
  run_managed(ReleaseByBuyer, tx)
}

test managed_refund_allowed_even_when_paused_after_deadline() {
  let tx =
    Transaction {
      ..base_tx([buyer], [pay_to(buyer, amount)]),
      validity_range: interval.after(deadline + 1_000),
    }
      |> with_settings(True)
  run_managed(RefundAfterDeadline, tx)
}

test release_by_buyer_pays_seller() {
  let tx = base_tx([buyer], [pay_to(seller, amount)])
  escrow.spend(Some(test_datum()), ReleaseByBuyer, escrow_ref(0), tx)
}

test release_rejects_missing_buyer_signature() {
  let tx = base_tx([seller], [pay_to(seller, amount)])
  !escrow.spend(Some(test_datum()), ReleaseByBuyer, escrow_ref(0), tx)
}

test release_rejects_partial_payment() {
  let tx = base_tx([buyer], [pay_to(seller, amount - 1)])
  !escrow.spend(Some(test_datum()), ReleaseByBuyer, escrow_ref(0), tx)
}

test release_rejects_payment_to_wrong_address() {
  let tx = base_tx([buyer], [pay_to(attacker, amount)])
  !escrow.spend(Some(test_datum()), ReleaseByBuyer, escrow_ref(0), tx)
}

test refund_after_deadline_succeeds() {
  let tx =
    Transaction {
      ..base_tx([buyer], [pay_to(buyer, amount)]),
      validity_range: interval.after(deadline + 1_000),
    }
  escrow.spend(Some(test_datum()), RefundAfterDeadline, escrow_ref(0), tx)
}

test refund_before_deadline_rejected() {
  let tx =
    Transaction {
      ..base_tx([buyer], [pay_to(buyer, amount)]),
      validity_range: interval.after(deadline - 60_000),
    }
  !escrow.spend(Some(test_datum()), RefundAfterDeadline, escrow_ref(0), tx)
}

test refund_exactly_at_deadline_rejected() {
  let tx =
    Transaction {
      ..base_tx([buyer], [pay_to(buyer, amount)]),
      validity_range: interval.after(deadline),
    }
  !escrow.spend(Some(test_datum()), RefundAfterDeadline, escrow_ref(0), tx)
}

test refund_with_unbounded_validity_rejected() {
  let tx = base_tx([buyer], [pay_to(buyer, amount)])
  !escrow.spend(Some(test_datum()), RefundAfterDeadline, escrow_ref(0), tx)
}

test refund_rejects_non_buyer_after_deadline() {
  let tx =
    Transaction {
      ..base_tx([attacker], [pay_to(attacker, amount)]),
      validity_range: interval.after(deadline + 1_000),
    }
  !escrow.spend(Some(test_datum()), RefundAfterDeadline, escrow_ref(0), tx)
}

test double_satisfaction_two_escrows_one_payment_rejected() {
  let tx =
    Transaction {
      ..base_tx([buyer], [pay_to(seller, amount)]),
      inputs: [escrow_input(0), escrow_input(1)],
    }
  !escrow.spend(Some(test_datum()), ReleaseByBuyer, escrow_ref(0), tx)
}

test double_refund_batched_rejected() {
  let tx =
    Transaction {
      ..base_tx([buyer], [pay_to(buyer, amount * 2)]),
      inputs: [escrow_input(0), escrow_input(1)],
      validity_range: interval.after(deadline + 1_000),
    }
  !escrow.spend(Some(test_datum()), RefundAfterDeadline, escrow_ref(0), tx)
}

test missing_datum_fails() fail {
  let tx = base_tx([buyer], [pay_to(seller, amount)])
  escrow.spend(None, ReleaseByBuyer, escrow_ref(0), tx)
}
