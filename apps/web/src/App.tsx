// SPDX-License-Identifier: Apache-2.0
//
// FARGO — Cardano Private Commerce shell:
//   [1] Demo Store  ·  [2] Orders & Escrow  ·  [3] Midnight ZK Privacy Lab (original FARGO screen)

import { cardanoscanAddressUrl, shortAddress } from "@fargo/cardano";
import type { FargoCommerceClient, StoreOrder } from "@fargo/sdk";
import { EyeOff, Lock, ShoppingBag, TriangleAlert } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { EscrowPanel } from "./commerce/EscrowPanel";
import { Storefront } from "./commerce/Storefront";
import { WalletBar } from "./commerce/WalletBar";
import { COMMERCE_COPY, type CommerceCopy } from "./commerce/copy";
import { type OrderApi, type SignedEvent, detectOrderApi } from "./commerce/orderApi";
import { useCardano } from "./commerce/useCardano";
import "./commerce/commerce.css";
import type { Locale } from "./i18n";
import { MidnightLab, createSeededClient } from "./MidnightLab";

type Section = "shop" | "escrow" | "lab";

export function App() {
  const [locale, setLocale] = useState<Locale>("en");
  const c = COMMERCE_COPY[locale];
  const [section, setSection] = useState<Section>("shop");
  const [zkClient, setZkClient] = useState<FargoCommerceClient>(() => createSeededClient());
  const cardano = useCardano();
  const [api, setApi] = useState<OrderApi | null>(null);
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [webhooks, setWebhooks] = useState<Record<string, SignedEvent>>({});

  useEffect(() => {
    void detectOrderApi().then(setApi);
  }, []);

  const refreshOrders = useCallback(async () => {
    if (!api) return;
    try {
      setOrders(await api.list());
    } catch {
      // gateway went away: keep the last list
    }
  }, [api]);

  useEffect(() => {
    void refreshOrders();
  }, [refreshOrders, section]);

  function recordMutation(order: StoreOrder, webhook?: SignedEvent) {
    setOrders((prev) => {
      const rest = prev.filter((o) => o.id !== order.id);
      return [order, ...rest].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    });
    if (webhook) setWebhooks((prev) => ({ ...prev, [order.id]: webhook }));
  }

  const backend = cardano.backend;
  const navItems: { key: Section; n: number; label: string; icon: ReactNode }[] = [
    { key: "shop", n: 1, label: c.navShop, icon: <ShoppingBag size={15} /> },
    { key: "escrow", n: 2, label: c.navEscrow, icon: <Lock size={15} /> },
    { key: "lab", n: 3, label: c.navLab, icon: <EyeOff size={15} /> },
  ];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-mark">F</div>
          <div>
            <div className="brand-title-row">
              <span className="brand-wordmark">FARGO</span>
              <span className="brand-edition">{c.edition}</span>
            </div>
            <p className="brand-tagline">{c.slogan}</p>
          </div>
        </div>
        <div className="topbar-right">
          <div className="lang-switch" role="group" aria-label="Language Switch">
            {(["en", "tr"] as const).map((l) => (
              <button key={l} type="button" className={`lang-btn ${locale === l ? "active" : ""}`} onClick={() => setLocale(l)}>
                {l.toUpperCase()}
              </button>
            ))}
          </div>
          <WalletBar c={c} cardano={cardano} />
        </div>
      </header>

      {backend && (
        <div className={`mode-banner ${backend.mode === "preprod" ? "live" : "dry"}`}>
          <div className="mode-banner-main">
            {backend.mode === "preprod" ? <Lock size={14} /> : <TriangleAlert size={14} />}
            <strong>{backend.mode === "preprod" ? c.modeLiveTitle : c.modeDryTitle}</strong>
            {backend.mode === "preprod" ? (
              <span>
                {c.modeLiveBody}{" "}
                <a href={cardanoscanAddressUrl(backend.scriptAddress)} target="_blank" rel="noreferrer noopener" className="mono">
                  {shortAddress(backend.scriptAddress, 14, 6)}
                </a>
              </span>
            ) : (
              <span>
                {c.modeDryBody}
                {cardano.fallbackReason ? ` ${c.modeDryReason}: ${localizeReason(cardano.fallbackReason, c)}.` : ""}
              </span>
            )}
          </div>
          <div className="mode-banner-side">
            <span className="api-pill mono">
              {api?.kind === "gateway" ? `${c.apiGateway} ${api.baseUrl?.replace(/^https?:\/\//, "")}` : c.apiLocal}
            </span>
            {cardano.liveAvailable && (
              <button type="button" className="btn-outline" onClick={() => cardano.setPreferDryRun(backend.mode === "preprod")}>
                {backend.mode === "preprod" ? c.modeUseDry : c.modeUseLive}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="toolbar-row">
        <nav className="nav-tabs" aria-label="Sections">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`nav-tab ${section === item.key ? "active" : ""}`}
              onClick={() => setSection(item.key)}
            >
              <span className="nav-num">{item.n}</span> {item.icon} {item.label}
              {item.key === "escrow" && orders.length > 0 && <span className="nav-count">{orders.length}</span>}
            </button>
          ))}
        </nav>
      </div>

      {section === "shop" && (
        <Storefront
          locale={locale}
          c={c}
          cardano={cardano}
          api={api}
          zkClient={zkClient}
          onOrderPlaced={(order, webhook) => {
            recordMutation(order, webhook);
            setSelectedOrderId(order.id);
          }}
          onOrdersChanged={() => void refreshOrders()}
          onTrackOrder={(id) => {
            setSelectedOrderId(id);
            setSection("escrow");
          }}
        />
      )}

      {section === "escrow" && (
        <EscrowPanel
          locale={locale}
          c={c}
          cardano={cardano}
          api={api}
          orders={orders}
          selectedId={selectedOrderId}
          onSelect={setSelectedOrderId}
          onMutated={recordMutation}
          onRefresh={() => void refreshOrders()}
          webhooks={webhooks}
        />
      )}

      {section === "lab" && (
        <MidnightLab
          client={zkClient}
          locale={locale}
          onResetClient={() => {
            const fresh = createSeededClient();
            setZkClient(fresh);
            return fresh;
          }}
        />
      )}
    </div>
  );
}

function localizeReason(reason: string, c: CommerceCopy): string {
  if (/BLOCKFROST/.test(reason)) return c.reasonNoKey;
  if (/plutus\.json/.test(reason)) return c.reasonNotCompiled;
  if (/selected/.test(reason)) return c.reasonSelected;
  return reason;
}
