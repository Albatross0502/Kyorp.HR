import type {
  CartItem,
  ContactEnquiryPayload,
  CurrencyCode,
  InstitutionalEnquiryPayload,
  OrderCustomerDetails,
  OrderItemPayload,
  Product,
} from "../types";

// Validation Synchronicity: mirrors firebase-blueprint.json & firestore.rules verbatim
export const BLUEPRINT_PATTERNS = {
  email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
  phone: /^[+\d\s().-]{7,24}$/,
  sku: /^[0-9]{3}$/,
  orderRef: /^KY-ORD-[0-9]{8}-[A-Z0-9]{6}$/,
  enquiryRef: /^KY-(INST|MSG)-[0-9]{8}-[A-Z0-9]{6}$/,
  subRef: /^KY-SUB-[0-9]{8}-[A-Z0-9]{6}$/,
  waitlistRef: /^KY-WAIT-[0-9]{8}-[A-Z0-9]{6}$/,
  lookupKey: /^[a-f0-9]{64}$/,
  safeId: /^[a-zA-Z0-9_-]+$/,
} as const;

export const BLUEPRINT_LIMITS = {
  nameMax: 120,
  emailMax: 160,
  phoneMax: 24,
  addressMax: 500,
  notesMax: 500,
  orgNameMax: 160,
  monthlyVolumeMax: 120,
  messageMax: 2000,
  itemNameMax: 160,
  maxOrderItems: 30,
  maxItemQty: 999,
  maxUnitPriceINR: 1000000,
  freeShippingThresholdINR: 1999,
  flatShippingINR: 150,
  courierMax: 80,
  trackingNumberMax: 80,
  trackingUrlMax: 300,
  reelBadgeMax: 80,
  reelTaglineMax: 100,
  reelTitleMax: 100,
  reelDescriptionMax: 300,
  reelVideoUrlMax: 500,
} as const;

const ALPHANUM = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";

export function clampString(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function generateKyorpRef(prefix: "ORD" | "INST" | "MSG" | "SUB" | "WAIT", now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  let suffix = "";
  for (let i = 0; i < 6; i += 1) {
    suffix += ALPHANUM[bytes[i] % ALPHANUM.length];
  }
  return `KY-${prefix}-${y}${m}${d}-${suffix}`;
}

export function generateEventId(entityType: string, now = new Date()): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const safePrefix = entityType.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 20);
  return `evt_${safePrefix}_${now.getTime()}_${rand}`;
}

export async function computeSha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function buildOrderTrackingKey(referenceId: string, email: string): Promise<string> {
  const normalized = `${referenceId.trim().toUpperCase()}:${email.trim().toLowerCase()}`;
  return computeSha256Hex(normalized);
}

export async function buildSubscriberKey(email: string): Promise<string> {
  return computeSha256Hex(email.trim().toLowerCase());
}

export interface ComputedOrderDraft {
  readonly referenceId: string;
  readonly currencyPreference: CurrencyCode;
  readonly billingCurrency: "INR";
  readonly customerName: string;
  readonly customerEmail: string;
  readonly customerPhone: string;
  readonly shippingAddress: string;
  readonly customerNotes?: string;
  readonly dispatchHint: string;
  readonly items: OrderItemPayload[];
  readonly subtotalINR: number;
  readonly shippingINR: number;
  readonly totalINR: number;
}

export function extractDispatchHint(address: string): string {
  const cleaned = address.replace(/\s+/g, " ").trim();
  const pinMatch = cleaned.match(/\b[1-9][0-9]{5}\b/);
  if (pinMatch) {
    return `PIN ${pinMatch[0]}`;
  }
  const parts = cleaned
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length >= 2 ? clampString(parts[parts.length - 1], 80) : "India Dispatch Hub";
}

export function computeAuthoritativeOrderDraft(
  cart: readonly CartItem[],
  products: readonly Product[],
  customer: OrderCustomerDetails,
  currencyPreference: CurrencyCode,
  now = new Date(),
): ComputedOrderDraft {
  const customerName = clampString(customer.name, BLUEPRINT_LIMITS.nameMax);
  const customerEmail = clampString(customer.email, BLUEPRINT_LIMITS.emailMax).toLowerCase();
  const customerPhone = clampString(customer.phone, BLUEPRINT_LIMITS.phoneMax);
  const shippingAddress = clampString(customer.address, BLUEPRINT_LIMITS.addressMax);
  const customerNotes = customer.notes ? clampString(customer.notes, BLUEPRINT_LIMITS.notesMax) : undefined;

  if (customerName.length < 2) {
    throw new Error("Please enter the recipient’s full name (at least 2 characters).");
  }
  if (!BLUEPRINT_PATTERNS.email.test(customerEmail)) {
    throw new Error("Please enter a valid email address.");
  }
  if (!BLUEPRINT_PATTERNS.phone.test(customerPhone)) {
    throw new Error("Please enter a valid phone number (7–24 characters).");
  }
  if (shippingAddress.length < 10) {
    throw new Error("Please enter a complete delivery address including city and postal code.");
  }

  const aggregated = new Map<string, number>();
  for (const line of cart) {
    const sku = line.sku.trim().padStart(3, "0");
    if (!BLUEPRINT_PATTERNS.sku.test(sku)) {
      throw new Error(`Invalid SKU format: ${line.sku}`);
    }
    if (!Number.isInteger(line.qty) || line.qty < 1) {
      throw new Error(`Invalid quantity for SKU ${sku}`);
    }
    aggregated.set(sku, Math.min(BLUEPRINT_LIMITS.maxItemQty, (aggregated.get(sku) ?? 0) + line.qty));
  }

  if (aggregated.size === 0) {
    throw new Error("Your order request cart is empty.");
  }
  if (aggregated.size > BLUEPRINT_LIMITS.maxOrderItems) {
    throw new Error(`Order requests support up to ${BLUEPRINT_LIMITS.maxOrderItems} distinct SKUs per submission.`);
  }

  const items: OrderItemPayload[] = [];
  let subtotalINR = 0;

  for (const [sku, qty] of aggregated.entries()) {
    const prod = products.find((p) => p.sku === sku);
    if (!prod) {
      throw new Error(`Unknown formulation SKU ${sku}.`);
    }
    if (prod.status !== "live" || !Number.isInteger(prod.priceINR) || prod.priceINR <= 0) {
      throw new Error(`SKU ${sku} (${prod.name}) is not currently available for ordering.`);
    }
    const unitPriceINR = Math.min(BLUEPRINT_LIMITS.maxUnitPriceINR, Math.round(prod.priceINR));
    const lineTotalINR = unitPriceINR * qty;
    subtotalINR += lineTotalINR;
    items.push({
      productId: clampString(prod.id, 64),
      sku,
      name: clampString(prod.name, BLUEPRINT_LIMITS.itemNameMax),
      quantity: qty,
      unitPriceINR,
      lineTotalINR,
    });
  }

  const shippingINR =
    subtotalINR >= BLUEPRINT_LIMITS.freeShippingThresholdINR ? 0 : BLUEPRINT_LIMITS.flatShippingINR;
  const totalINR = subtotalINR + shippingINR;

  return {
    referenceId: generateKyorpRef("ORD", now),
    currencyPreference,
    billingCurrency: "INR",
    customerName,
    customerEmail,
    customerPhone,
    shippingAddress,
    ...(customerNotes ? { customerNotes } : {}),
    dispatchHint: extractDispatchHint(shippingAddress),
    items,
    subtotalINR,
    shippingINR,
    totalINR,
  };
}

export interface OrderSheetsItemRecord {
  readonly lineKey: string;
  readonly referenceId: string;
  readonly createdAt: string;
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitPriceINR: number;
  readonly lineTotalINR: number;
  readonly status: string;
}

export function buildOrderSheetsPayload(draft: ComputedOrderDraft, createdAtIso: string) {
  const skus = draft.items.map((i) => `${i.sku}×${i.quantity}`).join(", ");
  const itemCount = draft.items.reduce((acc, i) => acc + i.quantity, 0);
  const itemRecords: OrderSheetsItemRecord[] = draft.items.map((item) => ({
    lineKey: `${draft.referenceId}:${item.sku}`,
    referenceId: draft.referenceId,
    createdAt: createdAtIso,
    sku: item.sku,
    name: item.name,
    quantity: item.quantity,
    unitPriceINR: item.unitPriceINR,
    lineTotalINR: item.lineTotalINR,
    status: "pending",
  }));
  return {
    orderRow: [
      draft.referenceId,
      createdAtIso,
      "pending",
      draft.customerName,
      draft.customerEmail,
      draft.customerPhone,
      draft.shippingAddress,
      itemCount,
      skus,
      draft.subtotalINR,
      draft.shippingINR,
      draft.totalINR,
      draft.currencyPreference,
      draft.customerNotes ?? "",
      createdAtIso,
    ],
    itemRecords,
  };
}

/**
 * Converts Firestore-safe `itemRecords` back into the 2D `itemRows` matrix
 * expected by the deployed Google Apps Script Web App.
 */
export function expandOutboxPayloadForAppsScript(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (!Array.isArray(payload.itemRecords)) {
    return payload;
  }
  const itemRows = (payload.itemRecords as OrderSheetsItemRecord[]).map((ir) => [
    ir.lineKey,
    ir.referenceId,
    ir.createdAt,
    ir.sku,
    ir.name,
    ir.quantity,
    ir.unitPriceINR,
    ir.lineTotalINR,
    ir.status,
  ]);
  const { itemRecords: _omit, ...rest } = payload;
  void _omit;
  return {
    ...rest,
    itemRows,
  };
}

export function buildInstitutionalSheetsRow(data: InstitutionalEnquiryPayload) {
  return [
    data.referenceId,
    data.createdAt,
    data.status ?? "new",
    data.organisationName,
    data.organisationType,
    data.contactPerson,
    data.email,
    data.phone,
    data.monthlyVolume,
    data.requirements,
  ];
}

export function buildContactSheetsRow(data: ContactEnquiryPayload) {
  return [
    data.referenceId,
    data.createdAt,
    data.status ?? "new",
    data.name,
    data.email,
    data.phone,
    data.topic,
    data.message,
  ];
}

export function buildNewsletterSheetsRow(referenceId: string, email: string, createdAtIso: string) {
  return [referenceId, email, "active", createdAtIso];
}

export function isValidAppsScriptUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname === "script.google.com" && parsed.pathname.includes("/exec");
  } catch {
    return false;
  }
}

export const MAX_PRODUCT_IMAGES = 24;
export const MAX_PRODUCT_IMAGE_URL_LEN = 500;

/**
 * Validates a product photo URL for Firestore storage (https:// or bundled /image/ path).
 * Rejects javascript:, data:, http:, and oversized URLs. Automatically converts Google Drive
 * share links into direct high-resolution thumbnail URLs so pasted Drive links render inline.
 */
export function normalizeProductImageUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Please paste an image URL.");
  }
  if (trimmed.length > MAX_PRODUCT_IMAGE_URL_LEN) {
    throw new Error(`Image URL must be ${MAX_PRODUCT_IMAGE_URL_LEN} characters or fewer.`);
  }
  if (trimmed.startsWith("/image/")) {
    return trimmed;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Please enter a valid https:// image URL or Google Drive share link.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only https:// image links are allowed.");
  }
  if (parsed.hostname === "drive.google.com") {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get("id");
    const fileId = fileMatch?.[1] ?? (idParam && /^[a-zA-Z0-9_-]+$/.test(idParam) ? idParam : null);
    if (fileId) {
      return `https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`;
    }
  }
  return parsed.toString();
}

/**
 * Validates an optional courier tracking URL (returns "" when blank, otherwise https:// URL <= 300 chars).
 */
export function normalizeTrackingUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length > BLUEPRINT_LIMITS.trackingUrlMax) {
    throw new Error(`Tracking link must be ${BLUEPRINT_LIMITS.trackingUrlMax} characters or fewer.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Please enter a valid https:// tracking link (or leave blank).");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Tracking link must start with https://");
  }
  return parsed.toString();
}

/**
 * Validates a Ritual Reel video URL for Firestore storage:
 * - blank "" clears the video (poster-only fallback)
 * - safe bundled local path starting with /image/ or /video/ (no .., ?, #, or whitespace)
 * - https:// direct video URL or Google Drive share link (converted to direct download endpoint)
 */
export function normalizeReelVideoUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length > BLUEPRINT_LIMITS.reelVideoUrlMax) {
    throw new Error(`Video URL must be ${BLUEPRINT_LIMITS.reelVideoUrlMax} characters or fewer.`);
  }
  if (trimmed.startsWith("/image/") || trimmed.startsWith("/video/")) {
    if (trimmed.includes("..") || /[?#\s]/.test(trimmed)) {
      throw new Error("Local video path must not contain '..', query strings, fragments, or spaces.");
    }
    return trimmed;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Please enter a valid https:// video URL, bundled /image/ path, or leave blank.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only https:// video links are allowed.");
  }
  if (parsed.hostname === "drive.google.com") {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get("id");
    const fileId = fileMatch?.[1] ?? (idParam && /^[a-zA-Z0-9_-]+$/.test(idParam) ? idParam : null);
    if (fileId) {
      return `https://drive.google.com/uc?export=download&id=${fileId}`;
    }
  }
  return parsed.toString();
}

export function getFriendlyFirestoreMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.toLowerCase().includes("quota exceeded")) {
    return "Daily database quota exceeded. Please try again after midnight Pacific or upgrade the Firebase plan.";
  }
  if (raw.toLowerCase().includes("permission") || raw.includes("insufficient permissions")) {
    return "Access denied by security rules. Please verify your signed-in account and inputs.";
  }
  if (raw.toLowerCase().includes("offline")) {
    return "Unable to reach Firebase right now. Please check your internet connection.";
  }
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === "string") {
      if (parsed.error.toLowerCase().includes("permission")) {
        return "Permission denied. Make sure you are signed in with your authorized admin Google account.";
      }
      return parsed.error;
    }
  } catch {
    // Plain error message
  }
  return raw || fallback;
}
