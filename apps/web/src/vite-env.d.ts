/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Blockfrost Preprod project id — enables real Cardano Preprod mode */
  readonly VITE_BLOCKFROST_PREPROD_KEY?: string;
  /** Optional custom Blockfrost-compatible URL (e.g. Demeter Preprod endpoint) */
  readonly VITE_BLOCKFROST_PREPROD_URL?: string;
  /** Alternative Preprod provider: Koios API token (or "public") */
  readonly VITE_KOIOS_PREPROD_TOKEN?: string;
  readonly VITE_KOIOS_PREPROD_URL?: string;
  /** Seller payout address (Preprod, addr_test1…) */
  readonly VITE_SELLER_ADDRESS?: string;
  /** FARGO gateway base URL (default http://localhost:8787) */
  readonly VITE_FARGO_GATEWAY_URL?: string;
  /** Optional tUSDrf asset override */
  readonly VITE_TUSDRF_POLICY_ID?: string;
  readonly VITE_TUSDRF_ASSET_NAME?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
