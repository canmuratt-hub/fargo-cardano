// SPDX-License-Identifier: Apache-2.0
//
// Minimal inline-SVG product illustrations (no external images: strict CSP).

import type { ProductIcon } from "../commerce/catalog";
import { useSafeId } from "./primitives";

/** Accent per product, tuned to sit on its coloured plate (see .shop-visual[data-icon]). */
export const PRODUCT_ACCENT: Record<ProductIcon, string> = {
  key: "#d8f74a",
  vault: "#17b26a",
  router: "#7b5cff",
  node: "#2537ff",
  tablet: "#d8f74a",
  cable: "#ff6a1a",
};

// 9×9 QR-like pattern for the Cold Vault e-ink screen (1 = dark module)
const QR = [
  "111010111",
  "101001101",
  "111011111",
  "000110000",
  "110101011",
  "001011100",
  "111000101",
  "101011010",
  "111010111",
];

function Shapes({ icon, id, accent }: { readonly icon: ProductIcon; readonly id: string; readonly accent: string }) {
  const body = `url(#${id}b)`;
  const metal = `url(#${id}m)`;
  const edge = "rgba(255,255,255,0.16)";

  switch (icon) {
    case "key":
      return (
        <>
          <rect x="38" y="56" width="156" height="50" rx="24" fill={body} stroke={edge} />
          <rect x="50" y="61" width="132" height="8" rx="4" fill="#ffffff" opacity="0.06" />
          <circle cx="64" cy="81" r="9.5" fill="#06080d" stroke={edge} />
          <rect x="192" y="70" width="28" height="22" rx="7" fill={metal} />
          <rect x="199" y="77" width="15" height="8" rx="3" fill="#0a0e16" />
          <circle className="art-pulse" cx="128" cy="81" r="19" fill={accent} opacity="0.16" />
          <circle cx="128" cy="81" r="13" fill="#0a1120" stroke={accent} strokeWidth="1.6" />
          <path
            d="M122 84 a6 6 0 0 1 12 0 M119.5 81 a8.5 8.5 0 0 1 17 0 M125 87 a3 3 0 0 1 6 0"
            fill="none"
            stroke={accent}
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <circle className="art-blink" cx="168" cy="81" r="2.6" fill={accent} />
          <rect x="88" y="94" width="22" height="3" rx="1.5" fill="#f5c76b" opacity="0.75" />
        </>
      );
    case "vault":
      return (
        <>
          <rect x="74" y="40" width="100" height="78" rx="8" fill="#0d1a17" stroke={accent} strokeOpacity="0.35" transform="rotate(-9 124 79)" />
          <rect x="62" y="30" width="116" height="100" rx="18" fill={body} stroke={edge} />
          <rect x="74" y="42" width="92" height="58" rx="7" fill="#cfd8e3" />
          <g transform="translate(97 47)">
            {QR.flatMap((row, y) =>
              [...row].map((bit, x) =>
                bit === "1" ? <rect key={`${x}-${y}`} x={x * 5.2} y={y * 5.2} width="4.6" height="4.6" rx="0.6" fill="#111827" /> : null,
              ),
            )}
          </g>
          <rect className="art-scan" x="74" y="42" width="92" height="5" fill={accent} opacity="0.35" />
          <circle cx="104" cy="114" r="5.5" fill="#0a0f18" stroke={edge} />
          <circle cx="136" cy="114" r="5.5" fill="#0a0f18" stroke={accent} strokeOpacity="0.8" />
        </>
      );
    case "router":
      return (
        <>
          <g stroke="#8793a6" strokeWidth="5" strokeLinecap="round">
            <line x1="82" y1="88" x2="70" y2="38" />
            <line x1="120" y1="88" x2="120" y2="30" />
            <line x1="158" y1="88" x2="170" y2="38" />
          </g>
          <g className="art-signal" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round">
            <path d="M108 26 a14 14 0 0 1 24 0" />
            <path d="M100 18 a24 24 0 0 1 40 0" opacity="0.6" />
            <path d="M92 10 a34 34 0 0 1 56 0" opacity="0.3" />
          </g>
          <rect x="46" y="84" width="148" height="40" rx="14" fill={body} stroke={edge} />
          <rect x="58" y="89" width="124" height="6" rx="3" fill="#ffffff" opacity="0.05" />
          {[0, 1, 2, 3, 4].map((i) => (
            <circle key={i} className={i < 3 ? "art-blink" : undefined} style={{ animationDelay: `${i * 0.3}s` }} cx={74 + i * 14} cy="108" r="2.6" fill={i < 3 ? accent : "#3a4456"} />
          ))}
          <rect x="146" y="103" width="34" height="10" rx="3" fill="#0a0f18" stroke={edge} />
        </>
      );
    case "node":
      return (
        <>
          <rect x="56" y="38" width="128" height="88" rx="14" fill={body} stroke={edge} />
          <g stroke="#ffffff" strokeOpacity="0.09" strokeWidth="3" strokeLinecap="round">
            {Array.from({ length: 11 }, (_, i) => (
              <line key={i} x1={72 + i * 9.6} y1="48" x2={72 + i * 9.6} y2="78" />
            ))}
          </g>
          <rect x="68" y="88" width="104" height="26" rx="7" fill="#090d15" stroke={edge} />
          <rect x="76" y="96" width="42" height="10" rx="3" fill={accent} opacity="0.22" />
          <text x="97" y="104" textAnchor="middle" fontSize="7" fontFamily="IBM Plex Mono, monospace" fill={accent}>
            NVMe 2TB
          </text>
          {[0, 1, 2].map((i) => (
            <circle key={i} className="art-blink" style={{ animationDelay: `${i * 0.45}s` }} cx={140 + i * 10} cy="101" r="2.6" fill={i === 2 ? "#10b981" : accent} />
          ))}
        </>
      );
    case "tablet":
      return (
        <>
          <rect x="46" y="32" width="148" height="98" rx="14" fill={body} stroke={edge} />
          <rect x="56" y="42" width="128" height="78" rx="7" fill="#080b12" stroke="#ffffff" strokeOpacity="0.06" />
          <text x="66" y="56" fontSize="7" fontFamily="IBM Plex Mono, monospace" fill="#7d879a">
            MULTISIG 2/3
          </text>
          {[0, 1, 2].map((i) => (
            <g key={i} transform={`translate(66 ${64 + i * 17})`}>
              <rect width="108" height="12" rx="4" fill="#ffffff" opacity="0.04" />
              <rect x="20" y="4.5" width={i === 2 ? 40 : 60} height="3" rx="1.5" fill="#3a4456" />
              <circle cx="7" cy="6" r="4.2" fill={i < 2 ? accent : "transparent"} stroke={accent} strokeWidth="1.2" />
              {i < 2 && <path d="M5 6 l1.6 1.6 l3 -3" fill="none" stroke="#0a0f18" strokeWidth="1.4" strokeLinecap="round" />}
              {i === 2 && <circle className="art-blink" cx="100" cy="6" r="2" fill={accent} />}
            </g>
          ))}
          <circle cx="120" cy="125" r="2" fill="#3a4456" />
        </>
      );
    case "cable":
      return (
        <>
          <defs>
            <pattern id={`${id}h`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="5" height="5" fill="#2b1f08" />
              <line x1="0" y1="0" x2="0" y2="5" stroke={accent} strokeWidth="1.6" />
            </pattern>
          </defs>
          <path d="M44 102 C 78 102, 78 56, 120 56 S 162 102, 196 102" fill="none" stroke="#0a0e16" strokeWidth="10" strokeLinecap="round" />
          <path d="M44 102 C 78 102, 78 56, 120 56 S 162 102, 196 102" fill="none" stroke="#3a4456" strokeWidth="7" strokeLinecap="round" />
          <path
            d="M44 102 C 78 102, 78 56, 120 56 S 162 102, 196 102"
            pathLength={100}
            fill="none"
            stroke={`url(#${id}h)`}
            strokeWidth="14"
            strokeDasharray="0 36 28 100"
          />
          <rect x="16" y="93" width="30" height="18" rx="6" fill={metal} />
          <rect x="8" y="98" width="10" height="8" rx="2.5" fill="#9aa6b8" />
          <rect x="194" y="93" width="30" height="18" rx="6" fill={metal} />
          <rect x="222" y="98" width="10" height="8" rx="2.5" fill="#9aa6b8" />
          <circle className="art-blink" cx="31" cy="102" r="2.2" fill={accent} />
        </>
      );
  }
}

export function ProductArt({ icon, className = "" }: { readonly icon: ProductIcon; readonly className?: string }) {
  const id = useSafeId("art");
  const accent = PRODUCT_ACCENT[icon];
  return (
    <svg className={`product-art art-${icon} ${className}`} viewBox="0 0 240 160" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#34343b" />
          <stop offset="1" stopColor="#141417" />
        </linearGradient>
        <linearGradient id={`${id}m`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#b7c1d1" />
          <stop offset="1" stopColor="#4b5566" />
        </linearGradient>
        <radialGradient id={`${id}g`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor={accent} stopOpacity="0.32" />
          <stop offset="1" stopColor={accent} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}s`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#000000" stopOpacity="0.55" />
          <stop offset="1" stopColor="#000000" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse className="art-glow" cx="120" cy="80" rx="100" ry="64" fill={`url(#${id}g)`} />
      <ellipse cx="120" cy="140" rx="88" ry="9" fill={`url(#${id}s)`} />
      <g className="art-float">
        <Shapes icon={icon} id={id} accent={accent} />
      </g>
    </svg>
  );
}
