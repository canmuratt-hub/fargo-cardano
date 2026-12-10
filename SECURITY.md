# Security & Privacy Architecture (`SECURITY.md`)

FARGO is engineered from the ground up as a **Zero-Trace, Privacy-First** application on the **Midnight Network**. Every layer — from the Compact smart contract down to the browser DOM and HTTP headers — enforces strict data minimization.

---

## 1. On-Chain Cryptographic Guarantees (`fargo.compact`)

1. **Strict Witness Isolation:**
   - Exact buyer age (`Uint<16>`), KYC/KYB tier (`Uint<8>`), corporate credit facility (`Uint<64>`), confidential invoice total (`Uint<64>`), root signing keys (`Bytes<32>`), and salts (`Bytes<32>`) are loaded exclusively via local Compact `witness` functions and are **never passed to `disclose()`**.
2. **Trusted Bank & KYC Seal Verification:**
   - `verify_commerce_order` recomputes `compute_credential_seal(...)` inside the zero-knowledge circuit and asserts membership in `ledger.issued_credential_seals`, preventing client-side witness tampering without revealing raw attributes on-chain.
3. **Unlinkable Per-Merchant Pseudonyms:**
   - Buyer pseudonyms are derived via `persistentHash(["fargo:buyer:v1", buyer_sk, merchant_id])`, preventing cross-merchant tracking or profiling.
4. **Deterministic Anti-Replay Nullifiers:**
   - Each order attestation consumes a unique cryptographic nullifier in `ledger.used_nullifiers`, blocking replay or double-attestation attacks.

---

## 2. Browser & Frontend Privacy Hardening (`@fargo/web`)

| Control | Implementation | Verification |
| :--- | :--- | :--- |
| **Zero Cookies** | No session, tracking, or analytics cookies are ever created (`document.cookie === ""`). | Inspect DevTools → Application → Cookies |
| **Zero Persistent Storage** | No witness inputs, seeds, or financial figures are written to `localStorage`, `sessionStorage`, or `IndexedDB`. All private states reside strictly in ephemeral RAM and vanish on tab close or manual session wipe. | Inspect DevTools → Application → Storage |
| **Strict Content-Security-Policy (CSP)** | Enforces `connect-src 'self'` and `default-src 'self'`, browser-blocking any unauthorized third-party network exfiltration of private witness inputs. | Inspect `apps/web/index.html` `<meta http-equiv="Content-Security-Policy">` |
| **Zero Third-Party CDN Leaks** | All fonts (`Plus Jakarta Sans`, `Instrument Serif`, `IBM Plex Mono`) and WASM binaries are 100% self-hosted inside the application bundle — zero IP or `Referer` leaks to external font/analytics CDNs. | Inspect DevTools → Network |
| **Referrer Suppression** | `<meta name="referrer" content="no-referrer" />` prevents URL leakage across navigation boundaries. | Inspect Document Head |
| **Constant-Time Webhook Verification** | `@fargo/sdk` verifies `X-Fargo-Signature` (`HMAC-SHA256`) using constant-time bitwise comparison to prevent timing side-channels. | See `packages/sdk/src/webhooks.ts` |
