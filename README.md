# FARGO Cardano — Private Commerce & Delivery-Confirmed Stablecoin Escrow

> **Pay with Cardano · Govern with ContractsLibrary · Privacy with Midnight · Verifiable Commerce with FARGO.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-9e2323.svg)](./LICENSE)
[![Scaffold: cardano-init](https://img.shields.io/badge/Scaffold-cardano--init_0.6.1-0033ad.svg)](https://github.com/input-output-hk/cardano-init)
[![Library: ContractsLibrary](https://img.shields.io/badge/ContractsLibrary-Aiken_%2B_MeshJS-1f5138.svg)](https://github.com/input-output-hk/contracts-library)
[![On-Chain: Aiken Plutus V3](https://img.shields.io/badge/Aiken-v1.1.24_Plutus_V3-191615.svg)](./on-chain)

Built for the **Cardano DevX Hackathon** (`alwaystrue` × Input Output). Scaffolded from commit #1 with [`cardano-init --contracts-library`](https://github.com/input-output-hk/cardano-init) and powered on-chain and off-chain by [`ContractsLibrary`](https://github.com/input-output-hk/contracts-library).

---

## 1. What Problem Does FARGO Solve?

Online commerce and B2B supply-chain purchases suffer from two simultaneous trust failures:
1. **Counterparty & Delivery Risk:** Buyers hesitate to send irreversible crypto/stablecoin payments upfront, while merchants refuse to ship high-value goods without guaranteed funds.
2. **Data Over-Disclosure:** Proving age, KYC/KYB compliance, or B2B credit solvency forces buyers to hand over raw identity documents and financial balances to merchant databases.

**FARGO Cardano** solves both in a modular commerce layer:
- **Delivery-Confirmed Stablecoin Escrow (`on-chain/` + `off-chain/`):** Buyers lock RealFi **USDrf** (represented on Preprod/Preview by the `tUSDrf` testnet demo token) inside an **Aiken Plutus V3** escrow validator via **Lace Wallet (CIP-30)**. Funds release to the seller upon buyer delivery confirmation (`ReleaseByBuyer`), or refund to the buyer if the delivery deadline expires (`RefundAfterDeadline`), with strict anti-double-satisfaction enforcement.
- **`ContractsLibrary` Settings Circuit Breaker:** The `managed_escrow` validator reads a **`contracts-library` Settings UTxO** (`input-output-hk/contracts-library-aiken` + `@contracts-library/meshjs`) as a reference input. Protocol admins can pause settlements (`pause_protocol = True`) during an incident while still allowing buyers to reclaim expired refunds after `deadline_posix`.
- **Optional Midnight ZK Privacy Shield (`packages/contract/`):** Integrates Midnight **Compact** zero-knowledge circuits (`fargo.compact`) so buyers can seal a 32-byte compliance & solvency `zk_commitment` directly into the Cardano `EscrowDatum` without revealing PII or bank balances—and without ever blocking the base Cardano escrow flow.
- **Interactive Storefront & Order Lifecycle (`apps/web/` + `packages/sdk/`):** A full boutique hardware store with a featured **100 USDrf** item, `+500 Test USDrf` one-click faucet, 90-second jury quick-refund mode, Buyer/Seller switcher, HMAC-SHA256 signed `fargo.escrow.*` webhooks, and live **Cardanoscan** links.

---

## 2. Repository Architecture (`cardano-init` Interface Contract + Commerce Apps)

```text
fargo-cardano/
├── on-chain/                    # Aiken v1.1.24 (Plutus V3) + contracts-library-aiken (21 unit tests)
│   ├── validators/escrow.ak     # managed_escrow (ContractsLibrary Settings-gated) + standalone escrow
│   ├── validators/tusdrf.ak     # tUSDrf Testnet Demo Token faucet policy (<= 10,000 tUSDrf/tx)
│   └── lib/protocol_settings.ak # Reads ContractsLibrary Settings reference input
├── off-chain/                   # MeshJS + @contracts-library/meshjs transaction builders & CLI
│   └── src/
│       ├── contract.ts          # FargoEscrowContract (lock, release w/ Settings ref, refund, mint)
│       ├── settings.ts          # Launch / propose / apply ContractsLibrary Settings UTxO
│       └── cli.ts               # CLI for settings-init, pause, unpause, mint-tusdrf, lock, release
├── devnet/                      # Yaci DevKit local chain integration smoke test
├── blueprint/                   # Shared CIP-57 blueprint seam (populated by `just build`)
├── spec/                        # Human-readable protocol specification (`spec/escrow.md`)
├── packages/
│   ├── cardano/                 # @fargo/cardano — Lace CIP-30 wallet, Preprod backend & ledger emulator
│   ├── contract/                # @fargo/contract — Midnight Compact ZK circuits (fargo.compact)
│   └── sdk/                     # @fargo/sdk — FARGO REST Gateway (:8787) & signed escrow webhooks
└── apps/
    └── web/                     # @fargo/web — Live Demo Store, Buyer/Seller Escrow Panel & ZK Lab (:5173)
```

---

## 3. Quick Start — Build, Test & Run Live Storefront

### A. Run All Automated Tests (Off-Chain MeshJS + Cardano Ledger Emulator + Compact ZK + SDK)

```bash
npm install
npm run build
npm test
```

### B. Compile & Test On-Chain Aiken Validators (`ContractsLibrary` + Plutus V3)

With [Aiken v1.1.24](https://aiken-lang.org) (and optionally [`just`](https://just.systems)):

```bash
cd on-chain && aiken check && aiken build
# or from root with just:
just build
just test
```

### C. Launch the Interactive Storefront & FARGO Gateway

```bash
# Optional: copy .env.example -> .env.local (or set VITE_BLOCKFROST_PREPROD_KEY) for live Cardano Preprod + Lace Wallet.
# Without a Blockfrost key, the UI runs seamlessly in clearly-labelled Local Testnet Emulator / Dry-Run mode.

npm run start:gateway   # Terminal 1 — FARGO REST & Webhook Gateway on http://localhost:8787
npm run dev             # Terminal 2 — Storefront & Escrow UI on http://localhost:5173
```

---

## 4. `ContractsLibrary` Settings CLI Usage (`off-chain/`)

```bash
cd off-chain
npx tsx src/cli.ts status          # Inspect bundled Plutus V3 validators & Settings state
npx tsx src/cli.ts settings-init   # Deploy ContractsLibrary Settings NFT (pause_protocol = false)
npx tsx src/cli.ts pause           # Propose & apply emergency protocol pause
npx tsx src/cli.ts unpause         # Resume escrow releases
```

## License

Apache-2.0 — see [LICENSE](./LICENSE).
