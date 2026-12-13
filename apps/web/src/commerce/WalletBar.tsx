// SPDX-License-Identifier: Apache-2.0

import { cardanoscanAddressUrl, formatUnits, shortAddress, toBaseUnits } from "@fargo/cardano";
import { AnimatePresence, motion } from "framer-motion";
import { Coins, ExternalLink, LoaderCircle, Wallet } from "lucide-react";
import { Skeleton } from "../ui/primitives";
import type { CommerceCopy } from "./copy";
import type { CardanoActions, CardanoState } from "./useCardano";

function Ticker({
  value,
  unit,
  strong,
  className = "",
}: {
  readonly value: string;
  readonly unit: string;
  readonly strong?: boolean;
  readonly className?: string;
}) {
  return (
    <span className={`wallet-bal mono ${strong ? "strong" : ""} ${className}`}>
      <span className="ticker">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={value}
            initial={{ y: "-70%", opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "70%", opacity: 0 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
          >
            {value}
          </motion.span>
        </AnimatePresence>
      </span>
      <span className="wallet-unit">{unit}</span>
    </span>
  );
}

export function WalletBar({ c, cardano }: { c: CommerceCopy; cardano: CardanoState & CardanoActions }) {
  const { backend, wallet, balances, busy } = cardano;
  const live = backend?.mode === "preprod";

  if (!backend) {
    return (
      <div className="wallet-bar is-loading" aria-busy="true">
        <Skeleton width={150} height={30} />
      </div>
    );
  }

  if (!wallet) {
    const full = busy === "connect" ? c.connecting : live ? c.connectLace : c.connectDemo;
    return (
      <button
        type="button"
        className="btn-primary wallet-connect"
        disabled={busy !== null}
        title={live && !cardano.laceDetected ? c.laceMissing : undefined}
        aria-label={full}
        onClick={() => void cardano.connect()}
      >
        {busy === "connect" ? <LoaderCircle size={15} className="spin" /> : <Wallet size={15} />}
        <span className="wallet-connect-label">{full}</span>
        <span className="wallet-connect-short" aria-hidden="true">
          {busy === "connect" ? c.connecting : c.connectShort}
        </span>
      </button>
    );
  }

  return (
    <div className="wallet-bar">
      <span className={`net-pill ${live ? "live" : "dry"}`}>
        <span className="net-dot" />
        <span className="net-pill-label">{live ? "Preprod" : "Dry-Run"}</span>
      </span>
      {live ? (
        <a className="wallet-addr mono" href={cardanoscanAddressUrl(wallet.address)} target="_blank" rel="noreferrer noopener">
          {shortAddress(wallet.address, 10, 6)}
          <ExternalLink size={11} />
        </a>
      ) : (
        <span className="wallet-addr mono" title={wallet.address}>
          {shortAddress(wallet.address, 10, 6)}
        </span>
      )}
      <span className="wallet-sep" aria-hidden="true" />
      <Ticker value={formatUnits(balances.lovelace)} unit="tADA" className="is-ada" />
      <Ticker value={formatUnits(balances.tusdrf)} unit="tUSDrf" strong />
      <button
        type="button"
        className="btn-faucet"
        disabled={busy !== null || !backend?.canMint}
        aria-label={busy === "mint" ? c.minting : c.faucet}
        title={c.faucet}
        onClick={() => void cardano.run("mint", (b) => b.mintTestUsdrf(toBaseUnits(500))).catch(() => undefined)}
      >
        {busy === "mint" ? <LoaderCircle size={13} className="spin" /> : <Coins size={13} />}
        <span className="btn-faucet-label">{busy === "mint" ? c.minting : c.faucet}</span>
      </button>
    </div>
  );
}
