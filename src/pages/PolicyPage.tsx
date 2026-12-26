import React from "react";
import { useApp } from "../context/AppContext";
import { BRAND_CONFIG } from "../data/content";
import type { RouteView } from "../types";

export type PolicyKey = "shipping" | "returns" | "privacy" | "terms";

interface PolicySection {
  readonly heading: string;
  readonly body: readonly string[];
}

interface PolicyContent {
  readonly eyebrow: string;
  readonly title: string;
  readonly summary: string;
  readonly updated: string;
  readonly sections: readonly PolicySection[];
}

const POLICIES: Record<PolicyKey, PolicyContent> = {
  shipping: {
    eyebrow: "Client Concierge · Delivery",
    title: "Shipping & Dispatch Policy",
    summary:
      "Every KYORP order request is reviewed, packed, and dispatched from our India fulfilment hub with transparent rates and live courier tracking.",
    updated: "Last updated: December 2026",
    sections: [
      {
        heading: "1. Domestic Shipping Rates",
        body: [
          "Orders with a subtotal of ₹1,999 or above qualify for complimentary standard shipping across India.",
          "Orders below ₹1,999 carry a flat standard shipping charge of ₹150 per order request.",
        ],
      },
      {
        heading: "2. Order Confirmation & Dispatch Process",
        body: [
          "Placing an order request on the storefront does not charge a card or wallet online. Our concierge team confirms stock availability, shares payment instructions separately, and schedules dispatch once confirmed.",
          "Most confirmed orders are packed within 1–2 business days and dispatched via vetted domestic courier partners.",
        ],
      },
      {
        heading: "3. Courier Tracking",
        body: [
          "Once your parcel is dispatched, our operations team records your courier name, airway bill / tracking number, and official tracking link directly on your order record.",
          "You can check your live order status and open your courier link anytime using the Track Order page with your KY-ORD reference ID and matching email address.",
        ],
      },
      {
        heading: "4. International & Institutional Freight",
        body: [
          "For bulk hospitality, healthcare, corporate, distributor, or export enquiries outside India, freight terms and customs documentation are quoted individually through the Institutional portal.",
        ],
      },
    ],
  },
  returns: {
    eyebrow: "Client Concierge · Quality Assurance",
    title: "Returns, Replacements & Cancellations",
    summary:
      "Because our formulations are personal care and wellness products, strict hygiene standards govern returns, while damaged or incorrect shipments are resolved promptly.",
    updated: "Last updated: December 2026",
    sections: [
      {
        heading: "1. Damaged, Leaked, or Incorrect Items",
        body: [
          "If your shipment arrives damaged, leaked, or containing an incorrect SKU, contact our concierge within 48 hours of delivery with your order reference ID and clear photographs of the outer box and bottle.",
          "Verified transit damage or fulfilment errors are replaced at no additional cost or refunded in full upon review.",
        ],
      },
      {
        heading: "2. Hygiene & Unopened Returns",
        body: [
          "For safety and formulation integrity, opened, unsealed, or used skincare, beauty, oral care, baby, and nutritional products cannot be returned or exchanged.",
          "Unopened, tamper-sealed products in original packaging may be reviewed for return or store credit within 7 days of delivery.",
        ],
      },
      {
        heading: "3. Cancellations Before Dispatch",
        body: [
          "Order requests that have not yet been packed or dispatched may be cancelled free of charge by contacting our concierge via email or WhatsApp with your KY-ORD reference ID.",
        ],
      },
      {
        heading: "4. Refund Timelines",
        body: [
          "Approved refunds are initiated to the original payment method within 5–7 business days after inspection or cancellation confirmation.",
        ],
      },
    ],
  },
  privacy: {
    eyebrow: "Governance · Data Protection",
    title: "Privacy Policy",
    summary:
      "We collect only the details needed to respond to your order requests, enquiries, launch alerts, and newsletter subscriptions—and never sell your personal data.",
    updated: "Last updated: December 2026",
    sections: [
      {
        heading: "1. Information We Collect",
        body: [
          "Order Requests: name, email address, phone number, delivery address, optional notes, and requested product SKUs.",
          "Launch Waitlist & Bulletin: email address and optional phone number provided when requesting product launch notifications or subscribing to the formulation bulletin.",
          "Institutional & Contact Enquiries: organisation details, contact name, email, phone, and message content.",
        ],
      },
      {
        heading: "2. How Your Information Is Stored & Protected",
        body: [
          "Submitted records are stored securely in Google Firebase Cloud Firestore under strict access rules. Customer contact details in orders, enquiries, waitlist signups, and subscriber lists are visible only to verified KYORP administrators.",
          "Public order tracking uses a one-way cryptographic lookup key (SHA-256 of your reference ID and email) and displays only non-personal status, dispatch region, courier details, and line items.",
          "Operational records are also mirrored to KYORP’s private Google Sheets workbook for fulfilment coordination.",
        ],
      },
      {
        heading: "3. Local Browser Storage",
        body: [
          "Your cart, wishlist, recently viewed products, and language/currency display preferences are stored locally in your browser so they stay fast and private on your device.",
        ],
      },
      {
        heading: "4. Communications & Data Requests",
        body: [
          "Optional WhatsApp links open directly in your WhatsApp app only when you click them. To update or request deletion of your contact records, contact the KYORP concierge.",
        ],
      },
    ],
  },
  terms: {
    eyebrow: "Governance · Legal",
    title: "Terms & Conditions",
    summary:
      "These terms govern your access to the KYORP digital catalog, order request workflow, and intellectual property.",
    updated: "Last updated: December 2026",
    sections: [
      {
        heading: "1. Order Requests & Pricing",
        body: [
          "All billing is authoritative in Indian Rupees (INR). USD and GBP displays are indicative reference estimates based on fixed catalog rates.",
          "Submitting an order request records your interest and reserves concierge review; final acceptance occurs upon written confirmation from KYORP.",
        ],
      },
      {
        heading: "2. Product Information & Development SKUs",
        body: [
          "Formulations marked In Development are shown for catalog preview and launch waitlist registration only and are not available for ordering until promoted to live status.",
          "Product copy is provided for general personal care awareness and is not a substitute for qualified medical advice.",
        ],
      },
      {
        heading: "3. Intellectual Property & Trademarks",
        body: [
          `All master formulations, visual assets, copy, and brand marks—including ${BRAND_CONFIG.trademarks.join(", ")}—are the protected intellectual property of ${BRAND_CONFIG.legalName}.`,
        ],
      },
      {
        heading: "4. Governing Law",
        body: [
          `These terms are governed by the laws of India. Any enquiries regarding these terms may be sent via our Contact Concierge page or WhatsApp.`,
        ],
      },
    ],
  },
};

const POLICY_TABS: ReadonlyArray<{ readonly key: PolicyKey; readonly label: string }> = [
  { key: "shipping", label: "Shipping" },
  { key: "returns", label: "Returns" },
  { key: "privacy", label: "Privacy" },
  { key: "terms", label: "Terms" },
];

export const PolicyPage: React.FC<{ policyKey: PolicyKey }> = ({ policyKey }) => {
  const { navigate } = useApp();
  const policy = POLICIES[policyKey];

  return (
    <div>
      <section className="border-b border-[#12100E]/12 bg-[#EDE5D4] py-14 lg:py-20">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
            {policy.eyebrow}
          </p>
          <h1 className="mt-2 font-serif-display text-[clamp(2.2rem,4vw,3.3rem)] font-normal text-[#12100E]">
            {policy.title}
          </h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-[1.65] text-[#575046]">
            {policy.summary}
          </p>
          <p className="mt-4 text-[12px] text-[#575046]">{policy.updated}</p>
        </div>
      </section>

      <div className="border-b border-[#12100E]/12 bg-[#FBF8F2]">
        <nav
          aria-label="Policy documents"
          className="mx-auto flex max-w-[1320px] gap-1 overflow-x-auto px-4 sm:px-6 lg:px-10"
        >
          {POLICY_TABS.map((tab) => {
            const active = tab.key === policyKey;
            const target: `#${RouteView}` = `#${tab.key}`;
            return (
              <a
                key={tab.key}
                href={target}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(target);
                }}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap border-b-2 px-4 py-3.5 text-[13px] font-medium transition-colors ${
                  active
                    ? "border-[#12100E] text-[#12100E]"
                    : "border-transparent text-[#575046] hover:text-[#12100E]"
                }`}
              >
                {tab.label}
              </a>
            );
          })}
        </nav>
      </div>

      <section className="py-12 lg:py-16">
        <div className="mx-auto max-w-3xl space-y-8 px-4 sm:px-6 lg:px-10">
          {policy.sections.map((sec) => (
            <article key={sec.heading} className="border-b border-[#12100E]/12 pb-8 last:border-b-0">
              <h2 className="font-serif-display text-[26px] font-normal text-[#12100E]">
                {sec.heading}
              </h2>
              <div className="mt-3 space-y-3 text-[15px] leading-[1.7] text-[#575046]">
                {sec.body.map((paragraph, idx) => (
                  <p key={idx}>{paragraph}</p>
                ))}
              </div>
            </article>
          ))}

          <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
            <p className="text-[14px] text-[#12100E]">
              Have a question about this policy or an active order request?
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => navigate("#contact")}
                className="h-10 bg-[#12100E] px-5 text-[13px] font-medium text-[#F6F1E7] transition-colors hover:bg-[#1B2A22]"
              >
                Contact Concierge
              </button>
              <button
                type="button"
                onClick={() => navigate("#track")}
                className="h-10 border border-[#12100E]/25 px-5 text-[13px] font-medium text-[#12100E] transition-colors hover:border-[#12100E]"
              >
                Track Order
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
