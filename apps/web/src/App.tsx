// SPDX-License-Identifier: Apache-2.0
//
// FARGO — Cardano Private Commerce shell:
//   [1] Demo Store  ·  [2] Orders & Escrow  ·  [3] Midnight ZK Privacy Lab (original FARGO screen)

import { cardanoscanAddressUrl, shortAddress } from "@fargo/cardano";
import type { FargoCommerceClient, StoreOrder } from "@fargo/sdk";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { Activity, ArrowRight, ExternalLink, EyeOff, Lock, ShieldCheck, ShoppingBag, TriangleAlert, Zap } from "lucide-react";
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
import { type FlowActivity, FlowDiagram } from "./ui/FlowDiagram";
import { AnimatedNumber, BrandMark, EASE_OUT, SPRING, Segmented, Skeleton } from "./ui/primitives";
import { UI_TEXT } from "./ui/uiCopy";

type Section = "shop" | "escrow" | "lab";

const LOCALE_KEY = "fargo.locale";

/** Saved choice first, then the browser language; storage may be blocked (private mode). */
function initialLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(LOCALE_KEY);
    if (saved === "en" || saved === "tr") return saved;
  } catch {
    // ignore: fall back to the browser language
  }
  return navigator.language?.toLowerCase().startsWith("tr") ? "tr" : "en";
}

export function App() {
  const [locale, setLocale] = useState<Locale>(initialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      window.localStorage.setItem(LOCALE_KEY, locale);
    } catch {
      // ignore: the choice just won't survive a reload
    }
  }, [locale]);
  const c = COMMERCE_COPY[locale];
  const ui = UI_TEXT[locale];
  const [section, setSection] = useState<Section>("shop");
  const [zkClient, setZkClient] = useState<FargoCommerceClient>(() => createSeededClient());
  const cardano = useCardano();
  const [api, setApi] = useState<OrderApi | null>(null);
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [webhooks, setWebhooks] = useState<Record<string, SignedEvent>>({});
  const [juryRequest, setJuryRequest] = useState(0);
  const [activity, setActivity] = useState<{ step: FlowActivity; zk: boolean }>({ step: null, zk: false });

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

  const onPhaseChange = useCallback((step: FlowActivity, zk: boolean) => setActivity({ step, zk }), []);
  const onJuryHandled = useCallback(() => setJuryRequest(0), []);

  function startJury() {
    setSection("shop");
    setJuryRequest((n) => n + 1);
  }

  const backend = cardano.backend;
  const live = backend?.mode === "preprod";
  const tracked = orders.find((o) => o.id === selectedOrderId) ?? orders[0] ?? null;
  const lockedTotal = orders
    .filter((o) => o.status === "locked" || o.status === "shipped")
    .reduce((sum, o) => sum + Number(BigInt(o.amount)) / 1_000_000, 0);
  const amountFmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

  const navItems: { key: Section; n: number; label: string; icon: ReactNode }[] = [
    { key: "shop", n: 1, label: c.navShop, icon: <ShoppingBag size={15} /> },
    { key: "escrow", n: 2, label: c.navEscrow, icon: <Lock size={15} /> },
    { key: "lab", n: 3, label: c.navLab, icon: <EyeOff size={15} /> },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <div className="bg-layer" aria-hidden="true">
        <div className="bg-mesh m1" />
        <div className="bg-mesh m2" />
        <div className="bg-mesh m3" />
        <div className="bg-grid" />
      </div>

      <div className="app-shell">
        <header className="topbar">
          <div className="brand-group">
            <BrandMark size={40} />
            <div className="brand-text">
              <div className="brand-title-row">
                <span className="brand-wordmark">FARGO</span>
                <span className="brand-edition">{c.edition}</span>
              </div>
              <p className="brand-tagline">{c.slogan}</p>
            </div>
          </div>
          <div className="topbar-right">
            <Segmented
              id="lang"
              size="sm"
              ariaLabel="Language Switch"
              value={locale}
              onChange={setLocale}
              options={[
                { value: "en", label: "EN" },
                { value: "tr", label: "TR" },
              ]}
            />
            <WalletBar c={c} cardano={cardano} />
          </div>
        </header>

        {backend ? (
          <motion.div
            className={`mode-banner ${live ? "live" : "dry"}`}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: EASE_OUT }}
          >
            <div className="mode-banner-main">
              <span className="mode-icon">{live ? <ShieldCheck size={14} /> : <TriangleAlert size={14} />}</span>
              <strong>{live ? c.modeLiveTitle : c.modeDryTitle}</strong>
              {live ? (
                <span className="mode-body">
                  {c.modeLiveBody}{" "}
                  <a href={cardanoscanAddressUrl(backend.scriptAddress)} target="_blank" rel="noreferrer noopener" className="mono">
                    {shortAddress(backend.scriptAddress, 14, 6)} <ExternalLink size={11} />
                  </a>
                </span>
              ) : (
                <span className="mode-body">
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
                <button type="button" className="btn-ghost sm" onClick={() => cardano.setPreferDryRun(live)}>
                  {live ? c.modeUseDry : c.modeUseLive}
                </button>
              )}
            </div>
          </motion.div>
        ) : (
          <div className={`mode-banner loading is-${locale}`} aria-busy="true">
            <div className="mode-banner-main">
              <span className="pulse-dot" />
              <span className="mode-body">{ui.initializing}</span>
            </div>
            <Skeleton width={180} height={22} />
          </div>
        )}

        <section className="hero">
          <div className="hero-head">
            <motion.div
              className="hero-copy"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, ease: EASE_OUT }}
            >
              <h1 className="hero-title">
                {ui.heroTitleA} <span className="grad-text">{ui.heroTitleB}</span>
              </h1>
              <p className="hero-sub">{ui.heroSub}</p>
              <div className="hero-cta">
                <button type="button" className="btn-primary lg" onClick={startJury}>
                  <Zap size={16} /> {ui.heroJury} <ArrowRight size={16} />
                </button>
                <button type="button" className="btn-ghost lg" onClick={() => setSection("escrow")}>
                  <Activity size={16} /> {ui.heroTrack}
                </button>
              </div>
            </motion.div>

            <motion.dl
              className="hero-stats"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.08, ease: EASE_OUT }}
            >
              <div className="stat">
                <dt>{ui.statNetwork}</dt>
                <dd>
                  {backend ? (
                    <span className={`stat-net ${live ? "live" : "dry"}`}>
                      <span className="net-dot" />
                      {live ? "Preprod" : "Dry-Run"}
                    </span>
                  ) : (
                    <Skeleton width={90} height={20} />
                  )}
                </dd>
              </div>
              <div className="stat">
                <dt>{ui.statOrders}</dt>
                <dd className="mono">
                  <AnimatedNumber value={orders.length} />
                </dd>
              </div>
              <div className="stat">
                <dt>{ui.statLocked}</dt>
                <dd className="mono">
                  <AnimatedNumber value={lockedTotal} format={amountFmt} />
                  <small>tUSDrf</small>
                </dd>
              </div>
              <div className="stat">
                <dt>{ui.statApi}</dt>
                <dd>{api ? <span className="stat-api">{api.kind === "gateway" ? ui.apiGatewayShort : ui.apiLocalShort}</span> : <Skeleton width={90} height={20} />}</dd>
              </div>
            </motion.dl>
          </div>

          <FlowDiagram
            ui={ui}
            c={c}
            status={tracked?.status ?? "idle"}
            activity={activity.step}
            activityZk={activity.zk}
            orderId={tracked?.id}
            amountLabel={tracked ? `${amountFmt(Number(BigInt(tracked.amount)) / 1_000_000)} tUSDrf` : undefined}
            zkSealed={Boolean(tracked?.zk)}
            verified={tracked?.lock?.verification === "on-chain" || tracked?.lock?.verification === "dry-run"}
            walletConnected={cardano.wallet !== null}
          />
        </section>

        <nav className="main-tabs" aria-label="Sections">
          {navItems.map((item) => {
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                className={`main-tab ${active ? "active" : ""}`}
                aria-current={active ? "page" : undefined}
                onClick={() => setSection(item.key)}
              >
                {active && <motion.span layoutId="main-tab-pill" className="main-tab-pill" transition={SPRING} />}
                <span className="main-tab-inner">
                  <span className="nav-num mono">0{item.n}</span>
                  {item.icon}
                  <span className="main-tab-label">{item.label}</span>
                  {item.key === "escrow" && orders.length > 0 && (
                    <motion.span key={orders.length} className="nav-count" initial={{ scale: 0.5 }} animate={{ scale: 1 }} transition={SPRING}>
                      {orders.length}
                    </motion.span>
                  )}
                </span>
              </button>
            );
          })}
        </nav>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={section}
            className="section-stage"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.28, ease: EASE_OUT }}
          >
            {section === "shop" && (
              <Storefront
                locale={locale}
                c={c}
                ui={ui}
                cardano={cardano}
                api={api}
                zkClient={zkClient}
                juryRequest={juryRequest}
                onJuryHandled={onJuryHandled}
                onPhaseChange={onPhaseChange}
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
                ui={ui}
                cardano={cardano}
                api={api}
                orders={orders}
                selectedId={selectedOrderId}
                onSelect={setSelectedOrderId}
                onMutated={recordMutation}
                onRefresh={() => void refreshOrders()}
                webhooks={webhooks}
                onGoShop={() => setSection("shop")}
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
          </motion.div>
        </AnimatePresence>

        <footer className="site-footer">
          <div className="site-footer-brand">
            <BrandMark size={22} />
            <span>FARGO · {c.slogan}</span>
          </div>
          <div className="site-footer-meta mono">
            <span>{ui.footerBuilt}</span>
            <span>{ui.footerCsp}</span>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}

function localizeReason(reason: string, c: CommerceCopy): string {
  if (/BLOCKFROST/.test(reason)) return c.reasonNoKey;
  if (/plutus\.json/.test(reason)) return c.reasonNotCompiled;
  if (/selected/.test(reason)) return c.reasonSelected;
  return reason;
}
