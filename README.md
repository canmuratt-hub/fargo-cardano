# FARGO Cardano — Private Commerce & Delivery-Confirmed Stablecoin Escrow

> **Pay with Cardano · Govern with ContractsLibrary · Privacy with Midnight · Verifiable Commerce with FARGO.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-9e2323.svg)](./LICENSE)
[![Scaffold: cardano-init](https://img.shields.io/badge/Scaffold-cardano--init_0.6.1-0033ad.svg)](https://github.com/input-output-hk/cardano-init)
[![Library: ContractsLibrary](https://img.shields.io/badge/ContractsLibrary-Aiken_%2B_MeshJS-1f5138.svg)](https://github.com/input-output-hk/contracts-library)
[![On-Chain: Aiken Plutus V3](https://img.shields.io/badge/Aiken-v1.1.24_Plutus_V3-191615.svg)](./on-chain)
[![Tests: 82 Passing](https://img.shields.io/badge/Tests-82_Passing-1f5138.svg)](#4-quick-start--one-command-preprod-frontend--test-suites)

Built for the **Cardano DevX Hackathon 2026** (`alwaystrue` × Input Output). Scaffolded from commit #1 (`c830537`) with [`cardano-init --contracts-library`](https://github.com/input-output-hk/cardano-init) and powered on-chain and off-chain by [`ContractsLibrary`](https://github.com/input-output-hk/contracts-library).

📄 **Business & Profitability Pitch Deck (PDF):** [`docs/FARGO_Cardano_Pitch_Deck.pdf`](./docs/FARGO_Cardano_Pitch_Deck.pdf) · **Protocol Spec:** [`spec/escrow.md`](./spec/escrow.md)

---

<div align="center">
  <a href="https://canmuratt-hub.github.io/fargo-cardano/trailer.html" title="Watch the Full 1080p60 FARGO Launch Film with Stereo Audio">
    <img src="./docs/media/fargo-promo-preview.gif" alt="FARGO — Delivery-Confirmed Stablecoin Escrow & Midnight ZK Launch Film" width="100%" />
  </a>
  <br />
  <p>
    <a href="https://canmuratt-hub.github.io/fargo-cardano/trailer.html"><img src="https://img.shields.io/badge/%E2%96%B6_Watch_1080p60_Film_(With_Sound)-Screening_Room-2537ff?style=for-the-badge" alt="Watch 1080p60 Film With Sound" /></a>
    <a href="./docs/media/fargo-promo.mp4"><img src="https://img.shields.io/badge/%E2%AC%87_Download_MP4-1080p_60fps-121211?style=for-the-badge" alt="Download 1080p60 MP4" /></a>
    <a href="https://canmuratt-hub.github.io/fargo-cardano/"><img src="https://img.shields.io/badge/%E2%9A%A1_Interactive_Storefront-Live_Demo-0b8550?style=for-the-badge" alt="Interactive Storefront Demo" /></a>
  </p>
  <sub><b>Official 30s Launch Film (“Bill of Lading” Edition)</b> · Auto-playing preview above — click the film or badge to open the <b>1080p 60fps Screening Room with original stereo score & chapter controls</b>.</sub>
</div>

---

## 1. Project Overview

Online commerce and cross-border B2B trade face two simultaneous trust failures:
1. **Counterparty & Chargeback Risk:** Card rails charge 2.9%–4.5% and expose merchants to $40B+/yr in chargeback fraud, while raw irreversible stablecoin transfers leave buyers with zero protection if an order never ships.
2. **Data Over-Disclosure:** Proving age, KYC/KYB compliance, or B2B trade-credit solvency forces buyers to expose raw identity documents and bank balances to merchant databases.

**FARGO Cardano** is a modular e-commerce escrow and privacy infrastructure:
- **Delivery-Confirmed Stablecoin Escrow (`on-chain/` + `off-chain/`):** Buyers shop in a live storefront, connect **Lace Wallet (CIP-30)**, and lock RealFi **USDrf** (represented on Preprod by the `tUSDrf` testnet demo token) inside an **Aiken Plutus V3** escrow contract. Funds release to the seller upon buyer delivery confirmation (`ReleaseByBuyer`) or refund automatically to the buyer once `deadline_posix` expires (`RefundAfterDeadline`), protected against double-satisfaction attacks.
- **`ContractsLibrary` Settings Circuit Breaker:** `managed_escrow` reads a **`contracts-library` Settings UTxO** (`input-output-hk/contracts-library-aiken` + `@contracts-library/meshjs`) as a reference input. Protocol administrators can pause seller settlements (`pause_protocol = True`) during an incident without trapping expired buyer refunds.
- **Optional Midnight ZK Privacy Shield (`packages/contract/`):** Buyers can optionally attach a 32-byte zero-knowledge compliance & solvency `zk_commitment` into `EscrowDatum` without leaking PII—and without ever blocking the base Cardano payment flow.

---

## 2. Cardano Preprod Script Addresses & Policy IDs

All validators in [`on-chain/validators/`](./on-chain/validators) are compiled with **Aiken `v1.1.24+bacbeb3` (Plutus V3)** against `aiken-lang/stdlib v4.0.0` and `input-output-hk/contracts-library-aiken v0.1.0`.

| Validator / Asset | Role | Preprod Address / Policy ID / Script Hash |
| :--- | :--- | :--- |
| **`escrow.escrow.spend`** | Standalone Preprod Escrow Validator | **Preprod Address:** `addr_test1wq6ljnt73rl5smnm9rjmtq4napf6ydz2566atueluyp26uqz3n6ah`<br>**Script Hash:** `35f94d7e88ff486e7b28e5b582b3e853a2344aa6b5d5f33fe102ad70` |
| **`escrow.managed_escrow.spend`** | `ContractsLibrary` Settings-Gated Escrow Validator *(bound to [`off-chain/settings.json`](./off-chain/settings.json))* | **Deployed Preprod Address:** `addr_test1wpys37gx3y0kzzlc0mjh6hwkgxseal7sq6evx39pye4uppcwlj63w`<br>**Unapplied Blueprint Hash:** `dffc0e94bf347f0116dcbd6517ba14a9de398a9dafbbec80da0da2e1` |
| **`tusdrf.tusdrf_faucet.mint`** | `tUSDrf` Testnet Demo Token Minting Policy (`<= 10,000 tUSDrf/tx`) | **Policy ID:** `0b7b24474e1166bc52dd6ed4b267cbfb53d84216ad5f94010a8091a6`<br>**Asset Name Hex:** `745553447266` (`"tUSDrf"`)<br>**Full Asset Unit:** `0b7b24474e1166bc52dd6ed4b267cbfb53d84216ad5f94010a8091a6745553447266` |
| **`ContractsLibrary` Settings** | Deployed `settingsTypedScript` (`@contracts-library/meshjs@0.2.0`) | **Preprod Script Address:** `addr_test1wzuzuk7wslejwkr3wyr7qvg3zze8pav35q2fa45w4l8a5cgwyt5k0`<br>**Settings NFT Policy ID:** `b82e5bce87f32758717107e0311110b270f591a0149ed68eafcfda61`<br>**Token Name Hex:** `73657474696e6773` (`"settings"`) |

### Live Cardano Preprod Deployment & On-Chain Transaction Proofs

All 10 end-to-end flows below were executed and confirmed on **Cardano Preprod** (blocks `5516290` – `5516408`):

| Flow | Verified Cardanoscan Preprod Transactions |
| :--- | :--- |
| **Lace Storefront (`tUSDrf` Mint → Lock → Release)** | [Mint 500 tUSDrf](https://preprod.cardanoscan.io/transaction/5d76d7db34500fcadad71bdb87ba6c6c7f210eca1d65d1b34860aac09145f50a) · [Lock in Escrow](https://preprod.cardanoscan.io/transaction/d8b3edc18a835f27b35abce1bc98213670a77c53e4e11d2536e0c1d655b34f34) · [Release to Seller](https://preprod.cardanoscan.io/transaction/711f2be00043c0c6acd481f7b1f778effa71bde6cd14e75151ed5d895533130f) |
| **Lace Timeout Refund (`Lock → Deadline Expiry → Refund`)** | [Lock in Escrow](https://preprod.cardanoscan.io/transaction/6fa6acc2234e3968a8553b4e86bacd694d395b27ec3ad08389be015b0749a093) · [Refund After Deadline](https://preprod.cardanoscan.io/transaction/61480922ff753d93c060c290fff4ecf373c1c3f59584f989704b21086f1e024b) |
| **`ContractsLibrary` Settings Deployment** | [Settings NFT Mint & Init](https://preprod.cardanoscan.io/transaction/e60da2ac06d9501238d04a7cba41cded8e7ccff9a222138022df9330a2a1077b) · [Deployment Config (`off-chain/settings.json`)](./off-chain/settings.json) |
| **`ContractsLibrary` Managed Escrow (`Lock → Pause → Unpause → Release`)** | [Lock 2.5 tADA](https://preprod.cardanoscan.io/transaction/a8f81908bda8953d447cb8e36f86613cd7cb3a78d61e9e7dc6aea38cbd662d82) · [Apply Pause (`pause_protocol = true`)](https://preprod.cardanoscan.io/transaction/76139e1290118c466799831a08340d43bf014bd791e3cfcd83f330e2c236a6e4) · [Apply Unpause (`pause_protocol = false`)](https://preprod.cardanoscan.io/transaction/c0bb4ede49535b87a527789366676f76e92ccd70fed31e10e9985cc83f958da7) · [Release After Unpause](https://preprod.cardanoscan.io/transaction/5c6559e1d3f9fd6fe5fe26eac0d873ddd1087505ee20f2937aed0557fe413b80) |

> *Note:* While `pause_protocol = true` was active on Preprod, attempting `ReleaseByBuyer` on `managed_escrow` was deterministically rejected by Plutus V3 evaluation before submission, keeping the escrow UTxO locked until unpaused.

---

## 3. Team Members (`FARGO Team`)

| Name | GitHub | Role |
| :--- | :--- | :--- |
| **Murat Can Küçükkılıç** | [@canmuratt-hub](https://github.com/canmuratt-hub) | Protocol Architecture, Aiken Smart Contracts, Backend & ZK Integration |
| **Yunus Ayyıldız** | [@yunusayyldz](https://github.com/yunusayyldz) | Cardano Off-Chain SDK, Interactive Storefront UI & Escrow Webhook Gateway |
| **Altarifi Ahmed Abdalgadir Yousif** | [@aaltryfy852-gif](https://github.com/aaltryfy852-gif) | Business Strategy, Profitability Pitch & Live Presentation |

---

## 4. Quick Start — One-Command Preprod Frontend & Test Suites

### A. Run the Frontend Against Cardano Preprod in One Command

1. Copy [`.env.example`](./.env.example) to `.env.local` and supply **either** a **Blockfrost** Preprod key (`VITE_BLOCKFROST_PREPROD_KEY`) **or** a **Koios** Preprod token (`VITE_KOIOS_PREPROD_TOKEN`):

```bash
cp .env.example .env.local
# Set VITE_BLOCKFROST_PREPROD_KEY=preprod... (or VITE_KOIOS_PREPROD_TOKEN=...)
npm install
npm run dev
```

*(Or inline in a single command without editing a file:)*

```bash
VITE_BLOCKFROST_PREPROD_KEY=preprod_YOUR_KEY npm run dev
```

Open **http://localhost:5173** with **Lace Wallet** switched to **Preprod**. *(If no provider key is supplied, the UI gracefully degrades to a clearly-labelled **Local Testnet Emulator / Dry-Run** mode so judges can also inspect the full flow offline.)*

Optional terminal for persistent REST order & HMAC-SHA256 webhook gateway (`http://localhost:8787`):

```bash
npm run start:gateway
```

### B. Build & Run All 82 Automated Tests

```bash
# 1. Cardano DevX `just` pipeline (on-chain Aiken + off-chain MeshJS/ContractsLibrary + Yaci devnet)
just build
just test

# 2. Full monorepo TypeScript & Plutus V3 UPLC test suites (61 Vitest + 21 Aiken = 82 tests)
npm run build
npm run typecheck
npm test
```

---

## 5. Business Model & How FARGO Makes Money

Full unit economics and 3-year projections are detailed in [`docs/FARGO_Cardano_Pitch_Deck.pdf`](./docs/FARGO_Cardano_Pitch_Deck.pdf):
1. **0.35% Escrow Settlement Fee:** Collected automatically in `USDrf` upon `ReleaseByBuyer` (85%+ cheaper than 2.9% card rails, 0% fee on buyer refunds).
2. **RealFi `sUSDrf` Float Yield Share:** Opt-in B2B Net-30 escrows earn RealFi treasury yield, split 70% merchant/buyer and 30% FARGO protocol.
3. **Merchant SaaS & Plugin Tier ($99–$499/mo):** Turnkey WooCommerce/Shopify plugins, signed ERP webhooks, and Midnight ZK compliance verification seats.

---

## 6. Prior Work & Hackathon Scope Disclosure

In accordance with the Cardano DevX Hackathon originality rules:
- **Pre-existing open-source work by our team:** The optional Midnight Compact zero-knowledge circuit module (`packages/contract/src/fargo.compact` and the standalone `MidnightLab.tsx` inspector tab) originates from our team's open-source [`fargo-midnight`](https://github.com/canmuratt-hub/fargo-midnight) prototype.
- **Brand-new work built during the Cardano DevX Hackathon:**
  - `on-chain/` Aiken Plutus V3 validators (`managed_escrow` with `contracts-library-aiken` Settings circuit breaker, `escrow`, `tusdrf_faucet`, and all 21 Aiken tests) + `spec/escrow.md`.
  - `off-chain/` `@contracts-library/meshjs` + MeshJS v2 transaction builders (`FargoEscrowContract`, `ProtocolSettings`, CLI, real Plutus V3 UPLC evaluation tests, and Yaci DevKit integration suite).
  - `packages/cardano/` Lace Wallet (CIP-30), Blockfrost & Koios Preprod backend, ledger emulator, and 20 tests.
  - `packages/sdk/` Cardano escrow order state machine (`/v1/store/orders/*`), on-chain lock verification, and signed `fargo.escrow.*` webhooks.
  - `apps/web/src/commerce/` Complete interactive e-commerce storefront, cart, 90s/24h escrow checkout, `+500 Test USDrf` faucet, and Buyer/Seller tracking panel.

## License

Apache-2.0 — see [LICENSE](./LICENSE).
