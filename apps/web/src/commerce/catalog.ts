// SPDX-License-Identifier: Apache-2.0

export type ProductIcon = "key" | "vault" | "router" | "node" | "tablet" | "cable";

export interface Product {
  readonly sku: string;
  readonly icon: ProductIcon;
  /** tUSDrf, whole units */
  readonly price: number;
  readonly featured?: boolean;
  readonly en: { name: string; category: string; description: string; specs: readonly string[] };
  readonly tr: { name: string; category: string; description: string; specs: readonly string[] };
}

/** Jury scenario: exactly 100 USDrf, first in the catalog. */
export const JURY_PRODUCT_SKU = "FARGO-HSK-ENT";

export const CATALOG: readonly Product[] = [
  {
    sku: JURY_PRODUCT_SKU,
    icon: "key",
    price: 100,
    featured: true,
    en: {
      name: "FARGO Hardware Security Key — Enterprise Edition",
      category: "Authentication · Jury Demo Product",
      description:
        "FIDO2 + Cardano CIP-30 signing key in a tamper-evident titanium shell. Paid through delivery-confirmed escrow: the seller only gets paid when you confirm receipt.",
      specs: ["FIDO2 / WebAuthn L3", "Secure element EAL6+", "USB-C + NFC"],
    },
    tr: {
      name: "FARGO Donanım Güvenlik Anahtarı — Kurumsal Sürüm",
      category: "Kimlik Doğrulama · Jüri Demo Ürünü",
      description:
        "Kurcalamaya dayanıklı titanyum gövdede FIDO2 + Cardano CIP-30 imza anahtarı. Teslimat onaylı escrow ile ödenir: satıcı, siz teslim aldığınızı onaylayınca ödeme alır.",
      specs: ["FIDO2 / WebAuthn L3", "EAL6+ güvenli eleman", "USB-C + NFC"],
    },
  },
  {
    sku: "FARGO-VAULT-CS",
    icon: "vault",
    price: 240,
    en: {
      name: "Cold Vault Hardware Wallet",
      category: "Self-Custody",
      description: "Air-gapped QR signer with a 2.8\" e-ink display and Shamir backup cards.",
      specs: ["Air-gapped QR", "Shamir 3-of-5", "E-ink display"],
    },
    tr: {
      name: "Cold Vault Donanım Cüzdanı",
      category: "Kendi Kendine Saklama",
      description: "2.8\" e-mürekkep ekranlı, Shamir yedek kartlı, ağdan izole QR imzalayıcı.",
      specs: ["İzole QR imza", "Shamir 3/5", "E-mürekkep ekran"],
    },
  },
  {
    sku: "FARGO-MESH-RT",
    icon: "router",
    price: 180,
    en: {
      name: "Privacy Mesh Router",
      category: "Network Privacy",
      description: "WireGuard-native Wi-Fi 7 router with per-device tracker blocking.",
      specs: ["Wi-Fi 7", "WireGuard", "DNS-over-HTTPS"],
    },
    tr: {
      name: "Gizlilik Mesh Router",
      category: "Ağ Gizliliği",
      description: "Cihaz bazlı izleyici engellemeli, WireGuard yerleşik Wi-Fi 7 router.",
      specs: ["Wi-Fi 7", "WireGuard", "DNS-over-HTTPS"],
    },
  },
  {
    sku: "FARGO-NODE-ARM",
    icon: "node",
    price: 320,
    en: {
      name: "Stake Pool Relay Node Kit",
      category: "Infrastructure",
      description: "Fanless ARM64 box pre-flashed for a Cardano relay with 2 TB NVMe.",
      specs: ["ARM64 8-core", "2 TB NVMe", "Fanless"],
    },
    tr: {
      name: "Stake Pool Relay Düğüm Kiti",
      category: "Altyapı",
      description: "Cardano relay için hazır kurulu, 2 TB NVMe'li fansız ARM64 kutu.",
      specs: ["ARM64 8 çekirdek", "2 TB NVMe", "Fansız"],
    },
  },
  {
    sku: "FARGO-SIGN-TAB",
    icon: "tablet",
    price: 450,
    en: {
      name: "Air-Gapped Signing Tablet",
      category: "Treasury Operations",
      description: "Hardened 10\" tablet for multi-sig treasury approvals, radios physically removed.",
      specs: ["No radios", "Multi-sig ready", "Secure boot"],
    },
    tr: {
      name: "İzole İmza Tableti",
      category: "Hazine Operasyonları",
      description: "Çoklu imza hazine onayları için güçlendirilmiş 10\" tablet; telsiz modülleri fiziksel olarak sökülmüş.",
      specs: ["Telsiz yok", "Çoklu imza", "Güvenli önyükleme"],
    },
  },
  {
    sku: "FARGO-FARADAY-C",
    icon: "cable",
    price: 25,
    en: {
      name: "Faraday Shielded USB-C Cable",
      category: "Accessories",
      description: "Data-blocking braided cable with an inline Faraday sleeve. 1 m.",
      specs: ["Data-block switch", "Braided", "1 m"],
    },
    tr: {
      name: "Faraday Korumalı USB-C Kablo",
      category: "Aksesuar",
      description: "Veri engelleme anahtarlı, Faraday kılıflı örgülü kablo. 1 m.",
      specs: ["Veri engelleme", "Örgülü", "1 m"],
    },
  },
];

export function findProduct(sku: string): Product | undefined {
  return CATALOG.find((p) => p.sku === sku);
}

export interface CartLine {
  readonly sku: string;
  readonly quantity: number;
}

export function cartTotal(lines: readonly CartLine[]): number {
  return lines.reduce((sum, l) => sum + (findProduct(l.sku)?.price ?? 0) * l.quantity, 0);
}
