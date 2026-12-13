// SPDX-License-Identifier: Apache-2.0

import {
  ESCROW_DEADLINE_MS,
  type LockVerification,
  TUSDRF_ASSET_NAME_HEX,
  cardanoscanAddressUrl,
  cardanoscanTxUrl,
  computeDeadline,
  formatUnits,
  paymentKeyHashOf,
  refundValidFrom,
  shortAddress,
  utf8ToHex,
} from "@fargo/cardano";
import type { ChainVerificationStatus, StoreOrder } from "@fargo/sdk";
import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import {
  ArrowRight,
  Braces,
  Check,
  CircleCheck,
  ExternalLink,
  EyeOff,
  FileText,
  Link2,
  LoaderCircle,
  Lock,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Timer,
  Truck,
  Undo2,
  Wallet,
  Webhook,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { Locale } from "../i18n";
import { Barcode, CodeCard, CountdownRing, SPRING, Segmented, Skeleton } from "../ui/primitives";
import type { UiCopy } from "../ui/uiCopy";
import { findProduct } from "./catalog";
import { type CommerceCopy, fmt } from "./copy";
import type { OrderApi, SignedEvent } from "./orderApi";
import type { CardanoActions, CardanoState } from "./useCardano";

type Role = "buyer" | "seller";

interface EscrowPanelProps {
  readonly locale: Locale;
  readonly c: CommerceCopy;
  readonly ui: UiCopy;
  readonly cardano: CardanoState & CardanoActions;
  readonly api: OrderApi | null;
  readonly orders: readonly StoreOrder[];
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  readonly onMutated: (order: StoreOrder, webhook?: SignedEvent) => void;
  readonly onRefresh: () => void;
  readonly webhooks: Readonly<Record<string, SignedEvent>>;
  readonly onGoShop?: () => void;
}

function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs]);
  return now;
}

function statusLabel(c: CommerceCopy, s: StoreOrder["status"]): string {
  return { draft: c.stDraft, locked: c.stLocked, shipped: c.stShipped, released: c.stReleased, refunded: c.stRefunded }[s];
}

function statusTag(s: StoreOrder["status"]): string {
  return { draft: "tag-witness", locked: "tag-verified", shipped: "tag-verified", released: "tag-settled", refunded: "tag-rejected" }[s];
}

function verificationLabel(c: CommerceCopy, v: ChainVerificationStatus): string {
  return { "on-chain": c.vOnChain, pending: c.vPending, "client-reported": c.vClient, "dry-run": c.vDry }[v];
}

function TxLink({ c, order, txHash }: { c: CommerceCopy; order: StoreOrder; txHash?: string }) {
  if (!txHash) return null;
  if (order.network === "preprod") {
    return (
      <a className="tx-link" href={cardanoscanTxUrl(txHash)} target="_blank" rel="noreferrer noopener">
        {txHash.slice(0, 10)}…{txHash.slice(-6)} <ExternalLink size={11} /> {c.cardanoscan}
      </a>
    );
  }
  return (
    <span className="tx-link dry">
      {txHash.slice(0, 10)}…{txHash.slice(-6)} · {c.txDry}
    </span>
  );
}

function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}:${String(sec).padStart(2, "0")}`;
}

type StepState = "done" | "active" | "todo" | "skipped" | "refunded";

const STEP_ICON: Record<string, ReactNode> = {
  draft: <FileText size={15} />,
  locked: <Lock size={15} />,
  shipped: <Truck size={15} />,
  final: <PackageCheck size={15} />,
};

function EscrowSkeleton() {
  return (
    <main className="escrow" aria-busy="true">
      <aside className="card order-list">
        <Skeleton width="60%" height={12} />
        <Skeleton width="90%" height={10} />
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} width="100%" height={58} />
        ))}
      </aside>
      <section className="order-detail">
        <div className="card">
          <Skeleton width="40%" height={20} />
          <div style={{ height: 18 }} />
          <Skeleton width="100%" height={70} />
        </div>
        <div className="action-grid">
          <Skeleton width="100%" height={150} />
          <Skeleton width="100%" height={150} />
        </div>
      </section>
    </main>
  );
}

export function EscrowPanel({
  locale,
  c,
  ui,
  cardano,
  api,
  orders,
  selectedId,
  onSelect,
  onMutated,
  onRefresh,
  webhooks,
  onGoShop,
}: EscrowPanelProps) {
  const [role, setRole] = useState<Role>("buyer");
  const [action, setAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, LockVerification>>({});
  const now = useNow();

  const order = orders.find((o) => o.id === selectedId) ?? orders[0] ?? null;
  const backend = cardano.backend;

  async function act(name: string, fn: () => Promise<void>) {
    setAction(name);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setAction(null);
    }
  }

  if (!api) return <EscrowSkeleton />;

  if (orders.length === 0 || !order) {
    return (
      <main className="escrow-empty card">
        <div className="empty-orb" aria-hidden="true">
          <PackageCheck size={30} strokeWidth={1.5} />
        </div>
        <h3>{ui.emptyTitle}</h3>
        <p>{c.epEmpty}</p>
        {onGoShop && (
          <button type="button" className="btn-primary" onClick={onGoShop}>
            <ShoppingBag size={15} /> {ui.emptyCta} <ArrowRight size={15} />
          </button>
        )}
      </main>
    );
  }

  const lockRef = order.lock ? { txHash: order.lock.txHash, outputIndex: order.lock.outputIndex } : null;
  const modeMismatch = backend !== null && backend.mode !== order.network;
  const isBuyerWallet = cardano.wallet?.address === order.buyerAddress;
  const refundAt = refundValidFrom(order.deadlinePosix);
  const refundOpen = now >= refundAt;
  const check = checks[order.id];
  const final = order.status === "released" || order.status === "refunded";

  async function lockDraft() {
    if (!api || !backend) return;
    const lock = await cardano.run("lock", (b) =>
      b.lockOrderPayment({
        orderId: order.id,
        sellerAddress: order.sellerAddress,
        amount: BigInt(order.amount),
        deadlinePosix: computeDeadline(order.deadlineMode),
        zkCommitmentHex: order.zk?.commitmentHex,
      }),
    );
    if (!lock) return;
    const res = await api.lock(order.id, {
      txHash: lock.txHash,
      outputIndex: lock.outputIndex,
      deadlinePosix: Number(lock.datum.deadlinePosix),
      scriptAddress: lock.scriptAddress,
    });
    onMutated(res.order, res.webhook);
  }

  async function verifyLock() {
    if (!api || !backend || !lockRef || !order.lock) return;
    const v = await backend.verifyEscrowLock(lockRef, { orderId: order.id, amount: BigInt(order.amount) });
    setChecks((prev) => ({ ...prev, [order.id]: v }));
    if (order.network === "preprod" && order.lock.verification !== "on-chain") {
      const res = await api.lock(order.id, {
        txHash: lockRef.txHash,
        outputIndex: lockRef.outputIndex,
        deadlinePosix: order.deadlinePosix,
        scriptAddress: order.lock.scriptAddress ?? backend.scriptAddress,
        clientVerification: v.verified ? "on-chain" : "pending",
      });
      onMutated(res.order, res.webhook);
    }
    if (!v.verified) throw new Error(`${v.status}: ${v.reason ?? ""}`);
  }

  async function ship() {
    if (!api) return;
    const res = await api.ship(order.id, {
      carrier: "FARGO Logistics",
      trackingCode: `FL-${order.id.slice(-4)}-${Math.floor(1000 + Math.random() * 8999)}`,
    });
    onMutated(res.order, res.webhook);
  }

  async function release() {
    if (!api || !lockRef) return;
    const tx = await cardano.run("release", (b) => b.releaseOrderPayment({ lock: lockRef, sellerAddress: order.sellerAddress }));
    if (!tx) return;
    const res = await api.release(order.id, tx.txHash);
    onMutated(res.order, res.webhook);
  }

  async function refund() {
    if (!api || !lockRef) return;
    const tx = await cardano.run("refund", (b) => b.refundOrderPayment({ lock: lockRef }));
    if (!tx) return;
    const res = await api.refund(order.id, tx.txHash);
    onMutated(res.order, res.webhook);
  }

  const steps: { key: string; label: string; state: StepState; tx?: string; sub?: string }[] = [
    { key: "draft", label: c.stDraft, state: "done", sub: new Date(order.createdAt).toLocaleTimeString(locale) },
    {
      key: "locked",
      label: c.stLocked,
      state: order.lock ? "done" : "active",
      tx: order.lock?.txHash,
      sub: order.lock ? verificationLabel(c, order.lock.verification) : undefined,
    },
    {
      key: "shipped",
      label: c.stShipped,
      state: order.shipment ? "done" : order.status === "refunded" ? "skipped" : order.status === "locked" ? "active" : "todo",
      sub: order.shipment ? `${order.shipment.carrier ?? ""} ${order.shipment.trackingCode ?? ""}`.trim() : undefined,
    },
    {
      key: "final",
      label: order.status === "refunded" ? c.stRefunded : c.stReleased,
      state: order.status === "refunded" ? "refunded" : order.status === "released" ? "done" : order.status === "shipped" ? "active" : "todo",
      tx: order.settlement?.txHash,
      sub: order.settlement ? verificationLabel(c, order.settlement.verification) : undefined,
    },
  ];
  const stepperTone = order.status === "refunded" ? "amber" : order.status === "released" ? "emerald" : "sapphire";

  const buyerActive = role === "buyer";
  const sellerActive = role === "seller";
  const disabledAll = action !== null || cardano.busy !== null || modeMismatch;
  const webhook = webhooks[order.id];

  let datum: Record<string, string> | null = null;
  try {
    datum = {
      buyer_pkh: paymentKeyHashOf(order.buyerAddress),
      seller_pkh: paymentKeyHashOf(order.sellerAddress),
      policy_id: backend?.tusdrfPolicyId ?? "—",
      asset_name: `${TUSDRF_ASSET_NAME_HEX} ("tUSDrf")`,
      amount: `${order.amount} (${formatUnits(BigInt(order.amount))} tUSDrf)`,
      order_id: `${utf8ToHex(order.id)} ("${order.id}")`,
      deadline_posix: `${order.deadlinePosix} (${new Date(order.deadlinePosix).toLocaleString(locale)})`,
      zk_commitment: order.zk?.commitmentHex ?? '#""',
    };
  } catch {
    datum = null;
  }

  const windowMs = ESCROW_DEADLINE_MS[order.deadlineMode];
  const remainingShare = (refundAt - now) / windowMs;
  const scriptAddress = order.lock?.scriptAddress ?? backend?.scriptAddress;
  const proofsText = JSON.stringify(
    {
      orderId: order.id,
      network: order.network,
      scriptAddress: scriptAddress ?? null,
      lockTx: order.lock?.txHash ?? null,
      settlementTx: order.settlement?.txHash ?? null,
    },
    null,
    2,
  );

  return (
    <main className="escrow">
      <aside className="card order-list">
        <div className="order-list-head">
          <span className="eyebrow">
            {ui.ordersHeading} · {orders.length}
          </span>
          <button type="button" className="icon-btn sm" aria-label={c.refresh} title={c.refresh} onClick={onRefresh}>
            <RefreshCw size={13} />
          </button>
        </div>
        <LayoutGroup id="orders">
          <ul className="order-items">
            <AnimatePresence initial={false}>
              {orders.map((o) => (
                <motion.li key={o.id} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING}>
                  <button type="button" className={`order-item ${o.id === order.id ? "active" : ""}`} onClick={() => onSelect(o.id)}>
                    {o.id === order.id && <motion.span layoutId="order-active" className="order-active-glow" transition={SPRING} />}
                    <div className="order-item-top">
                      <strong className="mono">{o.id}</strong>
                      <span className={`tag ${statusTag(o.status)}`}>{statusLabel(c, o.status)}</span>
                    </div>
                    <div className="order-item-meta">
                      <span className="mono">{formatUnits(BigInt(o.amount))} tUSDrf</span>
                      <span className={`net-mini ${o.network === "preprod" ? "live" : ""}`}>{o.network === "dry-run" ? "dry-run" : "preprod"}</span>
                      {o.zk && (
                        <span className="zk-chip">
                          <EyeOff size={11} /> ZK
                        </span>
                      )}
                    </div>
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        </LayoutGroup>
      </aside>

      <section className="order-detail">
        <div className="card detail-head">
          <div className="detail-top">
            <div className="detail-id">
              <span className={`eyebrow ${order.network === "preprod" ? "is-live" : ""}`}>
                {order.network === "preprod" ? "Cardano Preprod" : c.modeDryTitle}
              </span>
              <div className="order-title">
                <span className="order-id mono">{order.id}</span>
                <Barcode value={order.id} className="order-barcode" />
              </div>
              <span className="order-amount">
                {formatUnits(BigInt(order.amount))}
                <small>tUSDrf</small>
              </span>
              <p className="card-desc">{order.items.map((i) => `${i.quantity} × ${findProduct(i.sku)?.[locale].name ?? i.name}`).join(" · ")}</p>
            </div>
            <div className="role-switch">
              <span className="scenario-label">{c.roleLabel}</span>
              <Segmented
                id="role"
                ariaLabel={c.roleLabel}
                value={role}
                onChange={setRole}
                options={[
                  { value: "buyer", label: c.roleBuyer, icon: <Wallet size={13} /> },
                  { value: "seller", label: c.roleSeller, icon: <Truck size={13} /> },
                ]}
              />
            </div>
          </div>

          <ol className={`stepper tone-${stepperTone}`}>
            {steps.map((s, i) => {
              const next = steps[i + 1];
              const segFilled = next !== undefined && (s.state === "done" || s.state === "refunded") && next.state !== "todo";
              return (
                <li key={s.key} className={`step is-${s.state}`}>
                  {next && (
                    <span className="step-seg" aria-hidden="true">
                      <i className={segFilled ? "filled" : ""} />
                    </span>
                  )}
                  <motion.span
                    className="step-dot"
                    initial={false}
                    animate={{ scale: s.state === "active" ? 1.06 : 1 }}
                    transition={SPRING}
                  >
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.span
                        key={s.state}
                        className="step-dot-icon"
                        initial={{ scale: 0.4, opacity: 0, rotate: -40 }}
                        animate={{ scale: 1, opacity: 1, rotate: 0 }}
                        exit={{ scale: 0.4, opacity: 0 }}
                        transition={SPRING}
                      >
                        {s.state === "done" ? <Check size={15} strokeWidth={2.6} /> : s.state === "refunded" ? <Undo2 size={15} /> : STEP_ICON[s.key]}
                      </motion.span>
                    </AnimatePresence>
                  </motion.span>
                  <div className="step-text">
                    <span className="step-label">{s.label}</span>
                    {s.sub && <span className="step-sub">{s.sub}</span>}
                    <TxLink c={c} order={order} txHash={s.tx} />
                  </div>
                </li>
              );
            })}
          </ol>

          <AnimatePresence initial={false}>
            {order.zk && (
              <motion.div key="zk" className="zk-sealed" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                <EyeOff size={14} /> {c.zkSealed}: <span className="mono">{order.zk.commitmentHex.slice(0, 18)}…</span>
              </motion.div>
            )}
          </AnimatePresence>
          {modeMismatch && (
            <div className="result-banner err">{fmt(c.modeMismatch, { network: order.network === "preprod" ? "Cardano Preprod" : "Dry-Run" })}</div>
          )}
          {(actionError || cardano.error) && <div className="result-banner err">{actionError ?? cardano.error}</div>}
        </div>

        <div className="action-grid">
          <div className={`card action-card ${buyerActive ? "is-active" : "dimmed"}`}>
            <div className="action-head">
              <span className="action-icon buyer">
                <Wallet size={15} />
              </span>
              <span className="eyebrow">{c.buyerCard}</span>
            </div>
            {!buyerActive && <p className="fine-print">{fmt(c.roleHint, { role: c.roleBuyer })}</p>}
            {order.status === "draft" && (
              <button
                type="button"
                className="btn-primary wide"
                disabled={!buyerActive || disabledAll || !isBuyerWallet}
                onClick={() => void act("lock", lockDraft)}
              >
                {action === "lock" ? <LoaderCircle size={15} className="spin" /> : <Lock size={15} />} {c.actLock}
              </button>
            )}
            {(order.status === "locked" || order.status === "shipped") && (
              <>
                <button
                  type="button"
                  className="btn-emerald wide"
                  disabled={!buyerActive || disabledAll || order.status !== "shipped" || !isBuyerWallet}
                  onClick={() => void act("release", release)}
                >
                  {action === "release" ? <LoaderCircle size={15} className="spin" /> : <PackageCheck size={15} />} {c.actConfirm}
                </button>
                <div className={`countdown ${refundOpen ? "open" : ""}`}>
                  <CountdownRing remaining={remainingShare} open={refundOpen} label={formatCountdown(refundAt - now)} />
                  <div className="countdown-text">
                    <span className="countdown-k">
                      <Timer size={12} /> {ui.refundWindow} · {order.deadlineMode === "jury-90s" ? ui.fast : ui.slow}
                    </span>
                    <strong>{refundOpen ? c.refundReady : `${c.refundIn} ${formatCountdown(refundAt - now)}`}</strong>
                    <span className="countdown-bar" aria-hidden="true">
                      <i style={{ transform: `scaleX(${refundOpen ? 1 : Math.min(1, Math.max(0, 1 - remainingShare))})` }} />
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-ghost wide"
                  disabled={!buyerActive || disabledAll || !refundOpen || !isBuyerWallet}
                  onClick={() => void act("refund", refund)}
                >
                  {action === "refund" ? <LoaderCircle size={14} className="spin" /> : <Undo2 size={14} />} {c.actRefund}
                </button>
                {order.status === "locked" && <p className="fine-print">{c.waitingShip}</p>}
              </>
            )}
            {order.status === "released" && (
              <p className="done-note ok">
                <CircleCheck size={15} /> {c.doneReleased}
              </p>
            )}
            {order.status === "refunded" && (
              <p className="done-note warn">
                <Undo2 size={15} /> {c.doneRefunded}
              </p>
            )}
          </div>

          <div className={`card action-card ${sellerActive ? "is-active" : "dimmed"}`}>
            <div className="action-head">
              <span className="action-icon seller">
                <Truck size={15} />
              </span>
              <span className="eyebrow">{c.sellerCard}</span>
            </div>
            {!sellerActive && <p className="fine-print">{fmt(c.roleHint, { role: c.roleSeller })}</p>}
            {order.lock && !final && (
              <>
                <button type="button" className="btn-ghost wide" disabled={!sellerActive || disabledAll} onClick={() => void act("verify", verifyLock)}>
                  {action === "verify" ? <LoaderCircle size={14} className="spin" /> : <ShieldCheck size={14} />} {c.actVerify}
                </button>
                <AnimatePresence initial={false}>
                  {check && (
                    <motion.div
                      key={`${check.verified}`}
                      className={`verify-result ${check.verified ? "ok" : "err"}`}
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                    >
                      {check.verified ? (
                        <>
                          <CircleCheck size={14} /> {c.verifiedOk} · {formatUnits(check.lockedAmount ?? 0n)} tUSDrf
                        </>
                      ) : (
                        <>
                          {check.status} {check.reason ? `· ${check.reason}` : ""}
                        </>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
                {order.status === "locked" && (
                  <button
                    type="button"
                    className="btn-primary wide"
                    disabled={!sellerActive || disabledAll || !check?.verified}
                    onClick={() => void act("ship", ship)}
                  >
                    {action === "ship" ? <LoaderCircle size={15} className="spin" /> : <Truck size={15} />} {c.actShip}
                  </button>
                )}
                {order.status === "shipped" && <p className="fine-print">{c.waitingRelease}</p>}
              </>
            )}
            {order.status === "draft" && <p className="fine-print">{c.stDraft}</p>}
            {final && (
              <p className={`done-note ${order.status === "released" ? "ok" : "warn"}`}>
                {order.status === "released" ? <CircleCheck size={15} /> : <Undo2 size={15} />}
                {order.status === "released" ? c.doneReleased : c.doneRefunded}
              </p>
            )}
          </div>
        </div>

        <CodeCard
          className="proofs-card"
          title={ui.chainProofs}
          icon={<Link2 size={13} />}
          copyText={proofsText}
          copyLabel={ui.copy}
          copiedLabel={ui.copied}
          meta={
            order.lock ? (
              <span className={`tag ${order.lock.verification === "on-chain" ? "tag-settled" : "tag-witness"}`}>
                {verificationLabel(c, order.lock.verification)}
              </span>
            ) : undefined
          }
        >
          <dl className="proof-rows">
            <div className="proof-row">
              <dt>{ui.scriptAddr}</dt>
              <dd className="mono">
                {scriptAddress ? (
                  order.network === "preprod" ? (
                    <a className="tx-link" href={cardanoscanAddressUrl(scriptAddress)} target="_blank" rel="noreferrer noopener">
                      {shortAddress(scriptAddress, 16, 8)} <ExternalLink size={11} /> {c.cardanoscan}
                    </a>
                  ) : (
                    <span className="tx-link dry">{shortAddress(scriptAddress, 16, 8)}</span>
                  )
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div className="proof-row">
              <dt>{ui.lockTx}</dt>
              <dd className="mono">{order.lock ? <TxLink c={c} order={order} txHash={order.lock.txHash} /> : <span className="muted">{ui.noTxYet}</span>}</dd>
            </div>
            <div className="proof-row">
              <dt>{ui.settleTx}</dt>
              <dd className="mono">
                {order.settlement ? <TxLink c={c} order={order} txHash={order.settlement.txHash} /> : <span className="muted">{ui.noTxYet}</span>}
              </dd>
            </div>
            <div className="proof-row">
              <dt>{c.buyer}</dt>
              <dd className="mono">{shortAddress(order.buyerAddress)}</dd>
            </div>
            <div className="proof-row">
              <dt>{c.seller}</dt>
              <dd className="mono">{shortAddress(order.sellerAddress)}</dd>
            </div>
          </dl>
        </CodeCard>

        <div className="code-grid">
          <CodeCard
            title={c.datumTitle}
            icon={<Braces size={13} />}
            copyText={datum ? JSON.stringify(datum, null, 2) : undefined}
            copyLabel={ui.copy}
            copiedLabel={ui.copied}
          >
            {datum ? (
              <dl className="datum-table">
                {Object.entries(datum).map(([k, v]) => (
                  <div key={k} className="datum-row">
                    <dt className="mono">{k}</dt>
                    <dd className="mono">{v}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="fine-print">—</p>
            )}
          </CodeCard>
          <CodeCard
            title={c.webhookTitle}
            icon={<Webhook size={13} />}
            meta={<span className="tag tag-witness mono">HMAC-SHA256</span>}
            copyText={webhook ? `x-fargo-signature: ${webhook.signatureHeader}\n\n${JSON.stringify(webhook.payload, null, 2)}` : undefined}
            copyLabel={ui.copy}
            copiedLabel={ui.copied}
          >
            {webhook ? (
              <>
                <div className="mono webhook-sig">
                  <span className="webhook-sig-k">x-fargo-signature:</span> {webhook.signatureHeader}
                </div>
                <pre className="code-surface webhook-json">{JSON.stringify(webhook.payload, null, 2)}</pre>
              </>
            ) : (
              <p className="fine-print">—</p>
            )}
          </CodeCard>
        </div>
      </section>
    </main>
  );
}
