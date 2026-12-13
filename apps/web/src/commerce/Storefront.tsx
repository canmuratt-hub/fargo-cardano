// SPDX-License-Identifier: Apache-2.0

import {
  type EscrowDeadlineMode,
  type LockResult,
  cardanoscanTxUrl,
  computeDeadline,
  formatUnits,
  shortAddress,
  toBaseUnits,
} from "@fargo/cardano";
import type { FargoCommerceClient, KycTierLevel, StoreOrder, StoreOrderZk } from "@fargo/sdk";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  Clock3,
  Coins,
  ExternalLink,
  EyeOff,
  LoaderCircle,
  Lock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  TriangleAlert,
  Truck,
  Undo2,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Locale } from "../i18n";
import { ProductArt } from "../ui/ProductArt";
import { Barcode, EASE_OUT, SPRING, StageHead, ZkSealPreview } from "../ui/primitives";
import type { UiCopy } from "../ui/uiCopy";
import { CATALOG, type CartLine, JURY_PRODUCT_SKU, cartTotal, findProduct } from "./catalog";
import { type CommerceCopy, fmt } from "./copy";
import type { OrderApi, SignedEvent } from "./orderApi";
import type { CardanoActions, CardanoState } from "./useCardano";
import { proveCheckoutEligibility } from "./zk";

type Step = "zk" | "draft" | "lock" | "record";
const STEPS: readonly Step[] = ["zk", "draft", "lock", "record"];

interface StorefrontProps {
  readonly locale: Locale;
  readonly c: CommerceCopy;
  readonly ui: UiCopy;
  readonly cardano: CardanoState & CardanoActions;
  readonly api: OrderApi | null;
  readonly zkClient: FargoCommerceClient;
  readonly onOrderPlaced: (order: StoreOrder, webhook?: SignedEvent) => void;
  readonly onOrdersChanged: () => void;
  readonly onTrackOrder: (orderId: string) => void;
  /** Incremented by the hero CTA to start the 100 USDrf jury scenario */
  readonly juryRequest?: number;
  readonly onJuryHandled?: () => void;
  /** Lets the live flow map follow the checkout steps */
  readonly onPhaseChange?: (step: Step | null, withZk: boolean) => void;
}

const gridVariants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06, delayChildren: 0.05 } },
};
const itemVariants = {
  hidden: { opacity: 0, y: 18 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE_OUT } },
};

function tilt(e: ReactPointerEvent<HTMLElement>) {
  if (e.pointerType !== "mouse") return;
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  el.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
  el.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
  el.style.setProperty("--ry", `${((x - 0.5) * 6).toFixed(2)}deg`);
  el.style.setProperty("--rx", `${((0.5 - y) * 6).toFixed(2)}deg`);
}

function untilt(e: ReactPointerEvent<HTMLElement>) {
  const el = e.currentTarget;
  el.style.setProperty("--rx", "0deg");
  el.style.setProperty("--ry", "0deg");
}

export function Storefront({
  locale,
  c,
  ui,
  cardano,
  api,
  zkClient,
  onOrderPlaced,
  onOrdersChanged,
  onTrackOrder,
  juryRequest = 0,
  onJuryHandled,
  onPhaseChange,
}: StorefrontProps) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [drawerView, setDrawerView] = useState<"cart" | "checkout">("checkout");
  const [deadlineMode, setDeadlineMode] = useState<EscrowDeadlineMode>("jury-90s");
  const [zkEnabled, setZkEnabled] = useState(false);
  const [zkAge, setZkAge] = useState(27);
  const [zkTier, setZkTier] = useState<KycTierLevel>(1);
  const [zkCredit, setZkCredit] = useState(5_000);
  const [zkFailure, setZkFailure] = useState<string | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ order: StoreOrder; lock: LockResult } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const total = cartTotal(cart);
  const totalBase = toBaseUnits(total);
  const lineCount = cart.reduce((s, l) => s + l.quantity, 0);

  function addToCart(sku: string, qty = 1) {
    setCart((prev) => {
      const found = prev.find((l) => l.sku === sku);
      if (found) return prev.map((l) => (l.sku === sku ? { ...l, quantity: Math.min(99, l.quantity + qty) } : l));
      return [...prev, { sku, quantity: qty }];
    });
  }

  function setQty(sku: string, quantity: number) {
    setCart((prev) =>
      quantity <= 0 ? prev.filter((l) => l.sku !== sku) : prev.map((l) => (l.sku === sku ? { ...l, quantity } : l)),
    );
  }

  function openCheckout() {
    setPlaced(null);
    setStep(null);
    setStepError(null);
    setZkFailure(null);
    setDrawerView("checkout");
    setCheckoutOpen(true);
  }

  function openCart() {
    setDrawerView("cart");
    setCheckoutOpen(true);
  }

  function runJuryScenario() {
    setCart([{ sku: JURY_PRODUCT_SKU, quantity: 1 }]);
    setDeadlineMode("jury-90s");
    openCheckout();
  }

  async function placeOrder(withZk: boolean) {
    const { backend, wallet, sellerAddress } = cardano;
    if (!api || !backend || !wallet || !sellerAddress || cart.length === 0) return;
    setStepError(null);
    setZkFailure(null);

    let zk: StoreOrderZk | undefined;
    if (withZk) {
      setStep("zk");
      const outcome = proveCheckoutEligibility(zkClient, {
        buyerPaymentKeyHash: wallet.paymentKeyHash,
        orderAmount: total,
        witness: { buyerAge: zkAge, kycTier: zkTier, creditLimit: zkCredit },
      });
      if (!outcome.verified || !outcome.commitmentHex) {
        setZkFailure(outcome.errorMessage ?? "verify_commerce_order rejected");
        setStep(null);
        return;
      }
      zk = {
        commitmentHex: outcome.commitmentHex,
        nullifierHex: outcome.nullifierHex,
        merchantSlug: "fargo-hardware-store",
      };
    }

    let order: StoreOrder | null = null;
    try {
      setStep("draft");
      const items = cart.map((l) => {
        const p = findProduct(l.sku)!;
        return { sku: p.sku, name: p.en.name, unitPrice: String(p.price), quantity: l.quantity };
      });
      order = (
        await api.create({
          buyerAddress: wallet.address,
          sellerAddress,
          items,
          network: backend.mode,
          deadlineMode,
          zk,
        })
      ).order;

      setStep("lock");
      const lock = await cardano.run("lock", (b) =>
        b.lockOrderPayment({
          orderId: order!.id,
          sellerAddress,
          amount: BigInt(order!.amount),
          deadlinePosix: computeDeadline(deadlineMode),
          zkCommitmentHex: zk?.commitmentHex,
        }),
      );
      if (!lock) throw new Error("Wallet backend unavailable");

      setStep("record");
      const recorded = await api.lock(order.id, {
        txHash: lock.txHash,
        outputIndex: lock.outputIndex,
        deadlinePosix: Number(lock.datum.deadlinePosix),
        scriptAddress: lock.scriptAddress,
      });
      onOrderPlaced(recorded.order, recorded.webhook);
      setPlaced({ order: recorded.order, lock });
      setCart([]);
      setStep(null);

      if (backend.mode === "preprod") {
        // Re-verify once the lock is confirmed so the seller sees "verified".
        void backend.awaitConfirmation(lock.txHash).then(async (ok) => {
          if (!ok) return;
          const v = await backend.verifyEscrowLock(lock, { orderId: recorded.order.id, amount: BigInt(recorded.order.amount) });
          await api
            .lock(recorded.order.id, {
              txHash: lock.txHash,
              outputIndex: lock.outputIndex,
              deadlinePosix: Number(lock.datum.deadlinePosix),
              scriptAddress: lock.scriptAddress,
              clientVerification: v.verified ? "on-chain" : "pending",
            })
            .catch(() => undefined);
          onOrdersChanged();
        });
      }
    } catch (err) {
      setStepError(err instanceof Error ? err.message : String(err));
      if (order) onOrdersChanged();
    }
  }

  // Hero CTA → jury scenario
  useEffect(() => {
    if (juryRequest > 0) {
      runJuryScenario();
      onJuryHandled?.();
    }
    // runJuryScenario only touches local state setters
  }, [juryRequest]);

  // Live flow map follows the checkout steps
  useEffect(() => {
    onPhaseChange?.(step, zkEnabled);
  }, [step]);
  useEffect(() => () => onPhaseChange?.(null, false), []);

  const busy = step !== null;

  // Drawer: scroll lock + Escape (not while signing)
  useEffect(() => {
    if (!checkoutOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) setCheckoutOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [checkoutOpen, busy]);

  useEffect(() => {
    if (!checkoutOpen) return;
    const t = window.setTimeout(() => closeRef.current?.focus(), 80);
    return () => window.clearTimeout(t);
  }, [checkoutOpen]);

  const insufficient = cardano.wallet !== null && cardano.balances.tusdrf < totalBase;
  const live = cardano.backend?.mode === "preprod";
  const payLabel = fmt(live ? c.coPayLive : c.coPayDry, { amount: formatUnits(totalBase) });
  const mint = () => void cardano.run("mint", (b) => b.mintTestUsdrf(toBaseUnits(500))).catch(() => undefined);

  const ordered = [...CATALOG.filter((p) => p.featured), ...CATALOG.filter((p) => !p.featured)];

  return (
    <main className="shop">
      <StageHead
        index="01"
        eyebrow={c.shopEyebrow}
        title={c.shopTitle}
        sub={c.shopSubtitle}
        aside={
          <button type="button" className="cart-trigger" onClick={openCart}>
            <ShoppingCart size={17} />
            <span className="cart-trigger-label">{ui.cartButton}</span>
            <motion.span key={lineCount} className="cart-count" initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={SPRING}>
              {lineCount}
            </motion.span>
            <span className="cart-trigger-total mono">{formatUnits(totalBase)} tUSDrf</span>
          </button>
        }
      />

      <ul className="promise-row">
        <li>
          <Lock size={14} /> {c.promiseLock}
        </li>
        <li>
          <Truck size={14} /> {c.promiseVerify}
        </li>
        <li>
          <Undo2 size={14} /> {c.promiseRefund}
        </li>
      </ul>

      <motion.div className="shop-grid" variants={gridVariants} initial="hidden" animate="show">
        {ordered.map((p, idx) => {
          const copy = p[locale];
          const inCart = cart.some((l) => l.sku === p.sku);
          return (
            <motion.div key={p.sku} className={`shop-cell ${p.featured ? "is-featured" : ""}`} variants={itemVariants}>
              <article className={`shop-card ${p.featured ? "featured" : ""}`} onPointerMove={tilt} onPointerLeave={untilt}>
                <div className="shop-visual" data-icon={p.icon}>
                  <div className="plate-meta mono" aria-hidden="true">
                    <span>{p.sku}</span>
                    <span>N°{String(idx + 1).padStart(2, "0")}</span>
                  </div>
                  <ProductArt icon={p.icon} />
                  {p.featured && (
                    <div className="jury-badges">
                      <span className="jury-ribbon">
                        <Zap size={12} /> {ui.juryQuickTest}
                      </span>
                      <span className="jury-price mono">{c.featuredBadge}</span>
                    </div>
                  )}
                </div>
                <div className="shop-card-body">
                  <span className="eyebrow">{copy.category}</span>
                  <h3 className="shop-card-title">{copy.name}</h3>
                  <p className="shop-card-desc">{copy.description}</p>
                  <ul className="spec-row">
                    {copy.specs.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                  <div className="shop-card-foot">
                    <div className="price-tag">
                      <span className="price-val mono">{p.price}</span>
                      <span className="price-unit">tUSDrf</span>
                    </div>
                    <div className="shop-card-actions">
                      {p.featured && (
                        <button type="button" className="btn-primary" onClick={runJuryScenario}>
                          <Zap size={15} /> {c.juryScenario} <ArrowRight size={15} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn-ghost add-btn ${inCart ? "is-in-cart" : ""}`}
                        onClick={() => addToCart(p.sku)}
                      >
                        {inCart ? <Check size={14} /> : <Plus size={14} />} {inCart ? c.inCart : c.addToCart}
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            </motion.div>
          );
        })}
      </motion.div>

      {createPortal(
        <AnimatePresence>
          {cart.length > 0 && !checkoutOpen && (
            <motion.button
              type="button"
              className="cart-fab"
              onClick={openCart}
              initial={{ opacity: 0, y: 24, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.9 }}
              transition={SPRING}
            >
              <ShoppingCart size={17} />
              <span className="cart-count">{lineCount}</span>
              <span className="mono">{formatUnits(totalBase)} tUSDrf</span>
              <ArrowRight size={15} />
            </motion.button>
          )}
        </AnimatePresence>,
        document.body,
      )}

      {createPortal(
        <AnimatePresence>
          {checkoutOpen && (
            <motion.div
              className="drawer-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
              onClick={() => {
                if (!busy) setCheckoutOpen(false);
              }}
            >
              <motion.aside
                className="drawer"
                role="dialog"
                aria-modal="true"
                aria-label={drawerView === "cart" ? c.cartTitle : c.coTitle}
                initial={{ x: "104%" }}
                animate={{ x: 0 }}
                exit={{ x: "104%" }}
                transition={{ type: "spring", stiffness: 320, damping: 36 }}
                onClick={(e) => e.stopPropagation()}
              >
                <header className="drawer-head">
                  <div>
                    <span className="eyebrow">{drawerView === "cart" ? "tUSDrf · Cardano Preprod" : "FARGO ESCROW · escrow.ak"}</span>
                    <h2 className="drawer-title">
                      {drawerView === "cart" ? (
                        <>
                          <ShoppingCart size={18} /> {c.cartTitle} ({lineCount})
                        </>
                      ) : (
                        <>
                          <ShieldCheck size={18} /> {c.coTitle}
                        </>
                      )}
                    </h2>
                  </div>
                  <button ref={closeRef} type="button" className="icon-btn" aria-label={c.close} onClick={() => setCheckoutOpen(false)}>
                    <X size={17} />
                  </button>
                </header>

                <AnimatePresence mode="wait" initial={false}>
                  {drawerView === "cart" ? (
                    <motion.div
                      key="cart"
                      className="drawer-body"
                      initial={{ opacity: 0, x: -24 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -24 }}
                      transition={{ duration: 0.22, ease: EASE_OUT }}
                    >
                      {cart.length === 0 ? (
                        <div className="drawer-empty">
                          <ShoppingCart size={30} strokeWidth={1.4} />
                          <p>{c.cartEmpty}</p>
                        </div>
                      ) : (
                        <ul className="cart-lines">
                          <AnimatePresence initial={false}>
                            {cart.map((l) => {
                              const p = findProduct(l.sku)!;
                              return (
                                <motion.li
                                  key={l.sku}
                                  className="cart-line"
                                  layout
                                  initial={{ opacity: 0, y: 8 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, x: 40 }}
                                  transition={SPRING}
                                >
                                  <div className="cart-thumb" data-icon={p.icon}>
                                    <ProductArt icon={p.icon} />
                                  </div>
                                  <div className="cart-line-main">
                                    <div className="cart-line-name">{p[locale].name}</div>
                                    <div className="cart-line-unit mono">{p.price} tUSDrf</div>
                                    <div className="cart-line-controls">
                                      <div className="qty-stepper">
                                        <button type="button" aria-label="-" onClick={() => setQty(l.sku, l.quantity - 1)}>
                                          <Minus size={12} />
                                        </button>
                                        <span className="mono">{l.quantity}</span>
                                        <button type="button" aria-label="+" onClick={() => setQty(l.sku, Math.min(99, l.quantity + 1))}>
                                          <Plus size={12} />
                                        </button>
                                      </div>
                                      <span className="mono cart-line-total">{p.price * l.quantity} tUSDrf</span>
                                      <button type="button" className="icon-btn sm" aria-label={c.remove} onClick={() => setQty(l.sku, 0)}>
                                        <Trash2 size={13} />
                                      </button>
                                    </div>
                                  </div>
                                </motion.li>
                              );
                            })}
                          </AnimatePresence>
                        </ul>
                      )}
                    </motion.div>
                  ) : placed ? (
                    <motion.div
                      key="placed"
                      className="drawer-body"
                      initial={{ opacity: 0, scale: 0.97 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.3, ease: EASE_OUT }}
                    >
                      <div className="success-hero">
                        <svg className="success-check" viewBox="0 0 64 64" aria-hidden="true">
                          <motion.circle
                            cx="32"
                            cy="32"
                            r="28"
                            initial={{ pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{ duration: 0.6, ease: EASE_OUT }}
                          />
                          <motion.path
                            d="M20 33 l8 8 l16 -18"
                            initial={{ pathLength: 0 }}
                            animate={{ pathLength: 1 }}
                            transition={{ duration: 0.4, delay: 0.45, ease: EASE_OUT }}
                          />
                        </svg>
                        <h3>{c.coSuccess}</h3>
                        <p className="mono">
                          {placed.order.id} · {formatUnits(BigInt(placed.order.amount))} tUSDrf
                        </p>
                        <Barcode value={placed.order.id} className="success-barcode" />
                      </div>
                      <dl className="kv-table">
                        <div className="kv-line">
                          <dt>{ui.lockTx}</dt>
                          <dd className="mono">
                            {placed.order.network === "preprod" ? (
                              <a href={cardanoscanTxUrl(placed.lock.txHash)} target="_blank" rel="noreferrer noopener" className="tx-link">
                                {placed.lock.txHash.slice(0, 16)}… <ExternalLink size={11} /> {c.cardanoscan}
                              </a>
                            ) : (
                              <span className="tx-link dry">
                                {placed.lock.txHash.slice(0, 16)}… · {c.txDry}
                              </span>
                            )}
                          </dd>
                        </div>
                        <div className="kv-line">
                          <dt>{c.deadline}</dt>
                          <dd className="mono">{new Date(Number(placed.lock.datum.deadlinePosix)).toLocaleString(locale)}</dd>
                        </div>
                        {placed.order.zk && (
                          <div className="kv-line zk">
                            <dt>
                              <EyeOff size={13} /> {ui.sealedCommitment}
                            </dt>
                            <dd className="mono">{placed.order.zk.commitmentHex.slice(0, 22)}…</dd>
                          </div>
                        )}
                      </dl>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="checkout"
                      className="drawer-body"
                      initial={{ opacity: 0, x: 24 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 24 }}
                      transition={{ duration: 0.22, ease: EASE_OUT }}
                    >
                      <div className="drawer-section">
                        <div className="drawer-section-head">
                          <h4 className="section-label">{c.coSummary}</h4>
                          <button type="button" className="link-btn" onClick={openCart} disabled={busy}>
                            <ChevronLeft size={13} /> {ui.backToCart}
                          </button>
                        </div>
                        <ul className="summary-lines">
                          {cart.map((l) => {
                            const p = findProduct(l.sku)!;
                            return (
                              <li key={l.sku}>
                                <span>
                                  {l.quantity} × {p[locale].name}
                                </span>
                                <span className="mono">{p.price * l.quantity}</span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>

                      <div className="drawer-section">
                        <h4 className="section-label">{c.coDuration}</h4>
                        <div className="duration-cards" role="radiogroup" aria-label={c.coDuration}>
                          {(["jury-90s", "standard-24h"] as const).map((m) => (
                            <label key={m} className={`duration-card ${deadlineMode === m ? "selected" : ""}`}>
                              <input type="radio" name="deadline" checked={deadlineMode === m} onChange={() => setDeadlineMode(m)} />
                              <span className="duration-icon">{m === "jury-90s" ? <Zap size={16} /> : <Clock3 size={16} />}</span>
                              <span className="duration-time mono">{m === "jury-90s" ? ui.fast : ui.slow}</span>
                              <span className="duration-label">{m === "jury-90s" ? c.coJury : c.coStd}</span>
                              {deadlineMode === m && <motion.span layoutId="duration-glow" className="duration-glow" transition={SPRING} />}
                            </label>
                          ))}
                        </div>
                        {deadlineMode === "jury-90s" && <p className="fine-print">{c.coJuryHint}</p>}
                      </div>

                      <div className={`zk-shield ${zkEnabled ? "on" : ""}`}>
                        <label className="switch-row">
                          <input type="checkbox" checked={zkEnabled} onChange={(e) => setZkEnabled(e.target.checked)} />
                          <span className="switch-ui" aria-hidden="true" />
                          <span className="switch-label">
                            <EyeOff size={15} /> {c.coZkTitle}
                          </span>
                        </label>
                        <p className="fine-print">{c.coZkDesc}</p>
                        <AnimatePresence initial={false}>
                          {zkEnabled && (
                            <motion.div
                              key="zk"
                              className="zk-expand"
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.32, ease: EASE_OUT }}
                            >
                              <ZkSealPreview
                                seed={`${zkAge}|${zkTier}|${zkCredit}|${total}|${cardano.wallet?.paymentKeyHash ?? "anon"}`}
                                label={ui.sealPreview}
                                note={ui.sealNote}
                              />
                              <div className="zk-witness">
                                <div className="witness-vault-head">
                                  <span>{c.coZkLocal}</span>
                                  <span className="tag tag-witness">fargo.compact</span>
                                </div>
                                <div className="form-grid three">
                                  <div className="field">
                                    <label htmlFor="zk-age">{c.coZkAge}</label>
                                    <input id="zk-age" type="number" min={0} max={130} value={zkAge} onChange={(e) => setZkAge(Number(e.target.value))} />
                                  </div>
                                  <div className="field">
                                    <label htmlFor="zk-tier">{c.coZkTier}</label>
                                    <select id="zk-tier" value={zkTier} onChange={(e) => setZkTier(Number(e.target.value) as KycTierLevel)}>
                                      <option value={0}>0</option>
                                      <option value={1}>1</option>
                                      <option value={2}>2</option>
                                    </select>
                                  </div>
                                  <div className="field">
                                    <label htmlFor="zk-credit">{c.coZkCredit}</label>
                                    <input id="zk-credit" type="number" min={0} value={zkCredit} onChange={(e) => setZkCredit(Number(e.target.value))} />
                                  </div>
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                        {zkFailure && (
                          <div className="result-banner err">
                            <strong>{c.coZkFailed}:</strong> {zkFailure}
                            <div>
                              <button type="button" className="btn-ghost sm" onClick={() => void placeOrder(false)}>
                                {c.coContinueWithoutZk}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      <dl className="kv-table">
                        <div className="kv-line">
                          <dt>{c.coWallet}</dt>
                          <dd className="mono">{cardano.wallet ? shortAddress(cardano.wallet.address) : "—"}</dd>
                        </div>
                        <div className="kv-line">
                          <dt>{c.coBalance}</dt>
                          <dd className="mono">{formatUnits(cardano.balances.tusdrf)} tUSDrf</dd>
                        </div>
                        <div className="kv-line">
                          <dt>{c.coSeller}</dt>
                          <dd className="mono">{cardano.sellerAddress ? shortAddress(cardano.sellerAddress) : "—"}</dd>
                        </div>
                        <div className="kv-line">
                          <dt>{c.coScript}</dt>
                          <dd className="mono">{cardano.backend ? shortAddress(cardano.backend.scriptAddress) : "—"}</dd>
                        </div>
                      </dl>
                      {cardano.selfSeller && (
                        <p className="fine-print warn">
                          <TriangleAlert size={12} /> {c.coSelfSeller}
                        </p>
                      )}

                      {insufficient && (
                        <div className="result-banner err">
                          <span>{c.coInsufficient}</span>
                          <button type="button" className="btn-faucet" disabled={cardano.busy !== null || !cardano.backend?.canMint} onClick={mint}>
                            {cardano.busy === "mint" ? <LoaderCircle size={13} className="spin" /> : <Coins size={13} />}
                            {cardano.busy === "mint" ? c.minting : c.faucet}
                          </button>
                        </div>
                      )}

                      <AnimatePresence>
                        {busy && (
                          <motion.ol
                            className="progress-steps"
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                          >
                            {STEPS.filter((s) => s !== "zk" || zkEnabled).map((s) => {
                              const idx = STEPS.indexOf(s);
                              const cur = STEPS.indexOf(step!);
                              const state = idx < cur ? "done" : idx === cur ? "active" : "todo";
                              const label = { zk: c.coStepZk, draft: c.coStepDraft, lock: c.coStepLock, record: c.coStepRecord }[s];
                              return (
                                <li key={s} className={`progress-step ${state}`}>
                                  <span className="progress-icon">
                                    {state === "done" ? <Check size={12} /> : state === "active" ? <LoaderCircle size={12} className="spin" /> : null}
                                  </span>
                                  <span className="progress-label">{label}</span>
                                  {state === "active" && <span className="progress-shimmer" aria-hidden="true" />}
                                </li>
                              );
                            })}
                          </motion.ol>
                        )}
                      </AnimatePresence>
                      {(stepError || cardano.error) && !busy && <div className="result-banner err">{stepError ?? cardano.error}</div>}
                    </motion.div>
                  )}
                </AnimatePresence>

                <footer className="drawer-foot">
                  {drawerView === "cart" ? (
                    <>
                      <div className="drawer-total">
                        <span>{c.subtotal}</span>
                        <strong className="mono">{formatUnits(totalBase)} tUSDrf</strong>
                      </div>
                      <button type="button" className="btn-primary wide" disabled={cart.length === 0} onClick={openCheckout}>
                        <ShieldCheck size={16} /> {c.checkout}
                      </button>
                      <p className="fine-print center">{c.testTokenNote}</p>
                    </>
                  ) : placed ? (
                    <button
                      type="button"
                      className="btn-emerald wide"
                      onClick={() => {
                        setCheckoutOpen(false);
                        onTrackOrder(placed.order.id);
                      }}
                    >
                      {c.coTrack} <ArrowRight size={15} />
                    </button>
                  ) : (
                    <>
                      <div className="drawer-total">
                        <span>{c.subtotal}</span>
                        <strong className="mono">{formatUnits(totalBase)} tUSDrf</strong>
                      </div>
                      {!cardano.wallet && (
                        <button type="button" className="btn-ghost wide" disabled={!cardano.backend || cardano.busy !== null} onClick={() => void cardano.connect()}>
                          {cardano.busy === "connect" ? <LoaderCircle size={14} className="spin" /> : <Wallet size={14} />}
                          {live ? c.connectLace : c.connectDemo}
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn-primary wide pay-cta ${busy ? "is-busy" : ""}`}
                        disabled={busy || !cardano.wallet || insufficient || cart.length === 0 || !api}
                        onClick={() => void placeOrder(zkEnabled)}
                      >
                        {busy ? <LoaderCircle size={16} className="spin" /> : <Lock size={16} />} {payLabel}
                      </button>
                    </>
                  )}
                </footer>
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </main>
  );
}
