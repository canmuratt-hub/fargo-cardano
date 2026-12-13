import {
  type ComplianceCertificate,
  FargoCommerceClient,
  type DualLedgerSnapshot,
  type FargoVerificationOutcome,
  type KycTierLevel,
  type SignedFargoWebhook,
  createSignedFargoWebhook,
  deriveSecretKeyFromSeed,
} from "@fargo/sdk";
import {
  ArrowRight,
  Award,
  Building2,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  EyeOff,
  FileCheck2,
  KeyRound,
  Laptop,
  Lock,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Wallet,
  X,
} from "lucide-react";
import { motion } from "framer-motion";
import { useState } from "react";
import { type Locale, UI_COPY } from "./i18n";
import { AnimatedNumber, SPRING } from "./ui/primitives";

type ActiveTab = "storefront" | "checkout" | "policies" | "sdk";
type SdkPlatform = "shopify" | "woocommerce" | "erp-rest";
type PresetId =
  | "marketplace-laptop"
  | "factory-textile"
  | "b2b-valid"
  | "retail-valid"
  | "credit-fail"
  | "bank-tamper";
type WalletStateKey =
  | "walletDefault"
  | "walletLaceConnected"
  | "walletLocalProver"
  | "walletVerified";

interface MerchantAccount {
  readonly slug: string;
  readonly displayName: string;
  readonly displayNameTr: string;
  readonly secretSeed: string;
  readonly minAge: number;
  readonly requiredKycTier: KycTierLevel;
  readonly minCreditLimit: number;
  readonly sampleItemEn: string;
  readonly sampleItemTr: string;
  readonly sampleTermsEn: string;
  readonly sampleTermsTr: string;
}

const DEFAULT_MERCHANTS: readonly MerchantAccount[] = [
  {
    slug: "trendpazar-shopping-credit",
    displayName: "TrendPazar Marketplace (Shopping Credit)",
    displayNameTr: "TrendPazar Pazaryeri (Alışveriş Kredisi)",
    secretSeed: "merchant:trendpazar-shopping-credit-v1",
    minAge: 18,
    requiredKycTier: 1,
    minCreditLimit: 2_000,
    sampleItemEn: 'Order #TP-904 — 16" ProBook Laptop (Installment Checkout)',
    sampleItemTr:
      'Sipariş #TP-904 — 16" Dizüstü Bilgisayar (Alışveriş Kredisi ile)',
    sampleTermsEn:
      "Buy-Now-Pay-Later Credit · Min Age 18+ · Verified ID (Tier 1) · $2,000 Credit Floor",
    sampleTermsTr:
      "Şimdi Al Sonra Öde · En Az 18 Yaş · e-Devlet Bireysel Kimlik (Seviye 1) · Min. $2,000 Limit",
  },
  {
    slug: "bursa-textile-mill",
    displayName: "Bursa Organized Textile Mill (60-Day Open Account)",
    displayNameTr: "Bursa Organize Kumaş Fabrikası (60 Gün Açık Hesap)",
    secretSeed: "merchant:bursa-textile-mill-v1",
    minAge: 21,
    requiredKycTier: 2,
    minCreditLimit: 50_000,
    sampleItemEn: "Lot #BT-612 — Wholesale Combed Cotton Fabric (12 Tons)",
    sampleItemTr: "Parti #BT-612 — Toptan Penye Kumaş Sevkiyatı (12 Ton)",
    sampleTermsEn:
      "60-Day Post-Dated Check / Open Account · Corporate KYB (Tier 2) · $50,000 Bank Guarantee",
    sampleTermsTr:
      "60 Gün Vadeli Çek / Açık Hesap · Vergi Levhalı Şirket (Seviye 2) · $50,000 Banka Teminatı",
  },
  {
    slug: "anatolia-b2b-supply",
    displayName: "Anatolia Industrial Supply Co.",
    displayNameTr: "Anatolia Sanayi Tedarik A.Ş.",
    secretSeed: "merchant:anatolia-b2b-supply-v1",
    minAge: 21,
    requiredKycTier: 2,
    minCreditLimit: 50_000,
    sampleItemEn: "Batch #408 — Precision CNC Titanium Fasteners (400 Units)",
    sampleItemTr:
      "Parti #408 — Hassas CNC Titanyum Bağlantı Parçası (400 Adet)",
    sampleTermsEn: "Net-30 Enterprise Trade Credit · KYB Tier 2 Required",
    sampleTermsTr: "30 Gün Vadeli Kurumsal Ticari Alım · KYB Seviye 2 Şartlı",
  },
  {
    slug: "aura-regulated-retail",
    displayName: "Aura Reserve & Regulated Goods",
    displayNameTr: "Aura Özel & Yaş Sınırlı Ürünler",
    secretSeed: "merchant:aura-regulated-retail-v1",
    minAge: 21,
    requiredKycTier: 1,
    minCreditLimit: 1_000,
    sampleItemEn: "Collector Cellar Allocation — Vintage Reserve Case",
    sampleItemTr: "Özel Koleksiyon Ürün Paketi — Yaş Sınırlı Satış",
    sampleTermsEn: "Direct Retail Checkout · Statutory Age 21+ & KYC Tier 1",
    sampleTermsTr: "Bireysel Perakende Ödeme · Yasal Yaş 21+ & KYC Seviye 1",
  },
];

function shortHex(hex?: string): string {
  if (!hex) return "—";
  return `0x${hex.slice(0, 8)}…${hex.slice(-6)}`;
}

export function createSeededClient(): FargoCommerceClient {
  const client = new FargoCommerceClient();

  for (const m of DEFAULT_MERCHANTS) {
    client.registerOrUpdatePolicy({
      merchantSecretKey: deriveSecretKeyFromSeed(m.secretSeed),
      merchantSlug: m.slug,
      displayName: m.displayName,
      minAge: m.minAge,
      requiredKycTier: m.requiredKycTier,
      minCreditLimit: m.minCreditLimit,
    });
  }

  client.verifyCheckoutOrder({
    buyerSecretKey: deriveSecretKeyFromSeed("buyer:garment-workshop-bursa"),
    merchantSlug: "bursa-textile-mill",
    orderNumber: "FAB-2026-1040",
    buyerAge: 38,
    kycTier: 2,
    creditLimit: 120_000,
    orderAmount: 60_000,
  });

  return client;
}

interface StorefrontModalState {
  readonly mode: "retail" | "b2b";
  readonly step: "ready" | "approved";
  readonly outcome?: FargoVerificationOutcome;
}

export interface MidnightLabProps {
  /** Shared with the Cardano store checkout (ZK shield) so its attestations appear here */
  readonly client: FargoCommerceClient;
  readonly locale: Locale;
  /** Replaces the shared client with a freshly seeded one and returns it */
  readonly onResetClient: () => FargoCommerceClient;
}

export function MidnightLab({ client, locale, onResetClient }: MidnightLabProps) {
  const [ramWipedNotice, setRamWipedNotice] = useState<boolean>(false);
  const t = UI_COPY[locale];

  const [ledgerView, setLedgerView] = useState<DualLedgerSnapshot>(() =>
    client.inspectDualLedger(),
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>("checkout");
  const [sdkPlatform, setSdkPlatform] = useState<SdkPlatform>("shopify");
  const [copiedSnippet, setCopiedSnippet] = useState<boolean>(false);
  const [walletStateKey, setWalletStateKey] =
    useState<WalletStateKey>("walletDefault");

  // Storefront Popup & Certificate Modals
  const [popupState, setPopupState] = useState<StorefrontModalState | null>(
    null,
  );
  const [activeCertificate, setActiveCertificate] =
    useState<ComplianceCertificate | null>(null);

  // Checkout Witness Form State
  const [merchantSlug, setMerchantSlug] = useState<string>(
    "trendpazar-shopping-credit",
  );
  const [orderNumber, setOrderNumber] = useState<string>("TP-2026-3091");
  const [buyerSeed, setBuyerSeed] = useState<string>("buyer:verified-shopper");
  const [buyerAge, setBuyerAge] = useState<number>(24);
  const [kycTier, setKycTier] = useState<KycTierLevel>(1);
  const [creditLimit, setCreditLimit] = useState<number>(3_500);
  const [bankSealedLimit, setBankSealedLimit] = useState<number | null>(null);
  const [orderAmount, setOrderAmount] = useState<number>(1_500);
  const [lastOutcome, setLastOutcome] =
    useState<FargoVerificationOutcome | null>(null);
  const [lastWebhook, setLastWebhook] = useState<SignedFargoWebhook | null>(
    null,
  );
  const [showWebhookModal, setShowWebhookModal] = useState<boolean>(false);

  // Merchant Policy Console State
  const [newMerchantSlug, setNewMerchantSlug] = useState<string>(
    "kayseri-furniture-export",
  );
  const [newMerchantName, setNewMerchantName] = useState<string>(
    "Kayseri Wholesale Furniture Hub",
  );
  const [newMerchantSeed, setNewMerchantSeed] = useState<string>(
    "merchant:kayseri-furniture-v1",
  );
  const [newMinAge, setNewMinAge] = useState<number>(21);
  const [newKycTier, setNewKycTier] = useState<KycTierLevel>(2);
  const [newMinCredit, setNewMinCredit] = useState<number>(30_000);
  const [lastPublishedSlug, setLastPublishedSlug] = useState<string | null>(
    null,
  );
  const [merchantSeedsBySlug, setMerchantSeedsBySlug] = useState<
    Record<string, string>
  >(() =>
    Object.fromEntries(DEFAULT_MERCHANTS.map((m) => [m.slug, m.secretSeed])),
  );

  const selectedPolicy = ledgerView.policies.find(
    (p) => p.merchantSlug === merchantSlug,
  );
  const merchantMeta = DEFAULT_MERCHANTS.find((m) => m.slug === merchantSlug);

  function getMerchantLabel(slug: string, fallbackName: string): string {
    const found = DEFAULT_MERCHANTS.find((m) => m.slug === slug);
    if (!found) return fallbackName;
    return locale === "tr" ? found.displayNameTr : found.displayName;
  }

  function refreshLedger(): void {
    setLedgerView(client.inspectDualLedger());
  }

  async function handleConnectLace(): Promise<void> {
    const anyWin = window as unknown as {
      midnight?: { mnLace?: { enable?: () => Promise<unknown> } };
    };
    if (anyWin.midnight?.mnLace?.enable) {
      try {
        await anyWin.midnight.mnLace.enable();
        setWalletStateKey("walletLaceConnected");
        return;
      } catch {
        setWalletStateKey("walletLocalProver");
        return;
      }
    }
    setWalletStateKey("walletVerified");
  }

  function applyPreset(preset: PresetId) {
    setActiveTab("checkout");
    setShowWebhookModal(false);
    setBankSealedLimit(null);
    const suffix = Math.floor(1000 + Math.random() * 8999);
    if (preset === "marketplace-laptop") {
      setMerchantSlug("trendpazar-shopping-credit");
      setOrderNumber(`TP-2026-${suffix}`);
      setBuyerSeed("buyer:verified-shopper");
      setBuyerAge(24);
      setKycTier(1);
      setCreditLimit(3_500);
      setOrderAmount(1_500);
    } else if (preset === "factory-textile") {
      setMerchantSlug("bursa-textile-mill");
      setOrderNumber(`FAB-2026-${suffix}`);
      setBuyerSeed("buyer:textile-workshop-tr");
      setBuyerAge(38);
      setKycTier(2);
      setCreditLimit(120_000);
      setOrderAmount(60_000);
    } else if (preset === "b2b-valid") {
      setMerchantSlug("anatolia-b2b-supply");
      setOrderNumber(`PO-2026-${suffix}`);
      setBuyerSeed("buyer:bosporus-trade-corp");
      setBuyerAge(34);
      setKycTier(2);
      setCreditLimit(240_000);
      setOrderAmount(72_000);
    } else if (preset === "retail-valid") {
      setMerchantSlug("aura-regulated-retail");
      setOrderNumber(`ORD-2026-${suffix}`);
      setBuyerSeed("buyer:istanbul-private-client");
      setBuyerAge(28);
      setKycTier(1);
      setCreditLimit(12_000);
      setOrderAmount(1_450);
    } else if (preset === "credit-fail") {
      setMerchantSlug("bursa-textile-mill");
      setOrderNumber(`PO-DECLINE-${suffix}`);
      setBuyerSeed("buyer:under-limit-account");
      setBuyerAge(29);
      setKycTier(2);
      setCreditLimit(40_000);
      setOrderAmount(95_000);
    } else {
      // Bank Seal Fraud / Tamper Simulation!
      setMerchantSlug("bursa-textile-mill");
      setOrderNumber(`FAB-FRAUD-${suffix}`);
      setBuyerSeed("buyer:tampering-attempt");
      setBuyerAge(33);
      setKycTier(2);
      setCreditLimit(100_000); // Buyer falsely claims $100k
      setBankSealedLimit(30_000); // Official Bank seal is only $30k!
      setOrderAmount(60_000);
    }
  }

  function handleOpenStorefrontPopup(mode: "retail" | "b2b"): void {
    setPopupState({ mode, step: "ready" });
  }

  function handleApproveStorefrontPopup(): void {
    if (!popupState) return;
    const suffix = Math.floor(1000 + Math.random() * 8999);
    const outcome =
      popupState.mode === "retail"
        ? client.verifyCheckoutOrder({
            buyerSecretKey: deriveSecretKeyFromSeed("buyer:storefront-shopper"),
            merchantSlug: "trendpazar-shopping-credit",
            orderNumber: `TP-LIVE-${suffix}`,
            buyerAge: 26,
            kycTier: 1,
            creditLimit: 4_500,
            orderAmount: 1_500,
          })
        : client.verifyCheckoutOrder({
            buyerSecretKey: deriveSecretKeyFromSeed("buyer:storefront-mill"),
            merchantSlug: "bursa-textile-mill",
            orderNumber: `FAB-LIVE-${suffix}`,
            buyerAge: 41,
            kycTier: 2,
            creditLimit: 150_000,
            orderAmount: 60_000,
          });

    setLastOutcome(outcome);
    refreshLedger();
    setPopupState({ ...popupState, step: "approved", outcome });
  }

  function openCertificateForOrder(targetOrderNum: string): void {
    const cert = client.generateComplianceCertificate(targetOrderNum);
    if (cert) {
      setActiveCertificate(cert);
    }
  }

  function handleDownloadCertificateJson(cert: ComplianceCertificate): void {
    const blob = new Blob([JSON.stringify(cert, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${cert.certificateId}-${cert.orderNumber}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleVerifyOrder(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const outcome = client.verifyCheckoutOrder({
      buyerSecretKey: deriveSecretKeyFromSeed(buyerSeed),
      merchantSlug,
      orderNumber,
      buyerAge,
      kycTier,
      creditLimit,
      bankSealedCreditLimit: bankSealedLimit ?? undefined,
      orderAmount,
    });
    setLastOutcome(outcome);
    refreshLedger();

    if (
      outcome.verified &&
      outcome.commitmentHex &&
      outcome.nullifierHex &&
      outcome.buyerPseudonymHex
    ) {
      const signed = await createSignedFargoWebhook(
        {
          eventId: `evt_${outcome.orderIdHex.slice(0, 14)}`,
          eventType: "fargo.order.verified",
          issuedAt: new Date().toISOString(),
          merchantSlug,
          orderNumber: outcome.orderNumber,
          midnightProof: {
            contractAddress: String(client.contractAddress),
            commitmentHex: outcome.commitmentHex,
            nullifierHex: outcome.nullifierHex,
            buyerPseudonymHex: outcome.buyerPseudonymHex,
          },
          redactedComplianceSummary: {
            ageRequirementMet: true,
            kycTierRequirementMet: true,
            creditSolvencyMet: true,
            rawPiiDisclosed: false,
          },
        },
        "whsec_fargo_enterprise_2026",
      );
      setLastWebhook(signed);

      const nextNum = Math.floor(1000 + Math.random() * 8999);
      const prefix = merchantSlug.startsWith("trendpazar")
        ? "TP"
        : merchantSlug.startsWith("bursa")
          ? "FAB"
          : merchantSlug.includes("b2b")
            ? "PO"
            : "ORD";
      setOrderNumber(`${prefix}-2026-${nextNum}`);
    } else {
      setLastWebhook(null);
      setShowWebhookModal(false);
    }
  }

  function handleSettleOrder(targetOrderNumber: string, slug: string): void {
    const seed = merchantSeedsBySlug[slug];
    if (!seed) return;
    client.settleOrder({
      merchantSecretKey: deriveSecretKeyFromSeed(seed),
      orderNumber: targetOrderNumber,
    });
    refreshLedger();
  }

  function handleRegisterPolicy(e: React.FormEvent): void {
    e.preventDefault();
    const cleanSlug = newMerchantSlug.trim().toLowerCase().replace(/\s+/g, "-");
    if (!cleanSlug) return;

    client.registerOrUpdatePolicy({
      merchantSecretKey: deriveSecretKeyFromSeed(newMerchantSeed),
      merchantSlug: cleanSlug,
      displayName: newMerchantName.trim() || cleanSlug,
      minAge: newMinAge,
      requiredKycTier: newKycTier,
      minCreditLimit: newMinCredit,
    });

    setMerchantSeedsBySlug((prev) => ({
      ...prev,
      [cleanSlug]: newMerchantSeed,
    }));
    setMerchantSlug(cleanSlug);
    setLastPublishedSlug(cleanSlug);
    refreshLedger();
  }

  async function handleCopyCode(): Promise<void> {
    const text = client.generatePluginSnippet(merchantSlug, sdkPlatform);
    await navigator.clipboard.writeText(text);
    setCopiedSnippet(true);
    setTimeout(() => setCopiedSnippet(false), 1800);
  }

  function handleWipeEphemeralRam(): void {
    const freshClient = onResetClient();
    setLedgerView(freshClient.inspectDualLedger());
    setLastOutcome(null);
    setLastWebhook(null);
    setShowWebhookModal(false);
    setPopupState(null);
    setActiveCertificate(null);
    setBankSealedLimit(null);
    setRamWipedNotice(true);
    setTimeout(() => setRamWipedNotice(false), 2000);
  }

  return (
    <div className="lab-shell">
      {/* Midnight ZK Lab sub-header (the global brand bar lives in App.tsx) */}
      <header className="lab-header">
        <div>
          <span className="brand-edition">{t.editionBadge}</span>
          <p className="brand-tagline">{t.tagline}</p>
        </div>
        <button
          type="button"
          className="runtime-btn"
          onClick={handleConnectLace}
        >
          <span className="status-indicator" />
          <Wallet size={14} />
          {t[walletStateKey]}
        </button>
      </header>

      {/* Ledger Summary Strip */}
      <section className="metrics-strip">
        <div className="metric-cell">
          <div className="metric-label">{t.metricMerchantsLabel}</div>
          <div className="metric-value">
            <AnimatedNumber value={ledgerView.totalMerchants} />
          </div>
          <div className="metric-sub">{t.metricMerchantsSub}</div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">{t.metricVerifiedLabel}</div>
          <div className="metric-value">
            <AnimatedNumber value={ledgerView.totalVerifiedOrders} />
          </div>
          <div className="metric-sub">{t.metricVerifiedSub}</div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">{t.metricSettledLabel}</div>
          <div className="metric-value">
            <AnimatedNumber value={ledgerView.totalSettledOrders} />
          </div>
          <div className="metric-sub">{t.metricSettledSub}</div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">{t.metricNullifiersLabel}</div>
          <div className="metric-value">
            <AnimatedNumber value={ledgerView.totalCredentialsIssued} /> /{" "}
            <AnimatedNumber value={ledgerView.activeNullifierCount} />
          </div>
          <div className="metric-sub">
            {t.metricNullifiersSubPrefix} {shortHex(ledgerView.contractAddress)}
          </div>
        </div>
      </section>

      {/* Navigation & Quick Presets */}
      <div className="toolbar-row">
        <nav className="nav-tabs" aria-label="Workspace Sections">
          <button
            type="button"
            className={`nav-tab ${activeTab === "storefront" ? "active" : ""}`}
            onClick={() => setActiveTab("storefront")}
          >
            {activeTab === "storefront" && <motion.span layoutId="lab-tab-pill" className="nav-tab-pill" transition={SPRING} />}
            <span className="nav-tab-inner">
              <ShoppingBag size={15} /> {t.tabStorefront}
            </span>
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === "checkout" ? "active" : ""}`}
            onClick={() => setActiveTab("checkout")}
          >
            {activeTab === "checkout" && <motion.span layoutId="lab-tab-pill" className="nav-tab-pill" transition={SPRING} />}
            <span className="nav-tab-inner">
              <ShieldCheck size={15} /> {t.tabCheckout}
            </span>
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === "policies" ? "active" : ""}`}
            onClick={() => setActiveTab("policies")}
          >
            {activeTab === "policies" && <motion.span layoutId="lab-tab-pill" className="nav-tab-pill" transition={SPRING} />}
            <span className="nav-tab-inner">
              <SlidersHorizontal size={15} /> {t.tabPolicies}
            </span>
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === "sdk" ? "active" : ""}`}
            onClick={() => setActiveTab("sdk")}
          >
            {activeTab === "sdk" && <motion.span layoutId="lab-tab-pill" className="nav-tab-pill" transition={SPRING} />}
            <span className="nav-tab-inner">
              <Code2 size={15} /> {t.tabSdk}
            </span>
          </button>
        </nav>

        {activeTab === "checkout" && (
          <div className="scenario-group">
            <span className="scenario-label">{t.presetsLabel}</span>
            <button
              type="button"
              className="scenario-chip"
              onClick={() => applyPreset("marketplace-laptop")}
            >
              {t.presetMarketplace}
            </button>
            <button
              type="button"
              className="scenario-chip"
              onClick={() => applyPreset("factory-textile")}
            >
              {t.presetFactory}
            </button>
            <button
              type="button"
              className="scenario-chip"
              onClick={() => applyPreset("b2b-valid")}
            >
              {t.presetB2B}
            </button>
            <button
              type="button"
              className="scenario-chip"
              onClick={() => applyPreset("retail-valid")}
            >
              {t.presetRetail}
            </button>
            <button
              type="button"
              className="scenario-chip danger-chip"
              onClick={() => applyPreset("credit-fail")}
            >
              {t.presetDecline}
            </button>
            <button
              type="button"
              className="scenario-chip danger-chip"
              onClick={() => applyPreset("bank-tamper")}
            >
              {t.presetTamper}
            </button>
          </div>
        )}
      </div>

      {/* TAB 0: LIVE STOREFRONT EXPERIENCE (3D-Secure / iyzico Popup Showcase) */}
      {activeTab === "storefront" && (
        <main className="storefront-grid">
          {/* Card A: Retail Laptop Checkout */}
          <section className="product-card">
            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 12,
                }}
              >
                <span className="eyebrow">{t.sfRetailEyebrow}</span>
                <span className="tag tag-witness">
                  <Laptop size={12} /> {t.sfRetailStore}
                </span>
              </div>
              <h2 className="card-title" style={{ fontSize: "1.25rem" }}>
                {t.sfRetailTitle}
              </h2>
              <p className="card-desc" style={{ marginTop: 8 }}>
                {t.sfRetailDesc}
              </p>
            </div>

            <div>
              <div className="product-price-box">
                <div>
                  <div className="metric-label">{t.sfRetailPriceLabel}</div>
                  <div
                    style={{
                      fontSize: "0.77rem",
                      color: "var(--crimson)",
                      fontWeight: 600,
                      marginTop: 4,
                    }}
                  >
                    {t.sfRetailRuleBadge}
                  </div>
                </div>
                <div className="product-price-val">$1,500</div>
              </div>

              <button
                type="button"
                className="btn-crimson"
                onClick={() => handleOpenStorefrontPopup("retail")}
              >
                <Lock size={16} />
                {t.sfRetailPayBtn}
                <ArrowRight size={16} />
              </button>
            </div>
          </section>

          {/* Card B: B2B Textile Factory Checkout */}
          <section className="product-card">
            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 12,
                }}
              >
                <span className="eyebrow">{t.sfB2bEyebrow}</span>
                <span className="tag tag-witness">
                  <Building2 size={12} /> {t.sfB2bStore}
                </span>
              </div>
              <h2 className="card-title" style={{ fontSize: "1.25rem" }}>
                {t.sfB2bTitle}
              </h2>
              <p className="card-desc" style={{ marginTop: 8 }}>
                {t.sfB2bDesc}
              </p>
            </div>

            <div>
              <div className="product-price-box">
                <div>
                  <div className="metric-label">{t.sfB2bPriceLabel}</div>
                  <div
                    style={{
                      fontSize: "0.77rem",
                      color: "var(--crimson)",
                      fontWeight: 600,
                      marginTop: 4,
                    }}
                  >
                    {t.sfB2bRuleBadge}
                  </div>
                </div>
                <div className="product-price-val">$60,000</div>
              </div>

              <button
                type="button"
                className="btn-crimson"
                onClick={() => handleOpenStorefrontPopup("b2b")}
              >
                <ShieldCheck size={16} />
                {t.sfB2bPayBtn}
                <ArrowRight size={16} />
              </button>
            </div>
          </section>
        </main>
      )}

      {/* TAB 1: Live Checkout + Dual-Ledger Audit */}
      {activeTab === "checkout" && (
        <main className="workspace-grid">
          {/* Left Column: Buyer Checkout Module */}
          <section className="card">
            <div className="card-head">
              <div>
                <div className="eyebrow">{t.buyerEyebrow}</div>
                <h2 className="card-title">{t.buyerTitle}</h2>
                <p className="card-desc">{t.buyerDesc}</p>
              </div>
              <span className="tag tag-witness">
                <EyeOff size={12} /> {t.localWitnessTag}
              </span>
            </div>

            <div className="invoice-preview">
              <div>
                <div className="invoice-item-title">
                  {merchantMeta
                    ? locale === "tr"
                      ? merchantMeta.sampleItemTr
                      : merchantMeta.sampleItemEn
                    : t.defaultSampleItem}
                </div>
                <div className="invoice-item-meta">
                  {merchantMeta
                    ? locale === "tr"
                      ? merchantMeta.sampleTermsTr
                      : merchantMeta.sampleTermsEn
                    : t.defaultSampleTerms}
                </div>
              </div>
              <Building2 size={20} className="invoice-icon" />
            </div>

            <form onSubmit={handleVerifyOrder}>
              <div className="form-grid">
                <div className="field full">
                  <label htmlFor="merchant-select">{t.merchantSelectLabel}</label>
                  <select
                    id="merchant-select"
                    value={merchantSlug}
                    onChange={(e) => {
                      setMerchantSlug(e.target.value);
                      setBankSealedLimit(null);
                    }}
                  >
                    {ledgerView.policies.map((pol) => (
                      <option key={pol.merchantSlug} value={pol.merchantSlug}>
                        {getMerchantLabel(pol.merchantSlug, pol.displayName)} (
                        {pol.active
                          ? t.activePolicySuffix
                          : t.pausedPolicySuffix}
                        )
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="order-number">{t.orderRefLabel}</label>
                  <input
                    id="order-number"
                    value={orderNumber}
                    onChange={(e) => setOrderNumber(e.target.value)}
                    required
                  />
                </div>

                <div className="field">
                  <label htmlFor="buyer-seed">
                    {t.buyerSeedLabel}
                    <span className="mono" style={{ color: "var(--ochre)" }}>
                      {t.privateWord}
                    </span>
                  </label>
                  <input
                    id="buyer-seed"
                    value={buyerSeed}
                    onChange={(e) => setBuyerSeed(e.target.value)}
                    required
                  />
                </div>
              </div>

              {selectedPolicy && (
                <div className="policy-bar">
                  <span>
                    <strong>{t.requiredPolicyTitle}</strong>
                  </span>
                  <span>
                    {t.agePrefix} {selectedPolicy.minAge}+
                  </span>
                  <span>
                    {t.tierPrefix} {selectedPolicy.requiredKycTier}
                  </span>
                  <span>
                    {t.creditFloorPrefix} $
                    {Number(selectedPolicy.minCreditLimit).toLocaleString()}
                  </span>
                </div>
              )}

              {bankSealedLimit !== null && (
                <div className="tamper-banner">{t.tamperWarningBanner}</div>
              )}

              <div className="witness-vault">
                <div className="witness-vault-head">
                  <span>{t.vaultHeader}</span>
                  <KeyRound size={14} />
                </div>

                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="buyer-age">
                      {t.verifiedAgeLabel}
                      <span className="mono">Uint&lt;16&gt;</span>
                    </label>
                    <input
                      id="buyer-age"
                      type="number"
                      min={1}
                      max={120}
                      value={buyerAge}
                      onChange={(e) => setBuyerAge(Number(e.target.value))}
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="kyc-tier">
                      {t.kycCredentialLabel}
                      <span className="mono">Uint&lt;8&gt;</span>
                    </label>
                    <select
                      id="kyc-tier"
                      value={kycTier}
                      onChange={(e) =>
                        setKycTier(Number(e.target.value) as KycTierLevel)
                      }
                    >
                      <option value={0}>{t.tier0Option}</option>
                      <option value={1}>{t.tier1Option}</option>
                      <option value={2}>{t.tier2Option}</option>
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor="credit-limit">
                      {t.approvedCreditLabel}
                      <span className="mono">Uint&lt;64&gt;</span>
                    </label>
                    <input
                      id="credit-limit"
                      type="number"
                      min={0}
                      step={500}
                      value={creditLimit}
                      onChange={(e) => setCreditLimit(Number(e.target.value))}
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="order-amount">
                      {t.invoiceTotalLabel}
                      <span className="mono">Uint&lt;64&gt;</span>
                    </label>
                    <input
                      id="order-amount"
                      type="number"
                      min={0}
                      step={100}
                      value={orderAmount}
                      onChange={(e) => setOrderAmount(Number(e.target.value))}
                    />
                  </div>
                </div>
              </div>

              <button type="submit" className="btn-crimson">
                <Lock size={16} />
                {t.verifyBtn}
                <ArrowRight size={16} />
              </button>
            </form>
          </section>

          {/* Right Column: Merchant & Public Ledger Inspector */}
          <section className="card">
            <div className="card-head">
              <div>
                <div className="eyebrow">{t.merchantEyebrow}</div>
                <h2 className="card-title">{t.merchantTitle}</h2>
                <p className="card-desc">{t.merchantDesc}</p>
              </div>
              {lastWebhook && (
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => setShowWebhookModal((v) => !v)}
                >
                  {showWebhookModal ? t.hideWebhookBtn : t.inspectWebhookBtn}
                </button>
              )}
            </div>

            {lastOutcome && (
              <div
                className={`result-banner ${lastOutcome.verified ? "ok" : "err"}`}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    fontWeight: 700,
                    fontSize: "0.87rem",
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {lastOutcome.verified ? (
                      <>
                        <ShieldCheck size={17} />
                        {t.attRecordedPrefix} — {lastOutcome.orderNumber}
                      </>
                    ) : (
                      <>
                        <ShieldAlert size={17} />
                        {t.attDeclinedPrefix} — {lastOutcome.orderNumber}
                      </>
                    )}
                  </span>
                  <span className="mono">{lastOutcome.executionTimeMs} ms</span>
                </div>
                {lastOutcome.verified ? (
                  <div
                    className="mono"
                    style={{ marginTop: 5, fontSize: "0.73rem" }}
                  >
                    Commitment: {shortHex(lastOutcome.commitmentHex)} · Bank Seal:{" "}
                    {shortHex(lastOutcome.credentialSealHex)}
                  </div>
                ) : (
                  <div style={{ marginTop: 5, fontSize: "0.8rem" }}>
                    {t.assertionPrefix} {lastOutcome.errorMessage}
                  </div>
                )}
              </div>
            )}

            {showWebhookModal && lastWebhook && (
              <div style={{ marginBottom: 16 }}>
                <div
                  className="mono"
                  style={{
                    fontSize: "0.72rem",
                    color: "var(--crimson)",
                    marginBottom: 5,
                    fontWeight: 600,
                  }}
                >
                  X-Fargo-Signature: {lastWebhook.signatureHeader.slice(0, 42)}…
                </div>
                <pre className="code-surface" style={{ maxHeight: 190 }}>
                  {JSON.stringify(lastWebhook.payload, null, 2)}
                </pre>
              </div>
            )}

            {/* Side-by-Side State Separation */}
            <div className="ledger-matrix">
              <div className="matrix-box private">
                <h4>
                  <Lock size={13} /> {t.privateBoxTitle}
                </h4>
                <div className="kv-line">
                  <span>{t.rowBirthdate}</span>
                  <span className="masked-pill">{t.redactedWord}</span>
                </div>
                <div className="kv-line">
                  <span>{t.rowKycDossier}</span>
                  <span className="masked-pill">{t.redactedWord}</span>
                </div>
                <div className="kv-line">
                  <span>{t.rowCreditLimit}</span>
                  <span className="masked-pill">{t.redactedWord}</span>
                </div>
                <div className="kv-line">
                  <span>{t.rowInvoiceAmount}</span>
                  <span className="masked-pill">{t.redactedWord}</span>
                </div>
              </div>

              <div className="matrix-box public">
                <h4>
                  <ShieldCheck size={13} /> {t.publicBoxTitle}
                </h4>
                <div className="kv-line">
                  <span>{t.rowPolicyProof}</span>
                  <strong style={{ color: "var(--forest)", fontSize: "0.77rem" }}>
                    {t.validatedWord}
                  </strong>
                </div>
                <div className="kv-line">
                  <span>{t.rowPseudonym}</span>
                  <span className="mono">
                    {shortHex(ledgerView.attestations[0]?.buyerPseudonymHex)}
                  </span>
                </div>
                <div className="kv-line">
                  <span>{t.rowCommitment}</span>
                  <span className="mono">
                    {shortHex(ledgerView.attestations[0]?.commitmentHex)}
                  </span>
                </div>
                <div className="kv-line">
                  <span>{t.rowNullifier}</span>
                  <span className="mono">
                    {shortHex(ledgerView.attestations[0]?.nullifierHex)}
                  </span>
                </div>
              </div>
            </div>

            <div className="records-header">
              <span
                style={{
                  fontSize: "0.82rem",
                  fontWeight: 700,
                  color: "var(--ink-primary)",
                }}
              >
                {t.recordsListTitle} ({ledgerView.attestations.length})
              </span>
              <span className="mono" style={{ color: "var(--ink-muted)" }}>
                ledger.order_attestations
              </span>
            </div>

            <div className="records-list">
              {ledgerView.attestations.map((att) => (
                <div key={att.orderIdHex} className="record-item">
                  <div className="record-top">
                    <div>
                      <strong style={{ fontSize: "0.88rem" }}>
                        {att.orderNumber}
                      </strong>{" "}
                      <span
                        style={{
                          fontSize: "0.77rem",
                          color: "var(--ink-secondary)",
                        }}
                      >
                        · {att.merchantSlug}
                      </span>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        className={`tag ${
                          att.status === "settled"
                            ? "tag-settled"
                            : "tag-verified"
                        }`}
                      >
                        <FileCheck2 size={11} />{" "}
                        {att.status === "settled"
                          ? t.statusSettled
                          : t.statusVerified}
                      </span>
                      <button
                        type="button"
                        className="btn-outline"
                        onClick={() => openCertificateForOrder(att.orderNumber)}
                      >
                        <Award size={12} /> {t.certBtn}
                      </button>
                      {att.status === "verified" &&
                        merchantSeedsBySlug[att.merchantSlug] && (
                          <button
                            type="button"
                            className="btn-outline"
                            onClick={() =>
                              handleSettleOrder(
                                att.orderNumber,
                                att.merchantSlug,
                              )
                            }
                          >
                            {t.settleOrderBtn}
                          </button>
                        )}
                    </div>
                  </div>
                  <div className="mono" style={{ color: "var(--ink-muted)" }}>
                    Commit {shortHex(att.commitmentHex)} · Seal{" "}
                    {shortHex(att.credentialSealHex)} · Nullifier{" "}
                    {shortHex(att.nullifierHex)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </main>
      )}

      {/* TAB 2: Merchant Policy Rules */}
      {activeTab === "policies" && (
        <main className="workspace-grid">
          <section className="card">
            <div className="card-head">
              <div>
                <div className="eyebrow">{t.govEyebrow}</div>
                <h2 className="card-title">{t.govTitle}</h2>
                <p className="card-desc">{t.govDesc}</p>
              </div>
            </div>

            <form onSubmit={handleRegisterPolicy}>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="m-slug">{t.slugLabel}</label>
                  <input
                    id="m-slug"
                    value={newMerchantSlug}
                    onChange={(e) => setNewMerchantSlug(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="m-name">{t.businessNameLabel}</label>
                  <input
                    id="m-name"
                    value={newMerchantName}
                    onChange={(e) => setNewMerchantName(e.target.value)}
                    required
                  />
                </div>
                <div className="field full">
                  <label htmlFor="m-seed">{t.merchantSeedLabel}</label>
                  <input
                    id="m-seed"
                    value={newMerchantSeed}
                    onChange={(e) => setNewMerchantSeed(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="m-age">{t.minAgeInputLabel}</label>
                  <input
                    id="m-age"
                    type="number"
                    min={0}
                    max={100}
                    value={newMinAge}
                    onChange={(e) => setNewMinAge(Number(e.target.value))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="m-kyc">{t.reqTierInputLabel}</label>
                  <select
                    id="m-kyc"
                    value={newKycTier}
                    onChange={(e) =>
                      setNewKycTier(Number(e.target.value) as KycTierLevel)
                    }
                  >
                    <option value={0}>{t.tier0OpenOption}</option>
                    <option value={1}>{t.tier1Option}</option>
                    <option value={2}>{t.tier2Option}</option>
                  </select>
                </div>
                <div className="field full">
                  <label htmlFor="m-credit">{t.minCreditInputLabel}</label>
                  <input
                    id="m-credit"
                    type="number"
                    min={0}
                    step={1000}
                    value={newMinCredit}
                    onChange={(e) => setNewMinCredit(Number(e.target.value))}
                  />
                </div>
              </div>

              <button type="submit" className="btn-crimson">
                {t.publishPolicyBtn}
              </button>
            </form>
          </section>

          <section className="card">
            <div className="card-head">
              <div>
                <div className="eyebrow">{t.registryEyebrow}</div>
                <h2 className="card-title">
                  {t.registryTitle} ({ledgerView.policies.length})
                </h2>
                <p className="card-desc">{t.registryDesc}</p>
              </div>
            </div>

            {lastPublishedSlug && (
              <div className="result-banner ok">
                <strong style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <ShieldCheck size={16} />
                  {locale === "tr"
                    ? `Yeni Mağaza Kuralı Blokzincire Eklendi: ${lastPublishedSlug}`
                    : `Policy Published on Midnight Ledger: ${lastPublishedSlug}`}
                </strong>
              </div>
            )}

            <div className="records-list">
              {[...ledgerView.policies]
                .sort((a, b) =>
                  a.merchantSlug === lastPublishedSlug
                    ? -1
                    : b.merchantSlug === lastPublishedSlug
                      ? 1
                      : 0,
                )
                .map((pol) => (
                <div key={pol.merchantIdHex} className="record-item">
                  <div className="record-top">
                    <strong>
                      {getMerchantLabel(pol.merchantSlug, pol.displayName)}
                    </strong>
                    <span
                      className={`tag ${
                        pol.active ? "tag-verified" : "tag-rejected"
                      }`}
                    >
                      {pol.active ? t.statusActive : t.statusPaused}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: "0.8rem",
                      color: "var(--ink-secondary)",
                      marginBottom: 6,
                    }}
                  >
                    Slug: <code className="mono">{pol.merchantSlug}</code> ·{" "}
                    {t.agePrefix} {pol.minAge}+ · {t.tierPrefix}{" "}
                    {pol.requiredKycTier} · {t.creditFloorPrefix} $
                    {Number(pol.minCreditLimit).toLocaleString()}
                  </div>
                  <div className="mono" style={{ color: "var(--ink-muted)" }}>
                    Owner PK: {shortHex(pol.ownerPublicKeyHex)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </main>
      )}

      {/* TAB 3: Plugin & REST Gateway Integration */}
      {activeTab === "sdk" && (
        <main className="workspace-grid">
          <section className="card">
            <div className="card-head">
              <div>
                <div className="eyebrow">{t.devEyebrow}</div>
                <h2 className="card-title">{t.devTitle}</h2>
                <p className="card-desc">{t.devDesc}</p>
              </div>
              <button
                type="button"
                className="btn-outline"
                onClick={handleCopyCode}
              >
                {copiedSnippet ? (
                  <>
                    <Check size={13} /> {t.copiedWord}
                  </>
                ) : (
                  <>
                    <Copy size={13} /> {t.copySnippetBtn}
                  </>
                )}
              </button>
            </div>

            <div className="platform-pills">
              <button
                type="button"
                className={`scenario-chip platform-chip ${
                  sdkPlatform === "shopify" ? "active" : ""
                }`}
                aria-pressed={sdkPlatform === "shopify"}
                onClick={() => setSdkPlatform("shopify")}
              >
                Shopify SDK (@fargo/sdk)
              </button>
              <button
                type="button"
                className={`scenario-chip platform-chip ${
                  sdkPlatform === "woocommerce" ? "active" : ""
                }`}
                aria-pressed={sdkPlatform === "woocommerce"}
                onClick={() => setSdkPlatform("woocommerce")}
              >
                WooCommerce Webhook Hook
              </button>
              <button
                type="button"
                className={`scenario-chip platform-chip ${
                  sdkPlatform === "erp-rest" ? "active" : ""
                }`}
                aria-pressed={sdkPlatform === "erp-rest"}
                onClick={() => setSdkPlatform("erp-rest")}
              >
                B2B ERP REST API (/v1/orders/verify)
              </button>
            </div>

            <pre className="code-surface">
              {client.generatePluginSnippet(merchantSlug, sdkPlatform)}
            </pre>
          </section>

          <section className="card">
            <div className="card-head">
              <div>
                <div className="eyebrow">{t.archEyebrow}</div>
                <h2 className="card-title">{t.archTitle}</h2>
                <p className="card-desc">{t.archDesc}</p>
              </div>
            </div>

            <div className="records-list">
              <div className="record-item">
                <strong>{t.arch1Title}</strong>
                <p
                  style={{
                    fontSize: "0.81rem",
                    color: "var(--ink-secondary)",
                    marginTop: 4,
                  }}
                >
                  {t.arch1Body}
                </p>
              </div>
              <div className="record-item">
                <strong>{t.arch2Title}</strong>
                <p
                  style={{
                    fontSize: "0.81rem",
                    color: "var(--ink-secondary)",
                    marginTop: 4,
                  }}
                >
                  {t.arch2Body}
                </p>
              </div>
              <div className="record-item">
                <strong>{t.arch3Title}</strong>
                <p
                  style={{
                    fontSize: "0.81rem",
                    color: "var(--ink-secondary)",
                    marginTop: 4,
                  }}
                >
                  {t.arch3Body}
                </p>
              </div>
            </div>
          </section>
        </main>
      )}

      {/* MODAL 1: 3D-Secure / iyzico Style Storefront Verification Popup */}
      {popupState && (
        <div
          className="modal-backdrop"
          onClick={() => setPopupState(null)}
          role="presentation"
        >
          <div
            className="modal-dialog"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderBottom: "1px solid var(--border-hairline)",
                paddingBottom: 12,
              }}
            >
              <span className="brand-edition">{t.modalHeaderBadge}</span>
              <button
                type="button"
                className="btn-outline"
                onClick={() => setPopupState(null)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="step-list">
              <div className="step-item done">
                <div className="step-item-title">
                  <CheckCircle2 size={16} color="var(--forest)" />
                  {t.modalStep1Title}
                </div>
                <div className="step-item-sub">{t.modalStep1Sub}</div>
              </div>

              <div className="step-item done">
                <div className="step-item-title">
                  <CheckCircle2 size={16} color="var(--forest)" />
                  {t.modalStep2Title}
                </div>
                <div className="step-item-sub">{t.modalStep2Sub}</div>
              </div>

              <div
                className={`step-item ${
                  popupState.step === "approved" ? "done" : ""
                }`}
              >
                <div className="step-item-title">
                  {popupState.step === "approved" ? (
                    <CheckCircle2 size={16} color="var(--forest)" />
                  ) : (
                    <Lock size={15} color="var(--crimson)" />
                  )}
                  {t.modalStep3Title}
                </div>
                <div className="step-item-sub">{t.modalStep3Sub}</div>
              </div>
            </div>

            {popupState.step === "ready" ? (
              <button
                type="button"
                className="btn-crimson"
                style={{ marginTop: 4 }}
                onClick={handleApproveStorefrontPopup}
              >
                <ShieldCheck size={17} />
                {t.modalConfirmBtn}
              </button>
            ) : (
              <div>
                <div className="result-banner ok" style={{ marginBottom: 12 }}>
                  <strong>{t.modalSuccessTitle}</strong>
                  <div className="mono" style={{ marginTop: 4 }}>
                    {popupState.outcome?.orderNumber} · Commit{" "}
                    {shortHex(popupState.outcome?.commitmentHex)}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {popupState.outcome && (
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => {
                        const ord = popupState.outcome!.orderNumber;
                        setPopupState(null);
                        openCertificateForOrder(ord);
                      }}
                    >
                      <Award size={14} /> {t.modalViewCertBtn}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => {
                      setPopupState(null);
                      setActiveTab("checkout");
                    }}
                  >
                    {t.modalInspectLedgerBtn}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL 2: Official Midnight ZK Compliance Certificate */}
      {activeCertificate && (
        <div
          className="modal-backdrop"
          onClick={() => setActiveCertificate(null)}
          role="presentation"
        >
          <div
            className="modal-dialog cert-dialog"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: 12,
              }}
            >
              <div>
                <div className="eyebrow">{t.certModalEyebrow}</div>
                <h2 className="card-title" style={{ fontSize: "1.2rem" }}>
                  {t.certModalTitle}
                </h2>
              </div>
              <button
                type="button"
                className="btn-outline"
                onClick={() => setActiveCertificate(null)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="cert-table">
              <div className="cert-row">
                <span>{t.certIdLabel}</span>
                <strong className="mono">
                  {activeCertificate.certificateId}
                </strong>
              </div>
              <div className="cert-row">
                <span>{t.certOrderLabel}</span>
                <strong>{activeCertificate.orderNumber}</strong>
              </div>
              <div className="cert-row">
                <span>{t.certMerchantLabel}</span>
                <span>{activeCertificate.merchantDisplayName}</span>
              </div>
              <div className="cert-row">
                <span>{t.certStatusLabel}</span>
                <span className="tag tag-verified">
                  {activeCertificate.status}
                </span>
              </div>
              <div className="cert-row">
                <span>{t.certCommitmentLabel}</span>
                <span className="mono">
                  {shortHex(
                    activeCertificate.cryptographicProofs.orderCommitmentHex,
                  )}
                </span>
              </div>
              <div className="cert-row">
                <span>{t.certBankSealLabel}</span>
                <span className="mono">
                  {shortHex(
                    activeCertificate.cryptographicProofs.bankCredentialSealHex,
                  )}
                </span>
              </div>
              <div className="cert-row">
                <span>{t.certNullifierLabel}</span>
                <span className="mono">
                  {shortHex(
                    activeCertificate.cryptographicProofs
                      .antiReplayNullifierHex,
                  )}
                </span>
              </div>
              <div className="cert-row">
                <span>{t.certPseudonymLabel}</span>
                <span className="mono">
                  {shortHex(
                    activeCertificate.cryptographicProofs.buyerPseudonymHex,
                  )}
                </span>
              </div>
            </div>

            <div className="cert-guarantee">{t.certGuaranteeText}</div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 10,
                marginTop: 16,
              }}
            >
              <button
                type="button"
                className="btn-outline"
                onClick={() => handleDownloadCertificateJson(activeCertificate)}
              >
                <Download size={14} /> {t.certDownloadJsonBtn}
              </button>
              <button
                type="button"
                className="btn-outline"
                onClick={() => window.print()}
              >
                {t.certPrintBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Zero-Trace Privacy & CSP Telemetry Footer */}
      <footer className="privacy-footer">
        <div className="privacy-footer-status">
          <span className="status-indicator" />
          <span>{t.privacyFooterBadge}</span>
        </div>
        <button
          type="button"
          className="btn-outline"
          onClick={handleWipeEphemeralRam}
        >
          {ramWipedNotice ? (
            <>
              <Check size={13} /> {t.sessionWipedMsg}
            </>
          ) : (
            <>
              <Lock size={13} /> {t.wipeSessionBtn}
            </>
          )}
        </button>
      </footer>
    </div>
  );
}
