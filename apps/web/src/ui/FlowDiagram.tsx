// SPDX-License-Identifier: Apache-2.0
//
// Live protocol route: Lace Wallet → Aiken Escrow → ContractsLibrary Guard →
// Midnight ZK Shield, drawn as a shipping route with four stops. Parcels and
// stop states follow the tracked order's status (draft / locked / shipped /
// released / refunded) and the checkout step in progress.

import type { StoreOrder } from "@fargo/sdk";
import { AnimatePresence, motion } from "framer-motion";
import { Activity, Fingerprint, LockKeyhole, ShieldCheck, Wallet } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import type { CommerceCopy } from "../commerce/copy";
import { SPRING } from "./primitives";
import type { UiCopy } from "./uiCopy";

export type FlowStatus = "idle" | StoreOrder["status"];
/** Mirrors the Storefront checkout steps while a payment is being placed. */
export type FlowActivity = "zk" | "draft" | "lock" | "record" | null;

type Tone = "sapphire" | "emerald" | "violet" | "amber" | "neutral";
type NodeState = "idle" | "active" | "done" | "warn" | "off";
type NodeKey = "wallet" | "escrow" | "guard" | "zk";

interface NodeView {
  readonly state: NodeState;
  readonly tone: Tone;
  readonly chip: string;
}

interface LinkView {
  readonly mode: "off" | "idle" | "flow" | "done";
  readonly tone: Tone;
  readonly reverse?: boolean;
  readonly label?: string;
}

interface FlowView {
  readonly nodes: Record<NodeKey, NodeView>;
  readonly links: readonly [LinkView, LinkView, LinkView];
  readonly phase: string;
  readonly tone: Tone;
}

export interface FlowDiagramProps {
  readonly ui: UiCopy;
  readonly c: CommerceCopy;
  readonly status: FlowStatus;
  readonly activity: FlowActivity;
  /** The checkout in progress includes a Midnight proof */
  readonly activityZk: boolean;
  readonly orderId?: string;
  readonly amountLabel?: string;
  readonly zkSealed: boolean;
  readonly verified: boolean;
  readonly walletConnected: boolean;
}

/** Theme-aware: resolved from the day / night token set. */
const TONE_VAR: Record<Tone, string> = {
  sapphire: "var(--blue)",
  emerald: "var(--green)",
  violet: "var(--violet)",
  amber: "var(--orange)",
  neutral: "var(--ink-3)",
};

function deriveView(p: FlowDiagramProps): FlowView {
  const { ui, c } = p;
  const wallet: NodeView = p.walletConnected
    ? { state: "done", tone: "sapphire", chip: ui.wConnected }
    : { state: "idle", tone: "neutral", chip: ui.wNotConnected };
  const zkOff: NodeView = { state: "off", tone: "violet", chip: ui.zNone };
  const zkSealed: NodeView = { state: "done", tone: "violet", chip: ui.zSealed };

  if (p.activity === "zk") {
    return {
      nodes: {
        wallet,
        escrow: { state: "idle", tone: "neutral", chip: ui.eIdle },
        guard: { state: "idle", tone: "neutral", chip: ui.gIdle },
        zk: { state: "active", tone: "violet", chip: ui.zProving },
      },
      links: [
        { mode: "idle", tone: "neutral" },
        { mode: "idle", tone: "neutral" },
        { mode: "flow", tone: "violet", reverse: true },
      ],
      phase: ui.phaseProving,
      tone: "violet",
    };
  }

  if (p.activity) {
    const stepLabel = { draft: c.coStepDraft, lock: c.coStepLock, record: c.coStepRecord }[p.activity];
    return {
      nodes: {
        wallet: { state: "active", tone: "sapphire", chip: ui.wSigning },
        escrow: { state: "active", tone: "sapphire", chip: stepLabel },
        guard: { state: "idle", tone: "neutral", chip: ui.gIdle },
        zk: p.activityZk ? zkSealed : { state: "idle", tone: "neutral", chip: ui.zOptional },
      },
      links: [
        { mode: "flow", tone: "sapphire" },
        { mode: "idle", tone: "neutral" },
        p.activityZk ? { mode: "done", tone: "violet" } : { mode: "idle", tone: "neutral" },
      ],
      phase: ui.phaseSigning,
      tone: "sapphire",
    };
  }

  const zkLink: LinkView = p.zkSealed ? { mode: "done", tone: "violet" } : { mode: "off", tone: "neutral" };
  const zkNode = p.zkSealed ? zkSealed : zkOff;

  switch (p.status) {
    case "draft":
      return {
        nodes: {
          wallet,
          escrow: { state: "idle", tone: "sapphire", chip: c.stDraft },
          guard: { state: "idle", tone: "neutral", chip: ui.gIdle },
          zk: zkNode,
        },
        links: [{ mode: "idle", tone: "sapphire" }, { mode: "idle", tone: "neutral" }, zkLink],
        phase: ui.phaseDraft,
        tone: "sapphire",
      };
    case "locked":
    case "shipped":
      return {
        nodes: {
          wallet,
          escrow: {
            state: "active",
            tone: "sapphire",
            chip: p.status === "shipped" ? c.stShipped : p.verified ? c.verifiedOk : c.stLocked,
          },
          guard: { state: "active", tone: "emerald", chip: ui.gReading },
          zk: zkNode,
        },
        links: [
          { mode: "done", tone: "sapphire", label: p.amountLabel },
          { mode: "flow", tone: "emerald" },
          zkLink,
        ],
        phase: p.status === "shipped" ? ui.phaseShipped : ui.phaseLocked,
        tone: "sapphire",
      };
    case "released":
      return {
        nodes: {
          wallet: { state: "done", tone: "emerald", chip: `${ui.wPaid} ${p.amountLabel ?? ""}`.trim() },
          escrow: { state: "done", tone: "emerald", chip: c.stReleased },
          guard: { state: "done", tone: "emerald", chip: ui.gPassed },
          zk: zkNode,
        },
        links: [
          { mode: "done", tone: "emerald", label: p.amountLabel },
          { mode: "done", tone: "emerald" },
          zkLink,
        ],
        phase: ui.phaseReleased,
        tone: "emerald",
      };
    case "refunded":
      return {
        nodes: {
          wallet: { state: "warn", tone: "amber", chip: ui.wRefunded },
          escrow: { state: "warn", tone: "amber", chip: c.stRefunded },
          guard: { state: "idle", tone: "neutral", chip: ui.gBypass },
          zk: zkNode,
        },
        links: [
          { mode: "flow", tone: "amber", reverse: true, label: p.amountLabel },
          { mode: "off", tone: "neutral" },
          zkLink,
        ],
        phase: ui.phaseRefunded,
        tone: "amber",
      };
    default:
      return {
        nodes: {
          wallet,
          escrow: { state: "idle", tone: "neutral", chip: ui.eIdle },
          guard: { state: "idle", tone: "neutral", chip: ui.gIdle },
          zk: { state: "idle", tone: "neutral", chip: ui.zOptional },
        },
        links: [
          { mode: "idle", tone: "neutral" },
          { mode: "idle", tone: "neutral" },
          { mode: "idle", tone: "neutral" },
        ],
        phase: ui.phaseIdle,
        tone: "neutral",
      };
  }
}

const NODE_META: Record<NodeKey, { icon: ReactNode; base: Tone }> = {
  wallet: { icon: <Wallet size={22} strokeWidth={1.6} />, base: "sapphire" },
  escrow: { icon: <LockKeyhole size={22} strokeWidth={1.6} />, base: "sapphire" },
  guard: { icon: <ShieldCheck size={22} strokeWidth={1.6} />, base: "emerald" },
  zk: { icon: <Fingerprint size={22} strokeWidth={1.6} />, base: "violet" },
};

function FlowNode({
  k,
  n,
  view,
  title,
  short,
  sub,
}: {
  readonly k: NodeKey;
  readonly n: number;
  readonly view: NodeView;
  readonly title: string;
  readonly short: string;
  readonly sub: string;
}) {
  const tone = view.tone === "neutral" ? NODE_META[k].base : view.tone;
  return (
    <motion.div
      className={`flow-node is-${view.state}`}
      style={{ "--tone": TONE_VAR[tone] } as CSSProperties}
      animate={{ y: view.state === "active" ? -2 : 0 }}
      transition={SPRING}
    >
      <span className="flow-num mono" aria-hidden="true">
        STOP 0{n}
      </span>
      <div className="flow-ring">
        <span className="flow-ring-spin" />
        <span className="flow-ring-core">{NODE_META[k].icon}</span>
      </div>
      <div className="flow-node-text">
        <div className="flow-node-title">
          <span className="flow-full">{title}</span>
          <span className="flow-short">{short}</span>
        </div>
        <div className="flow-node-sub mono">{sub}</div>
      </div>
      <div className="flow-chip-slot">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={view.chip}
            className="flow-chip"
            initial={{ opacity: 0, y: 6, filter: "blur(3px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -6, filter: "blur(3px)" }}
            transition={{ duration: 0.22 }}
          >
            {view.chip}
          </motion.span>
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

function FlowLink({ view }: { readonly view: LinkView }) {
  return (
    <div
      className={`flow-link is-${view.mode} ${view.reverse ? "is-reverse" : ""}`}
      style={{ "--tone": TONE_VAR[view.tone] } as CSSProperties}
      aria-hidden="true"
    >
      <span className="flow-link-track" />
      <span className="flow-link-fill" />
      <span className="flow-packet" />
      <span className="flow-packet" />
      <span className="flow-packet" />
      <AnimatePresence>
        {view.label && (
          <motion.span
            key={view.label}
            className="flow-link-label mono"
            initial={{ opacity: 0, y: 4, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={SPRING}
          >
            {view.label}
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

export function FlowDiagram(props: FlowDiagramProps) {
  const { ui, c, status, orderId } = props;
  const view = deriveView(props);
  const sweepKey = `${orderId ?? "none"}:${status}:${props.activity ?? ""}`;

  const statusText =
    status === "idle"
      ? null
      : { draft: c.stDraft, locked: c.stLocked, shipped: c.stShipped, released: c.stReleased, refunded: c.stRefunded }[status];

  return (
    <div className="flow-card" style={{ "--tone": TONE_VAR[view.tone] } as CSSProperties}>
      <AnimatePresence>
        <motion.span
          key={sweepKey}
          className="flow-sweep"
          initial={{ x: "-60%", opacity: 0 }}
          animate={{ x: "160%", opacity: [0, 0.9, 0] }}
          transition={{ duration: 1.5, ease: "easeInOut" }}
          aria-hidden="true"
        />
      </AnimatePresence>

      <div className="flow-head">
        <span className="eyebrow">
          <span className="live-dot" /> {ui.heroEyebrow}
        </span>
        <AnimatePresence mode="wait" initial={false}>
          {orderId && statusText ? (
            <motion.span
              key={`${orderId}-${status}`}
              className="flow-tracking"
              initial={{ opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -8 }}
            >
              <span className="flow-tracking-label">{ui.tracking}</span>
              <span className="mono">{orderId}</span>
              <span className="flow-tracking-status">{statusText}</span>
            </motion.span>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="flow-row">
        <FlowNode k="wallet" n={1} view={view.nodes.wallet} title={ui.nodeWallet} short={ui.nodeWalletShort} sub={ui.nodeWalletSub} />
        <FlowLink view={view.links[0]} />
        <FlowNode k="escrow" n={2} view={view.nodes.escrow} title={ui.nodeEscrow} short={ui.nodeEscrowShort} sub={ui.nodeEscrowSub} />
        <FlowLink view={view.links[1]} />
        <FlowNode k="guard" n={3} view={view.nodes.guard} title={ui.nodeGuard} short={ui.nodeGuardShort} sub={ui.nodeGuardSub} />
        <FlowLink view={view.links[2]} />
        <FlowNode k="zk" n={4} view={view.nodes.zk} title={ui.nodeZk} short={ui.nodeZkShort} sub={ui.nodeZkSub} />
      </div>

      <div className="flow-phase" aria-live="polite">
        <Activity size={14} />
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={view.phase}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -5 }}
            transition={{ duration: 0.2 }}
          >
            {view.phase}
          </motion.span>
        </AnimatePresence>
      </div>
    </div>
  );
}
