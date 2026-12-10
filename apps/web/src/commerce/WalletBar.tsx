// SPDX-License-Identifier: Apache-2.0

import { cardanoscanAddressUrl, formatUnits, shortAddress, toBaseUnits } from "@fargo/cardano";
import { Coins, LoaderCircle, Wallet } from "lucide-react";
import type { CommerceCopy } from "./copy";
import type { CardanoActions, CardanoState } from "./useCardano";

export function WalletBar({ c, cardano }: { c: CommerceCopy; cardano: CardanoState & CardanoActions }) {
  const { backend, wallet, balances, busy } = cardano;
  const live = backend?.mode === "preprod";

  if (!wallet) {
    return (
      <button
        type="button"
        className="runtime-btn wallet-connect"
        disabled={!backend || busy !== null}
        title={live && !cardano.laceDetected ? c.laceMissing : undefined}
        onClick={() => void cardano.connect()}
      >
        {busy === "connect" ? <LoaderCircle size={14} className="spin" /> : <Wallet size={14} />}
        {busy === "connect" ? c.connecting : live ? c.connectLace : c.connectDemo}
      </button>
    );
  }

  return (
    <div className="wallet-bar">
      <span className={`net-pill ${live ? "live" : "dry"}`}>{live ? "Preprod" : "Dry-Run"}</span>
      {live ? (
        <a className="wallet-addr mono" href={cardanoscanAddressUrl(wallet.address)} target="_blank" rel="noreferrer noopener">
          {shortAddress(wallet.address, 10, 6)}
        </a>
      ) : (
        <span className="wallet-addr mono" title={wallet.address}>
          {shortAddress(wallet.address, 10, 6)}
        </span>
      )}
      <span className="wallet-bal mono">{formatUnits(balances.lovelace)} tADA</span>
      <span className="wallet-bal mono strong">{formatUnits(balances.tusdrf)} tUSDrf</span>
      <button
        type="button"
        className="btn-outline faucet-btn"
        disabled={busy !== null || !backend?.canMint}
        onClick={() => void cardano.run("mint", (b) => b.mintTestUsdrf(toBaseUnits(500))).catch(() => undefined)}
      >
        {busy === "mint" ? <LoaderCircle size={13} className="spin" /> : <Coins size={13} />}
        {busy === "mint" ? c.minting : c.faucet}
      </button>
    </div>
  );
}
