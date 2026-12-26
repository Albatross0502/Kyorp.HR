import type { CurrencyCode, ReelItem } from "../types";

export const BRAND_CONFIG = {
  name: "KYORP",
  legalName: "KYORP India Private Limited",
  tagline: "Key to Original Purity",
  establishedYear: 2026,
  shippingThresholdINR: 1999,
  flatShippingINR: 150,
  trademarks: ["KYORP™", "Dermalock™", "HydraRoot™", "SomaRoot™"],
  contact: {
    email: "care@kyorp.com",
    phone: "+91 (0) 141 298 4400",
    phoneHref: "tel:+911412984400",
    whatsappNumber: "918619420269",
    hqTitle: "Registered Headquarters",
    hqAddress: "KYORP Heritage House, C-Scheme, Ashok Nagar, Jaipur, Rajasthan 302001, India",
    labsTitle: "Cosmetic Science & Biotech Labs",
    labsAddress: "Bandra-Kurla Complex (BKC), Mumbai, Maharashtra 400051, India",
    hours: "Monday to Friday: 09:30 – 18:30 IST",
  },
  currencies: {
    INR: { code: "INR", symbol: "₹", label: "₹ INR (Indian Rupee)", isAuthoritative: true },
    USD: { code: "USD", symbol: "$", label: "$ USD (US Dollar)", isAuthoritative: false },
    GBP: { code: "GBP", symbol: "£", label: "£ GBP (British Pound)", isAuthoritative: false },
  } as Record<CurrencyCode, { code: CurrencyCode; symbol: string; label: string; isAuthoritative: boolean }>,
} as const;

export const MARQUEE_HIGHLIGHTS: readonly string[] = [
  "Ancient Indian Ayurveda × Modern Clinical Science",
  "15 Specialised Divisions · 429 Master Formulations",
  "Dermalock™ Biomimetic Lipid Architecture (3:1:1:1 Ratio)",
  "Batch HPLC Chromatography & Bio-Molecular Purity",
  "Ethically Harvested Kashmir Saffron & Kerala Terroirs",
  "Zero Adulteration · Original Purity Standard",
  "Clinically Validated · Dermatologist Endorsed",
];

export const ROADMAP_PHASES = [
  {
    phase: "Phase 1 (Years 1–3)",
    title: "Foundational Personal Care",
    desc: "Skin Science, Body Science, Hair Science, Oral Science, and Beauty flagships.",
  },
  {
    phase: "Phase 2 (Years 3–5)",
    title: "Family & Wellness",
    desc: "Baby Care, Men’s Grooming, Femme, Intimate, and Sun Science expansion.",
  },
  {
    phase: "Phase 3 (Years 5–8)",
    title: "Consumer Health & OTC",
    desc: "Nutrition, nutraceuticals, clinical dermatological actives, and OTC healthcare.",
  },
  {
    phase: "Phase 4 (Years 8–15)",
    title: "HealthTech & Devices",
    desc: "KYORP HealthTech non-invasive wellness electronics and diagnostic companions.",
  },
  {
    phase: "Phase 5 (Years 15–30)",
    title: "Integrated Diagnostics",
    desc: "At-home preventive diagnostic monitoring kits across 8 distinct wellness families.",
  },
] as const;

export const INSTITUTIONAL_CATALOGUES = [
  {
    code: "Catalogue 16A",
    title: "Healthcare & Hospital Essentials",
    desc: "Designed for patient recovery wings, oncology soothing routines, and clinical hygiene.",
    items: [
      { label: "Patient Personal Care", detail: "Mild rinse-free bathing lotion, pediatric syndet wash, barrier repair bed-sore cream." },
      { label: "Hygiene Systems", detail: "70% v/v Hospital Hand Sanitiser with Aloe, Chlorhexidine wash formulation." },
      { label: "Oral Patient Care", detail: "Paediatric ultra-soft toothbrush, non-foaming post-surgery mouth rinse." },
    ],
  },
  {
    code: "Catalogue 16B",
    title: "Hotel & Luxury Hospitality Amenities",
    desc: "Bespoke formulations scented with Vetiver, Himalayan Deodar, and Kashmiri Saffron.",
    items: [
      { label: "Guest Bathroom", detail: "Saffron Bathing Soap Bar (30g/50g), HydraSilk Hair Cleanser (40ml/300ml pump)." },
      { label: "Turndown Amenities", detail: "Sleep Support Pillow Mist, Hydrating Lip Balm, Kansa Face Sculptor." },
      { label: "Spa & Wellness", detail: "Warm Saffron Massage Elixir (1L/5L professional dispenser), Body Polishing Salt." },
    ],
  },
] as const;

export const CONTACT_FAQS = [
  {
    q: "What distinguishes Original Purity from standard natural claims?",
    a: "Original Purity enforces unadulterated botanical extraction without synthetic extenders, verified by third-party chromatographic fingerprints, zero parabens, and sustainable ethical wild-harvesting.",
  },
  {
    q: "How does KYORP conduct international order requests?",
    a: "Orders placed on this master dossier portal operate via an order request protocol. Our concierge confirms shipping logistics, cold-chain stability, and duties tailored to your destination before dispatch.",
  },
  {
    q: "Are OTC Pharma and Clinical Dermatology formulations available globally?",
    a: "Divisions labeled “In Development” are undergoing jurisdictional regulatory filings (CDSCO, FDA, EMA). You may register for early notification per formulation.",
  },
  {
    q: "Can hotels and hospitals commission private label formulations?",
    a: "Yes, our Institutional Care division collaborates with luxury hotels and hospital wings for customized dispensers, amenity packaging, and therapeutic scenting.",
  },
] as const;

export const DEFAULT_REELS: readonly ReelItem[] = [
  {
    id: 0,
    badge: "Reel 01 · Saffron Science",
    tagline: "Div 01 · Dermalock™ & Facial Science",
    title: "Saffron Harvest & Cold Extraction",
    description: "Pampore terroir extraction of Grade A1 Mogra Crocus sativus preserving bioactive crocin.",
    defaultPosterSku: "001",
    defaultVideoUrl: "/image/WhatsApp%20Video%202026-10-31%20at%208.06.22%20AM.mp4",
  },
  {
    id: 1,
    badge: "Reel 02 · Clinical Barrier",
    tagline: "Div 03 · Dermato-Clinical Systems",
    title: "72-Hour Barrier Lipid Matrix",
    description: "Biomimetic ceramide-cholesterol infusion restoring stratum corneum micro-fissures.",
    defaultPosterSku: "076",
    defaultVideoUrl: undefined,
  },
  {
    id: 2,
    badge: "Reel 03 · Ritual & Sculpt",
    tagline: "Div 02 · Saffron & Rasayana Radiance",
    title: "Kansa Wand Lymphatic Sculpt",
    description: "Bio-thermal copper-tin alloy massage enhancing transdermal nutrient micro-circulation.",
    defaultPosterSku: "068",
    defaultVideoUrl: undefined,
  },
];
