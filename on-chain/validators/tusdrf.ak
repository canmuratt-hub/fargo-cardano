//// FARGO — tUSDrf "Testnet Demo Token" minting policy (faucet).
////
//// RealFi's mainnet USDrf stablecoin does not exist on Cardano Preprod/Preview,
//// so the demo uses this clearly-labelled TEST asset. Anyone may mint (faucet)
//// or burn, but only the single asset name "tUSDrf" and at most 10,000 tUSDrf
//// (6 decimals) per transaction. It has NO monetary value.

use aiken/collection/dict
use cardano/assets.{PolicyId}
use cardano/transaction.{Transaction}

/// 10,000 tUSDrf with 6 decimals — per-transaction faucet cap.
pub const max_mint_per_tx: Int = 10_000_000_000

pub const token_name: ByteArray = "tUSDrf"

validator tusdrf_faucet {
  mint(_redeemer: Data, policy_id: PolicyId, self: Transaction) {
    when dict.to_pairs(assets.tokens(self.mint, policy_id)) is {
      [Pair(name, qty)] -> and {
          (name == token_name)?,
          (qty != 0)?,
          (qty <= max_mint_per_tx)?,
        }
      _ -> False
    }
  }

  else(_) {
    fail
  }
}

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

const test_policy: ByteArray =
  #"0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d"

fn mint_tx(name: ByteArray, qty: Int) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    mint: assets.from_asset(test_policy, name, qty),
  }
}

test faucet_mints_500_tusdrf() {
  tusdrf_faucet.mint(Void, test_policy, mint_tx(token_name, 500_000_000))
}

test faucet_allows_burn() {
  tusdrf_faucet.mint(Void, test_policy, mint_tx(token_name, -100_000_000))
}

test faucet_rejects_over_cap() {
  !tusdrf_faucet.mint(
    Void,
    test_policy,
    mint_tx(token_name, max_mint_per_tx + 1),
  )
}

test faucet_rejects_other_asset_names() {
  !tusdrf_faucet.mint(Void, test_policy, mint_tx("USDrf", 1_000_000))
}

test faucet_rejects_multiple_assets() {
  let tx =
    Transaction {
      ..transaction.placeholder,
      mint: assets.from_asset(test_policy, token_name, 1_000_000)
        |> assets.add(test_policy, "tUSDrf2", 1_000_000),
    }
  !tusdrf_faucet.mint(Void, test_policy, tx)
}
