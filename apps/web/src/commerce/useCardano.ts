// SPDX-License-Identifier: Apache-2.0

import {
  type CardanoEscrowBackend,
  DRY_RUN_SELLER_ADDRESS,
  type WalletBalances,
  type WalletSession,
  createCardanoEscrowClient,
  detectCip30Wallets,
} from "@fargo/cardano";
import { useCallback, useEffect, useRef, useState } from "react";

const DRY_RUN_STATE_KEY = "fargo.dryrun.ledger.v1";
const MODE_KEY = "fargo.cardano.mode";

export interface CardanoState {
  readonly ready: boolean;
  readonly backend: CardanoEscrowBackend | null;
  readonly fallbackReason?: string;
  /** A Blockfrost key is configured, so Preprod mode can be chosen */
  readonly liveAvailable: boolean;
  readonly wallet: WalletSession | null;
  readonly balances: WalletBalances;
  readonly laceDetected: boolean;
  /** Payee for releases */
  readonly sellerAddress: string | null;
  /** true when no VITE_SELLER_ADDRESS is set in Preprod and the buyer pays itself */
  readonly selfSeller: boolean;
  readonly busy: string | null;
  readonly error: string | null;
}

export interface CardanoActions {
  connect(): Promise<void>;
  refreshBalances(): Promise<void>;
  setPreferDryRun(dry: boolean): void;
  /** Runs an async wallet action with busy/error bookkeeping */
  run<T>(label: string, fn: (backend: CardanoEscrowBackend) => Promise<T>): Promise<T | undefined>;
  clearError(): void;
}

const EMPTY: WalletBalances = { lovelace: 0n, tusdrf: 0n };

export function useCardano(): CardanoState & CardanoActions {
  const env = import.meta.env;
  const blockfrostKey = env.VITE_BLOCKFROST_PREPROD_KEY?.trim() || undefined;
  const blockfrostUrl = env.VITE_BLOCKFROST_PREPROD_URL?.trim() || undefined;
  const koiosToken = env.VITE_KOIOS_PREPROD_TOKEN?.trim() || undefined;
  const koiosUrl = env.VITE_KOIOS_PREPROD_URL?.trim() || undefined;
  const [preferDryRun, setPreferDryRunState] = useState<boolean>(
    () => window.localStorage.getItem(MODE_KEY) === "dry-run",
  );
  const [backend, setBackend] = useState<CardanoEscrowBackend | null>(null);
  const [fallbackReason, setFallbackReason] = useState<string | undefined>();
  const [wallet, setWallet] = useState<WalletSession | null>(null);
  const [balances, setBalances] = useState<WalletBalances>(EMPTY);
  const [laceDetected, setLaceDetected] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const backendRef = useRef<CardanoEscrowBackend | null>(null);

  useEffect(() => {
    let cancelled = false;
    setBackend(null);
    setWallet(null);
    setBalances(EMPTY);
    void createCardanoEscrowClient({
      blockfrostProjectId: blockfrostKey,
      blockfrostUrl,
      koiosApiToken: koiosToken,
      koiosUrl,
      forceDryRun: preferDryRun,
      tusdrfPolicyId: env.VITE_TUSDRF_POLICY_ID || undefined,
      tusdrfAssetNameHex: env.VITE_TUSDRF_ASSET_NAME || undefined,
      dryRunState: window.localStorage.getItem(DRY_RUN_STATE_KEY) ?? undefined,
      onDryRunStateChange: (s) => {
        try {
          window.localStorage.setItem(DRY_RUN_STATE_KEY, s);
        } catch {
          // ignore quota errors
        }
      },
    }).then(async (client) => {
      if (cancelled) return;
      backendRef.current = client.backend;
      setBackend(client.backend);
      setFallbackReason(client.fallbackReason);
      // Dry-run keeps its emulated wallet across reloads
      const restored = client.backend.getWallet();
      if (restored) {
        setWallet(restored);
        setBalances(await client.backend.getBalances());
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    blockfrostKey,
    blockfrostUrl,
    koiosToken,
    koiosUrl,
    preferDryRun,
    env.VITE_TUSDRF_POLICY_ID,
    env.VITE_TUSDRF_ASSET_NAME,
  ]);

  useEffect(() => {
    // CIP-30 wallets inject window.cardano asynchronously
    const check = () => setLaceDetected(detectCip30Wallets().some((w) => w.key === "lace"));
    check();
    const t = window.setTimeout(check, 800);
    return () => window.clearTimeout(t);
  }, []);

  const refreshBalances = useCallback(async () => {
    const b = backendRef.current;
    if (!b || !b.getWallet()) return;
    try {
      setBalances(await b.getBalances());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const run = useCallback(
    async <T,>(label: string, fn: (b: CardanoEscrowBackend) => Promise<T>): Promise<T | undefined> => {
      const b = backendRef.current;
      if (!b) return undefined;
      setBusy(label);
      setError(null);
      try {
        const result = await fn(b);
        setWallet(b.getWallet());
        setBalances(await b.getBalances());
        return result;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        throw err;
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  const connect = useCallback(async () => {
    await run("connect", (b) => b.connectWallet("lace")).catch(() => undefined);
  }, [run]);

  const setPreferDryRun = useCallback((dry: boolean) => {
    window.localStorage.setItem(MODE_KEY, dry ? "dry-run" : "preprod");
    setPreferDryRunState(dry);
  }, []);

  const configuredSeller = env.VITE_SELLER_ADDRESS?.trim() || null;
  let sellerAddress: string | null = null;
  let selfSeller = false;
  if (backend?.mode === "dry-run") {
    sellerAddress = DRY_RUN_SELLER_ADDRESS;
  } else if (configuredSeller) {
    sellerAddress = configuredSeller;
  } else if (wallet) {
    sellerAddress = wallet.address;
    selfSeller = true;
  }

  return {
    ready: backend !== null,
    backend,
    fallbackReason,
    liveAvailable: Boolean(blockfrostKey || koiosToken),
    wallet,
    balances,
    laceDetected,
    sellerAddress,
    selfSeller,
    busy,
    error,
    connect,
    refreshBalances,
    setPreferDryRun,
    run,
    clearError: () => setError(null),
  };
}
