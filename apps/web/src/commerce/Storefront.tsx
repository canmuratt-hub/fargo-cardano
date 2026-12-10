// SPDX-License-Identifier: Apache-2.0

import {
  type EscrowDeadlineMode,
  type LockResult,
  computeDeadline,
  formatUnits,
  shortAddress,
  toBaseUnits,
} from "@fargo/cardano";
import type { FargoCommerceClient, KycTierLevel, StoreOrder, StoreOrderZk } from "@fargo/sdk";
import {
  ArrowRight,
  Cable,
  Check,
  CircleCheck,
  EyeOff,
  HardDrive,
  KeyRound,
  LoaderCircle,
  Lock,
  Minus,
  Plus,
  Router,
  Server,
  ShieldCheck,
  ShoppingCart,
  Tablet,
  Timer,
  Trash2,
  Truck,
  Undo2,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import type { Locale } from "../i18n";
import { CATALOG, type CartLine, JURY_PRODUCT_SKU, type ProductIcon, cartTotal, findProduct } from "./catalog";
import { type CommerceCopy, fmt } from "./copy";
import type { OrderApi, SignedEvent } from "./orderApi";
import type { CardanoActions, CardanoState } from "./useCardano";
import { proveCheckoutEligibility } from "./zk";

const ICONS: Record<ProductIcon, ReactNode> = {
  key: <KeyRound size={30} strokeWidth={1.6} />,
  vault: <HardDrive size={30} strokeWidth={1.6} />,
  router: <Router size={30} strokeWidth={1.6} />,
  node: <Server size={30} strokeWidth={1.6} />,
  tablet: <Tablet size={30} strokeWidth={1.6} />,
  cable: <Cable size={30} strokeWidth={1.6} />,
};

type Step = "zk" | "draft" | "lock" | "record";
const STEPS: readonly Step[] = ["zk", "draft", "lock", "record"];

interface StorefrontProps {
  readonly locale: Locale;
  readonly c: CommerceCopy;
  readonly cardano: CardanoState & CardanoActions;
  readonly api: OrderApi | null;
  readonly zkClient: FargoCommerceClient;
  readonly onOrderPlaced: (order: StoreOrder, webhook?: SignedEvent) => void;
  readonly onOrdersChanged: () => void;
  readonly onTrackOrder: (orderId: string) => void;
}

export function Storefront({
  locale,
  c,
  cardano,
  api,
  zkClient,
  onOrderPlaced,
  onOrdersChanged,
  onTrackOrder,
}: StorefrontProps) {
  const [cart, setCart] = useState<CartLine[]>([]);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [deadlineMode, setDeadlineMode] = useState<EscrowDeadlineMode>("jury-90s");
  const [zkEnabled, setZkEnabled] = useState(false);
  const [zkAge, setZkAge] = useState(27);
  const [zkTier, setZkTier] = useState<KycTierLevel>(1);
  const [zkCredit, setZkCredit] = useState(5_000);
  const [zkFailure, setZkFailure] = useState<string | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ order: StoreOrder; lock: LockResult } | null>(null);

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

  const busy = step !== null;
  const insufficient = cardano.wallet !== null && cardano.balances.tusdrf < totalBase;
  const payLabel = fmt(cardano.backend?.mode === "preprod" ? c.coPayLive : c.coPayDry, {
    amount: formatUnits(totalBase),
  });

  return (
    <main className="shop-layout">
      <section className="shop-main">
        <div className="shop-hero">
          <div>
            <span className="eyebrow">{c.shopEyebrow}</span>
            <h1 className="shop-title">{c.shopTitle}</h1>
            <p className="shop-subtitle">{c.shopSubtitle}</p>
          </div>
          <ul className="promise-list">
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
        </div>

        <div className="product-grid">
          {CATALOG.map((p) => {
            const copy = p[locale];
            const inCart = cart.some((l) => l.sku === p.sku);
            return (
              <article key={p.sku} className={`shop-card ${p.featured ? "featured" : ""}`}>
                <div className={`shop-visual icon-${p.icon}`}>
                  {ICONS[p.icon]}
                  {p.featured && <span className="jury-ribbon">{c.featuredBadge}</span>}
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
                      <span className="price-val">{p.price}</span>
                      <span className="price-unit">tUSDrf</span>
                    </div>
                    <div className="shop-card-actions">
                      {p.featured && (
                        <button type="button" className="btn-crimson inline" onClick={runJuryScenario}>
                          {c.juryScenario} <ArrowRight size={15} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={`btn-outline ${inCart ? "is-in-cart" : ""}`}
                        onClick={() => addToCart(p.sku)}
                      >
                        {inCart ? <Check size={13} /> : <Plus size={13} />} {inCart ? c.inCart : c.addToCart}
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <aside className="cart-panel card">
        <div className="card-head">
          <div>
            <div className="eyebrow">tUSDrf · Cardano Preprod</div>
            <div className="card-title">
              <ShoppingCart size={16} /> {c.cartTitle} ({lineCount})
            </div>
          </div>
        </div>
        {cart.length === 0 ? (
          <p className="card-desc">{c.cartEmpty}</p>
        ) : (
          <ul className="cart-lines">
            {cart.map((l) => {
              const p = findProduct(l.sku)!;
              return (
                <li key={l.sku} className="cart-line">
                  <div className="cart-line-name">{p[locale].name}</div>
                  <div className="cart-line-controls">
                    <div className="qty-stepper">
                      <button type="button" aria-label="-" onClick={() => setQty(l.sku, l.quantity - 1)}>
                        <Minus size={12} />
                      </button>
                      <span>{l.quantity}</span>
                      <button type="button" aria-label="+" onClick={() => setQty(l.sku, Math.min(99, l.quantity + 1))}>
                        <Plus size={12} />
                      </button>
                    </div>
                    <span className="mono">{p.price * l.quantity} tUSDrf</span>
                    <button type="button" className="icon-btn" aria-label={c.remove} onClick={() => setQty(l.sku, 0)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <div className="cart-total">
          <span>{c.subtotal}</span>
          <strong>{formatUnits(totalBase)} tUSDrf</strong>
        </div>
        <button type="button" className="btn-crimson" disabled={cart.length === 0} onClick={openCheckout}>
          <ShieldCheck size={16} /> {c.checkout}
        </button>
        <p className="fine-print">{c.testTokenNote}</p>
      </aside>

      {checkoutOpen && (
        <div className="modal-backdrop drawer-backdrop" role="dialog" aria-modal="true" aria-label={c.coTitle}>
          <div className="drawer">
            <div className="drawer-head">
              <div>
                <span className="eyebrow">FARGO ESCROW · escrow.ak</span>
                <h2 className="card-title">{c.coTitle}</h2>
              </div>
              <button type="button" className="icon-btn" aria-label={c.close} onClick={() => setCheckoutOpen(false)}>
                <X size={16} />
              </button>
            </div>

            {placed ? (
              <div className="drawer-body">
                <div className="result-banner ok">
                  <strong>
                    <CircleCheck size={15} /> {c.coSuccess}
                  </strong>
                  <div className="mono" style={{ marginTop: 6 }}>
                    {placed.order.id} · {formatUnits(BigInt(placed.order.amount))} tUSDrf
                  </div>
                  <div className="mono">tx {placed.lock.txHash.slice(0, 16)}…</div>
                </div>
                <button
                  type="button"
                  className="btn-crimson"
                  onClick={() => {
                    setCheckoutOpen(false);
                    onTrackOrder(placed.order.id);
                  }}
                >
                  {c.coTrack} <ArrowRight size={15} />
                </button>
              </div>
            ) : (
              <div className="drawer-body">
                <h4 className="section-label">{c.coSummary}</h4>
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
                  <li className="summary-total">
                    <span>{c.subtotal}</span>
                    <strong>{formatUnits(totalBase)} tUSDrf</strong>
                  </li>
                </ul>

                <h4 className="section-label">
                  <Timer size={13} /> {c.coDuration}
                </h4>
                <div className="radio-cards">
                  {(["standard-24h", "jury-90s"] as const).map((m) => (
                    <label key={m} className={`radio-card ${deadlineMode === m ? "selected" : ""}`}>
                      <input
                        type="radio"
                        name="deadline"
                        checked={deadlineMode === m}
                        onChange={() => setDeadlineMode(m)}
                      />
                      <span>{m === "jury-90s" ? c.coJury : c.coStd}</span>
                    </label>
                  ))}
                </div>
                {deadlineMode === "jury-90s" && <p className="fine-print">{c.coJuryHint}</p>}

                <div className={`zk-shield ${zkEnabled ? "on" : ""}`}>
                  <label className="switch-row">
                    <input type="checkbox" checked={zkEnabled} onChange={(e) => setZkEnabled(e.target.checked)} />
                    <span className="switch-ui" aria-hidden="true" />
                    <span className="switch-label">
                      <EyeOff size={14} /> {c.coZkTitle}
                    </span>
                  </label>
                  <p className="fine-print">{c.coZkDesc}</p>
                  {zkEnabled && (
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
                  )}
                  {zkFailure && (
                    <div className="result-banner err" style={{ marginTop: 10 }}>
                      <strong>{c.coZkFailed}:</strong> {zkFailure}
                      <div>
                        <button type="button" className="btn-outline" style={{ marginTop: 8 }} onClick={() => void placeOrder(false)}>
                          {c.coContinueWithoutZk}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="kv-table">
                  <div className="kv-line">
                    <span>{c.coWallet}</span>
                    <span className="mono">{cardano.wallet ? shortAddress(cardano.wallet.address) : "—"}</span>
                  </div>
                  <div className="kv-line">
                    <span>{c.coBalance}</span>
                    <span className="mono">{formatUnits(cardano.balances.tusdrf)} tUSDrf</span>
                  </div>
                  <div className="kv-line">
                    <span>{c.coSeller}</span>
                    <span className="mono">{cardano.sellerAddress ? shortAddress(cardano.sellerAddress) : "—"}</span>
                  </div>
                  <div className="kv-line">
                    <span>{c.coScript}</span>
                    <span className="mono">{cardano.backend ? shortAddress(cardano.backend.scriptAddress) : "—"}</span>
                  </div>
                </div>
                {cardano.selfSeller && <p className="fine-print warn">{c.coSelfSeller}</p>}

                {!cardano.wallet && (
                  <button type="button" className="btn-outline wide" onClick={() => void cardano.connect()}>
                    {cardano.backend?.mode === "preprod" ? c.connectLace : c.connectDemo}
                  </button>
                )}
                {insufficient && (
                  <div className="result-banner err">
                    {c.coInsufficient}{" "}
                    <button
                      type="button"
                      className="btn-outline"
                      disabled={cardano.busy !== null || !cardano.backend?.canMint}
                      onClick={() => void cardano.run("mint", (b) => b.mintTestUsdrf(toBaseUnits(500))).catch(() => undefined)}
                    >
                      {cardano.busy === "mint" ? c.minting : c.faucet}
                    </button>
                  </div>
                )}

                {busy && (
                  <ol className="progress-steps">
                    {STEPS.filter((s) => s !== "zk" || zkEnabled).map((s) => {
                      const idx = STEPS.indexOf(s);
                      const cur = STEPS.indexOf(step!);
                      const state = idx < cur ? "done" : idx === cur ? "active" : "todo";
                      const label = { zk: c.coStepZk, draft: c.coStepDraft, lock: c.coStepLock, record: c.coStepRecord }[s];
                      return (
                        <li key={s} className={`progress-step ${state}`}>
                          {state === "done" ? <Check size={13} /> : state === "active" ? <LoaderCircle size={13} className="spin" /> : <span className="dot" />}
                          {label}
                        </li>
                      );
                    })}
                  </ol>
                )}
                {(stepError || cardano.error) && !busy && (
                  <div className="result-banner err">{stepError ?? cardano.error}</div>
                )}

                <button
                  type="button"
                  className="btn-crimson"
                  disabled={busy || !cardano.wallet || insufficient || cart.length === 0 || !api}
                  onClick={() => void placeOrder(zkEnabled)}
                >
                  {busy ? <LoaderCircle size={16} className="spin" /> : <Lock size={16} />} {payLabel}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
