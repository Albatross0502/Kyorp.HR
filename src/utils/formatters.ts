import type { CurrencyCode } from "../types";

/**
 * Formats authoritative product pricing.
 * Phase 1 policy: Do NOT fabricate currency exchange rates.
 * Canonical billing and listed pricing remain in INR (₹) until Phase 2 backend provides a live FX feed.
 */
export function formatPriceINR(amountINR: number): string {
  if (!amountINR || amountINR <= 0) {
    return "In Development";
  }
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amountINR);
}

export function formatPriceWithPreference(amountINR: number, preferredCurrency: CurrencyCode): {
  readonly primary: string;
  readonly note: string | null;
} {
  if (!amountINR || amountINR <= 0) {
    return { primary: "In Development", note: null };
  }
  const primary = formatPriceINR(amountINR);
  if (preferredCurrency !== "INR") {
    return {
      primary,
      note: `${preferredCurrency} display selected — billed in INR (live FX pending Phase 2)`,
    };
  }
  return { primary, note: null };
}

export function formatSkuLabel(sku: string): string {
  return `SKU ${sku.padStart(3, "0")}`;
}

export function generateDemoReference(prefix: string): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `${prefix}-${num}`;
}
