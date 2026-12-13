// SPDX-License-Identifier: Apache-2.0
//
// FARGO — Cardano Private Commerce shell:
//   [01] Demo Store  ·  [02] Orders & Escrow  ·  [03] Midnight ZK Privacy Lab
// Day ("paper") theme for commerce; the page turns to night inside the Midnight lab.

import { cardanoscanAddressUrl, shortAddress } from "@fargo/cardano";
import type { FargoCommerceClient, StoreOrder } from "@fargo/sdk";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import { Activity, ArrowRight, ArrowUp, ExternalLink, EyeOff, Lock, ShieldCheck, ShoppingBag, TriangleAlert, Zap } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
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
import { AnimatedNumber, BrandMark, EASE_OUT, LoanText, SPRING, Segmented, Skeleton, SplitReveal, StageHead } from "./ui/primitives";
import { UI_TEXT } from "./ui/uiCopy";

type Section = "shop" | "escrow" | "lab";

const LOCALE_KEY = "fargo.locale";
const THEME_COLOR = { day: "#eeebe3", night: "#0b0b10" } as const;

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

/** Own state so the ticking clock never re-renders the app. */
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return <span className="tabular">{now.toISOString().slice(11, 19)} UTC</span>;
}

function Marquee({ items }: { readonly items: readonly string[] }) {
  const group = (copy: number) => (
    <ul className="marquee-group" key={copy}>
      {items.map((item) => (
        <li key={item} className="marquee-item">
          <LoanText text={item} />
        </li>
      ))}
    </ul>
  );
  return (
    <div className="marquee" aria-hidden="true">
      <div className="marquee-track">
        {group(0)}
        {group(1)}
      </div>
    </div>
  );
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
  const stageRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    void detectOrderApi().then(setApi);
  }, []);

  // Day (paper) for commerce, night inside the Midnight lab.
  useEffect(() => {
    const root = document.documentElement;
    const next = section === "lab" ? "night" : "day";
    if (root.dataset.theme === next) return;
    root.classList.add("theme-shift");
    root.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[next]);
    const t = window.setTimeout(() => root.classList.remove("theme-shift"), 800);
    return () => window.clearTimeout(t);
  }, [section]);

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

  /** Switch section and bring its stage into view when it is off-screen. */
  const goTo = useCallback(
    (next: Section) => {
      setSection(next);
      window.requestAnimationFrame(() => {
        const el = stageRef.current;
        if (!el) return;
        const headerH = document.querySelector(".topbar")?.getBoundingClientRect().height ?? 64;
        const top = el.getBoundingClientRect().top;
        if (top < headerH || top > window.innerHeight * 0.55) {
          window.scrollTo({ top: window.scrollY + top - headerH - 12, behavior: reduceMotion ? "auto" : "smooth" });
        }
      });
    },
    [reduceMotion],
  );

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

  const navItems: { key: Section; n: string; label: string; full: string; icon: ReactNode }[] = [
    { key: "shop", n: "01", label: ui.navStore, full: c.navShop, icon: <ShoppingBag size={15} /> },
    { key: "escrow", n: "02", label: ui.navEscrow, full: c.navEscrow, icon: <Lock size={15} /> },
    { key: "lab", n: "03", label: ui.navLab, full: c.navLab, icon: <EyeOff size={15} /> },
  ];

  const countBadge = (key: Section) =>
    key === "escrow" && orders.length > 0 ? (
      <motion.span key={orders.length} className="nav-count" initial={{ scale: 0.5 }} animate={{ scale: 1 }} transition={SPRING}>
        {orders.length}
      </motion.span>
    ) : null;

  return (
    <MotionConfig reducedMotion="user">
      <a href="#main" className="skip-link">
        {ui.skipToContent}
      </a>
      <div id="top" />
      <Marquee items={ui.marquee} />

      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand-group" href="#top" aria-label="FARGO">
            <BrandMark size={34} />
            <span className="brand-text">
              <span className="brand-wordmark">FARGO</span>
              <span className="brand-edition-mini">{c.edition}</span>
            </span>
          </a>

          <nav className="main-tabs" aria-label="Sections">
            {navItems.map((item) => {
              const active = section === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`main-tab ${active ? "active" : ""}`}
                  aria-current={active ? "page" : undefined}
                  title={item.full}
                  onClick={() => goTo(item.key)}
                >
                  {active && <motion.span layoutId="main-tab-pill" className="main-tab-pill" transition={SPRING} />}
                  <span className="main-tab-inner">
                    <span className="nav-num mono">{item.n}</span>
                    <span className="main-tab-label">{item.label}</span>
                    {countBadge(item.key)}
                  </span>
                </button>
              );
            })}
          </nav>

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
        </div>
      </header>

      <div id="main" className="app-shell" tabIndex={-1}>
        {backend ? (
          <motion.div
            className={`mode-banner ${live ? "live" : "dry"}`}
            role="status"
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

        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-meta mono">
            <span>
              §00 — <LoanText text={ui.heroKicker} />
            </span>
            <span className="hero-meta-right">
              <span>{backend ? (live ? "Cardano Preprod" : "Dry-Run") : "…"}</span>
              <span aria-hidden="true">/</span>
              <Clock />
            </span>
          </div>

          <h1 id="hero-title" className="hero-title">
            <SplitReveal
              key={locale}
              delay={0.08}
              segments={[{ text: ui.heroBefore }, { text: ui.heroAccent, className: "accent" }, { text: ui.heroAfter }]}
            />
          </h1>

          <div className="hero-grid">
            <motion.div
              className="hero-copy"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.45, ease: EASE_OUT }}
            >
              <p className="hero-sub">{ui.heroSub}</p>
              <div className="hero-cta">
                <button type="button" className="btn-primary lg" onClick={startJury}>
                  <Zap size={16} /> {ui.heroJury} <ArrowRight size={16} />
                </button>
                <button type="button" className="btn-ghost lg" onClick={() => goTo("escrow")}>
                  <Activity size={16} /> {ui.heroTrack}
                </button>
              </div>
            </motion.div>

            <motion.dl
              className="hero-stats"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.55, ease: EASE_OUT }}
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
                    <Skeleton width={90} height={24} />
                  )}
                </dd>
              </div>
              <div className="stat">
                <dt>{ui.statOrders}</dt>
                <dd className="stat-num">
                  <AnimatedNumber value={orders.length} />
                </dd>
              </div>
              <div className="stat">
                <dt>{ui.statLocked}</dt>
                <dd className="stat-num">
                  <AnimatedNumber value={lockedTotal} format={amountFmt} />
                  <small>tUSDrf</small>
                </dd>
              </div>
              <div className="stat">
                <dt>{ui.statApi}</dt>
                <dd>
                  {api ? (
                    <span className="stat-api">{api.kind === "gateway" ? ui.apiGatewayShort : ui.apiLocalShort}</span>
                  ) : (
                    <Skeleton width={90} height={24} />
                  )}
                </dd>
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

        <div ref={stageRef} className="stage-anchor" aria-hidden="true" />

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={section}
            className="section-stage"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.3, ease: EASE_OUT }}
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
                  goTo("escrow");
                }}
              />
            )}

            {section === "escrow" && (
              <>
                <StageHead index="02" eyebrow={ui.escrowEyebrow} title={c.epTitle} sub={c.epDesc} />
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
                  onGoShop={() => goTo("shop")}
                />
              </>
            )}

            {section === "lab" && (
              <>
                <StageHead index="03" eyebrow={ui.labEyebrow} title={ui.labTitle} sub={ui.labSub} />
                <MidnightLab
                  client={zkClient}
                  locale={locale}
                  onResetClient={() => {
                    const fresh = createSeededClient();
                    setZkClient(fresh);
                    return fresh;
                  }}
                />
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      <footer className="site-footer">
        <div className="site-footer-inner">
          <div className="footer-grid">
            <div className="footer-col footer-brand">
              <BrandMark size={30} />
              <p className="footer-tagline">{ui.footerTagline}</p>
              <p className="footer-slogan mono">
                <LoanText text={c.slogan} />
              </p>
            </div>
            <div className="footer-col">
              <h3 className="footer-h mono">{ui.footerStack}</h3>
              <p>{ui.footerBuilt}</p>
            </div>
            <div className="footer-col">
              <h3 className="footer-h mono">{ui.footerPrivacy}</h3>
              <p>{ui.footerCsp}</p>
            </div>
            <div className="footer-col">
              <h3 className="footer-h mono">{ui.footerTeam}</h3>
              <p>
                Murat Can Küçükkılıç
                <br />
                Yunus Ayyıldız
              </p>
              <p className="footer-note mono">{ui.footerHackathon}</p>
            </div>
          </div>
          <div className="footer-bottom mono">
            <span>{ui.footerLicense}</span>
            <a href="#top" className="footer-top">
              {ui.footerTop} <ArrowUp size={12} />
            </a>
          </div>
        </div>
        <div className="footer-wordmark" aria-hidden="true">
          FARGO
        </div>
      </footer>

      <nav className="dock" aria-label="Sections (mobile)">
        {navItems.map((item) => {
          const active = section === item.key;
          return (
            <button
              key={item.key}
              type="button"
              className={`dock-btn ${active ? "active" : ""}`}
              aria-current={active ? "page" : undefined}
              aria-label={item.full}
              onClick={() => goTo(item.key)}
            >
              {active && <motion.span layoutId="dock-pill" className="dock-pill" transition={SPRING} />}
              <span className="dock-inner">
                {item.icon}
                <span className="dock-label">{item.label}</span>
                {countBadge(item.key)}
              </span>
            </button>
          );
        })}
      </nav>
    </MotionConfig>
  );
}

function localizeReason(reason: string, c: CommerceCopy): string {
  if (/BLOCKFROST/.test(reason)) return c.reasonNoKey;
  if (/plutus\.json/.test(reason)) return c.reasonNotCompiled;
  if (/selected/.test(reason)) return c.reasonSelected;
  return reason;
}
