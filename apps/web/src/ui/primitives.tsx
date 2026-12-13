// SPDX-License-Identifier: Apache-2.0
//
// Small presentation primitives shared by every section: sliding segmented
// control, animated counters, copyable code cards, countdown ring, ZK seal.

import { AnimatePresence, animate, motion, useReducedMotion } from "framer-motion";
import { Check, Copy, Fingerprint } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

export const SPRING = { type: "spring", stiffness: 420, damping: 34, mass: 0.8 } as const;
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/** A DOM-safe unique id (React ids contain characters that break url(#…)). */
export function useSafeId(prefix = "f"): string {
  return `${prefix}${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
}

// ---------------------------------------------------------------------------
// Segmented control with a sliding (layoutId) pill
// ---------------------------------------------------------------------------

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly icon?: ReactNode;
  readonly badge?: ReactNode;
}

export function Segmented<T extends string>({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  size = "md",
  className = "",
}: {
  readonly id: string;
  readonly value: T;
  readonly options: readonly SegmentOption<T>[];
  readonly onChange: (v: T) => void;
  readonly ariaLabel: string;
  readonly size?: "sm" | "md";
  readonly className?: string;
}) {
  return (
    <div className={`seg seg-${size} ${className}`} role="group" aria-label={ariaLabel}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            className={`seg-btn ${active ? "active" : ""}`}
            aria-pressed={active}
            onClick={() => onChange(o.value)}
          >
            {active && <motion.span layoutId={`seg-pill-${id}`} className="seg-pill" transition={SPRING} />}
            <span className="seg-label">
              {o.icon}
              {o.label}
              {o.badge}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Animated number (count-up between values)
// ---------------------------------------------------------------------------

export function AnimatedNumber({
  value,
  format = (n: number) => Math.round(n).toLocaleString("en-US"),
  duration = 0.9,
}: {
  readonly value: number;
  readonly format?: (n: number) => string;
  readonly duration?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  const formatRef = useRef(format);
  formatRef.current = format;
  const reduce = useReducedMotion();
  // Rendered once; later frames are written imperatively so React never fights the tween.
  const [initial] = useState(() => format(value));

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (reduce || shown.current === value) {
      shown.current = value;
      node.textContent = formatRef.current(value);
      return;
    }
    const controls = animate(shown.current, value, {
      duration,
      ease: EASE_OUT,
      onUpdate: (v) => {
        shown.current = v;
        node.textContent = formatRef.current(v);
      },
    });
    return () => controls.stop();
  }, [value, duration, reduce]);

  return (
    <span ref={ref} className="tabular">
      {initial}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Copy button + code card
// ---------------------------------------------------------------------------

export function CopyButton({ text, label, copiedLabel }: { readonly text: string; readonly label: string; readonly copiedLabel: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setDone(false), 1600);
    } catch {
      // clipboard unavailable (permissions / insecure context)
    }
  }

  return (
    <button type="button" className={`copy-btn ${done ? "done" : ""}`} onClick={() => void copy()}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={done ? "ok" : "copy"}
          className="copy-btn-inner"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.14 }}
        >
          {done ? <Check size={12} /> : <Copy size={12} />}
          {done ? copiedLabel : label}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

export function CodeCard({
  title,
  icon,
  meta,
  copyText,
  copyLabel,
  copiedLabel,
  children,
  className = "",
}: {
  readonly title: ReactNode;
  readonly icon?: ReactNode;
  readonly meta?: ReactNode;
  readonly copyText?: string;
  readonly copyLabel: string;
  readonly copiedLabel: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <section className={`code-card ${className}`}>
      <header className="code-card-head">
        <span className="code-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="code-card-title">
          {icon}
          {title}
        </span>
        {meta}
        {copyText !== undefined && <CopyButton text={copyText} label={copyLabel} copiedLabel={copiedLabel} />}
      </header>
      <div className="code-card-body">{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Countdown ring
// ---------------------------------------------------------------------------

export function CountdownRing({
  remaining,
  label,
  open,
}: {
  /** Remaining share of the window, 0…1 */
  readonly remaining: number;
  readonly label: string;
  readonly open: boolean;
}) {
  const r = 30;
  const circumference = 2 * Math.PI * r;
  const fill = open ? 1 : Math.min(1, Math.max(0, remaining));
  return (
    <div className={`ring ${open ? "is-open" : fill < 0.2 ? "is-low" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 72 72">
        <circle className="ring-track" cx="36" cy="36" r={r} />
        <circle
          className="ring-bar"
          cx="36"
          cy="36"
          r={r}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - fill)}
          transform="rotate(-90 36 36)"
        />
      </svg>
      <span className="ring-center mono">{open ? <Check size={18} /> : label}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Midnight ZK seal preview (decorative; the real commitment is computed on sign)
// ---------------------------------------------------------------------------

const HEX = "0123456789abcdef";

function previewDigest(input: string): string {
  // FNV-1a, expanded to 256 bits — a stable visual fingerprint, not a commitment.
  let out = "";
  for (let round = 0; round < 8; round += 1) {
    let h = 0x811c9dc5 ^ (round * 0x9e3779b1);
    const s = `${round}:${input}`;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    out += (h >>> 0).toString(16).padStart(8, "0");
  }
  return out;
}

export function ZkSealPreview({ seed, label, note }: { readonly seed: string; readonly label: string; readonly note: string }) {
  const id = useSafeId("seal");
  const reduce = useReducedMotion();
  const target = previewDigest(seed);
  const [display, setDisplay] = useState(target);

  useEffect(() => {
    if (reduce) {
      setDisplay(target);
      return;
    }
    let tick = 0;
    const t = window.setInterval(() => {
      tick += 1;
      const settled = Math.floor((tick / 14) * target.length);
      let next = target.slice(0, settled);
      for (let i = settled; i < target.length; i += 1) next += HEX[Math.floor(Math.random() * 16)];
      setDisplay(next);
      if (settled >= target.length) window.clearInterval(t);
    }, 55);
    return () => window.clearInterval(t);
  }, [target, reduce]);

  return (
    <div className="zk-seal">
      <div className="zk-seal-emblem" aria-hidden="true">
        <svg viewBox="0 0 120 120">
          <defs>
            <path id={`${id}c`} d="M60 60 m-46 0 a46 46 0 1 1 92 0 a46 46 0 1 1 -92 0" />
            <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#c9bcff" />
              <stop offset="1" stopColor="#8f99ff" />
            </linearGradient>
          </defs>
          <circle cx="60" cy="60" r="56" className="zk-seal-outer" stroke={`url(#${id}g)`} />
          <g className="zk-seal-spin">
            <text className="zk-seal-text">
              <textPath href={`#${id}c`}>MIDNIGHT · FARGO.COMPACT · ZK COMMITMENT · CIP-20 674 ·</textPath>
            </text>
          </g>
          <g className="zk-seal-ticks">
            {Array.from({ length: 36 }, (_, i) => (
              <line key={i} x1="60" y1="20" x2="60" y2={i % 3 === 0 ? 25 : 23} transform={`rotate(${i * 10} 60 60)`} />
            ))}
          </g>
          <path
            className="zk-seal-hex"
            d="M60 33 L83.4 46.5 V73.5 L60 87 L36.6 73.5 V46.5 Z"
            stroke={`url(#${id}g)`}
          />
        </svg>
        <span className="zk-seal-icon">
          <Fingerprint size={26} strokeWidth={1.6} />
        </span>
      </div>
      <div className="zk-seal-data">
        <span className="zk-seal-label">{label}</span>
        <code className="zk-seal-hexout mono">
          0x{display.slice(0, 32)}
          <br />
          {"  "}
          {display.slice(32)}
        </code>
        <span className="zk-seal-note">{note}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Brand mark: a shipping-tag "F" with the escrow seal in the corner
// ---------------------------------------------------------------------------

export function BrandMark({ size = 38 }: { readonly size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <path d="M4 2 H36 a2 2 0 0 1 2 2 V30 L30 38 H4 a2 2 0 0 1 -2 -2 V4 a2 2 0 0 1 2 -2 Z" className="brand-mark-tag" />
      <path d="M12 10 H28 V15 H17.5 V18.5 H26 V23.5 H17.5 V31 H12 Z" className="brand-mark-f" />
      <path d="M30 38 V32 a2 2 0 0 1 2 -2 H38 Z" className="brand-mark-seal" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Split-word reveal for display headlines (masks each word, slides it up)
// ---------------------------------------------------------------------------

export interface RevealSegment {
  readonly text: string;
  readonly className?: string;
}

/**
 * English loanwords keep English casing inside Turkish uppercase text: with
 * lang="tr", CSS uppercases "i" to "İ" (STABLECOİN, MİDNİGHT). Wrapping these
 * words in lang="en" keeps the Turkish words around them correctly dotted.
 */
const LOANWORDS = /^(stablecoin|escrow|midnight|cardano|lace|contracts|settings|commitment|script|aiken|lucid|shield|wallet|guard|compact|webhook)/i;

/** One wrapping span, so flex parents (eyebrows, marquee items) see a single item. */
export function LoanText({ text }: { readonly text: string }) {
  return (
    <span>
      {text.split(/(\s+)/).map((part, i) =>
        LOANWORDS.test(part) ? (
          <span key={i} lang="en">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </span>
  );
}

export function SplitReveal({
  segments,
  delay = 0,
  stagger = 0.05,
}: {
  readonly segments: readonly RevealSegment[];
  readonly delay?: number;
  readonly stagger?: number;
}) {
  let index = 0;
  return (
    <>
      {segments.flatMap((seg, si) =>
        seg.text
          .split(/\s+/)
          .filter(Boolean)
          .map((word, wi) => {
            const i = index++;
            return (
              <span key={`${si}-${wi}-${word}`} className="word-wrap">
                <span className={`word ${seg.className ?? ""}`} lang={LOANWORDS.test(word) ? "en" : undefined}>
                  <motion.span
                    className="word-inner"
                    initial={{ y: "108%" }}
                    animate={{ y: "0%" }}
                    transition={{ duration: 0.95, ease: EASE_OUT, delay: delay + i * stagger }}
                  >
                    {word}
                  </motion.span>
                </span>{" "}
              </span>
            );
          }),
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Deterministic barcode (decorative manifest detail, derived from an id)
// ---------------------------------------------------------------------------

export function Barcode({ value, className = "" }: { readonly value: string; readonly className?: string }) {
  const bars: { x: number; w: number }[] = [];
  let h = 0x811c9dc5;
  let x = 0;
  const seed = `${value}|fargo`;
  for (let i = 0; i < 54; i += 1) {
    h ^= seed.charCodeAt(i % seed.length) + i;
    h = Math.imul(h, 0x01000193) >>> 0;
    const w = 1 + (h % 3);
    if (i % 2 === 0) bars.push({ x, w });
    x += w + (i % 2 === 0 ? 0 : 0.6);
  }
  return (
    <svg className={`barcode ${className}`} viewBox={`0 0 ${x.toFixed(1)} 24`} preserveAspectRatio="none" aria-hidden="true">
      {bars.map((b) => (
        <rect key={b.x} x={b.x} y="0" width={b.w} height="24" />
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Section head: outline index numeral + eyebrow + display title
// ---------------------------------------------------------------------------

export function StageHead({
  index,
  eyebrow,
  title,
  sub,
  aside,
}: {
  readonly index: string;
  readonly eyebrow: ReactNode;
  readonly title: ReactNode;
  readonly sub?: ReactNode;
  readonly aside?: ReactNode;
}) {
  return (
    <header className="stage-head">
      <span className="stage-index" aria-hidden="true">
        {index}
      </span>
      <div className="stage-head-copy">
        <span className="eyebrow">{typeof eyebrow === "string" ? <LoanText text={eyebrow} /> : eyebrow}</span>
        <h2 className="section-title">{typeof title === "string" ? <LoanText text={title} /> : title}</h2>
        {sub && <p className="section-sub">{sub}</p>}
      </div>
      {aside && <div className="stage-head-aside">{aside}</div>}
    </header>
  );
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

export function Skeleton({ width, height = 14, round = false }: { readonly width: number | string; readonly height?: number; readonly round?: boolean }) {
  return <span className={`skeleton ${round ? "round" : ""}`} style={{ width, height }} aria-hidden="true" />;
}
