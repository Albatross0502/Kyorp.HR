import test from "node:test";
import assert from "node:assert/strict";
import {
  BLUEPRINT_PATTERNS,
  buildOrderSheetsPayload,
  buildOrderTrackingKey,
  buildSubscriberKey,
  computeAuthoritativeOrderDraft,
  expandOutboxPayloadForAppsScript,
  generateEventId,
  generateKyorpRef,
  isValidAppsScriptUrl,
  normalizeProductImageUrl,
  normalizeReelVideoUrl,
  normalizeTrackingUrl,
} from "./firebaseLogic";
import { computeSalesAnalytics } from "../utils/salesAnalytics";
import type { OrderRequestPayload, Product } from "../types";

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: "prod-001",
    sku: "001",
    skuNum: 1,
    name: "Kumkumadi Glow Elixir",
    formulation: "Saffron botanical serum",
    divisionId: "skin-science",
    divisionName: "Skin Science",
    type: "Serum",
    status: "live",
    priceINR: 1200,
    tone: "#1B2A22",
    images: [],
    primaryImage: null,
  },
  {
    id: "prod-002",
    sku: "002",
    skuNum: 2,
    name: "Bakuchiol Barrier Cream",
    formulation: "Clinical phyto-retinol",
    divisionId: "skin-science",
    divisionName: "Skin Science",
    type: "Cream",
    status: "live",
    priceINR: 850,
    tone: "#1B2A22",
    images: [],
    primaryImage: null,
  },
  {
    id: "prod-400",
    sku: "400",
    skuNum: 400,
    name: "Upcoming Peptide Gel",
    formulation: "In R&D",
    divisionId: "skin-science",
    divisionName: "Skin Science",
    type: "Gel",
    status: "development",
    priceINR: 0,
    tone: "#1B2A22",
    images: [],
    primaryImage: null,
  },
];

test("generateKyorpRef matches blueprint regex for all prefixes", () => {
  const fixedDate = new Date("2026-12-25T10:00:00Z");
  assert.match(generateKyorpRef("ORD", fixedDate), BLUEPRINT_PATTERNS.orderRef);
  assert.match(generateKyorpRef("INST", fixedDate), BLUEPRINT_PATTERNS.enquiryRef);
  assert.match(generateKyorpRef("MSG", fixedDate), BLUEPRINT_PATTERNS.enquiryRef);
  assert.match(generateKyorpRef("SUB", fixedDate), BLUEPRINT_PATTERNS.subRef);
  assert.match(generateKyorpRef("WAIT", fixedDate), BLUEPRINT_PATTERNS.waitlistRef);
  assert.equal(generateKyorpRef("WAIT", fixedDate).length, 23);
  assert.match(generateEventId("order", fixedDate), BLUEPRINT_PATTERNS.safeId);
});

test("buildOrderTrackingKey and buildSubscriberKey produce deterministic 64-hex SHA-256 keys", async () => {
  const k1 = await buildOrderTrackingKey("KY-ORD-20261225-ABC123", "User@Example.com ");
  const k2 = await buildOrderTrackingKey("ky-ord-20261225-abc123", "user@example.com");
  const k3 = await buildOrderTrackingKey("KY-ORD-20261225-ABC123", "other@example.com");
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.match(k1, BLUEPRINT_PATTERNS.lookupKey);

  const sub1 = await buildSubscriberKey("HARDIK@EXAMPLE.COM ");
  const sub2 = await buildSubscriberKey("hardik@example.com");
  assert.equal(sub1, sub2);
  assert.match(sub1, BLUEPRINT_PATTERNS.lookupKey);
});

test("computeAuthoritativeOrderDraft enforces INR shipping threshold (₹1999) and blocks dev SKUs", () => {
  const customer = {
    name: "Aarav Sharma",
    email: "aarav@example.com",
    phone: "+91 98200 12345",
    address: "12 MG Road, Jaipur, Rajasthan 302001",
  };

  // Under ₹1999 -> ₹150 shipping
  const below = computeAuthoritativeOrderDraft([{ sku: "001", qty: 1 }], SAMPLE_PRODUCTS, customer, "INR");
  assert.equal(below.subtotalINR, 1200);
  assert.equal(below.shippingINR, 150);
  assert.equal(below.totalINR, 1350);
  assert.equal(below.dispatchHint, "PIN 302001");
  assert.equal(below.billingCurrency, "INR");

  // >= ₹1999 -> free shipping
  const above = computeAuthoritativeOrderDraft(
    [
      { sku: "001", qty: 1 },
      { sku: "002", qty: 1 },
    ],
    SAMPLE_PRODUCTS,
    customer,
    "USD",
  );
  assert.equal(above.subtotalINR, 2050);
  assert.equal(above.shippingINR, 0);
  assert.equal(above.totalINR, 2050);

  // Build Firestore-safe Sheets payload (NO nested arrays!) and verify expansion for Apps Script
  const sheets = buildOrderSheetsPayload(above, "2026-12-25T10:00:00.000Z");
  assert.equal(sheets.orderRow.length, 15);
  assert.equal(sheets.itemRecords.length, 2);
  assert.equal(Array.isArray(sheets.itemRecords[0]), false);
  assert.equal(sheets.orderRow[11], 2050);

  const expanded = expandOutboxPayloadForAppsScript(sheets as unknown as Record<string, unknown>);
  assert.equal(Array.isArray(expanded.itemRows), true);
  assert.equal((expanded.itemRows as unknown[][]).length, 2);
  assert.equal("itemRecords" in expanded, false);

  // Development SKU must be rejected
  assert.throws(() =>
    computeAuthoritativeOrderDraft([{ sku: "400", qty: 1 }], SAMPLE_PRODUCTS, customer, "INR"),
  );
});

test("isValidAppsScriptUrl strictly accepts only Google Apps Script /exec HTTPS URLs", () => {
  assert.equal(
    isValidAppsScriptUrl("https://script.google.com/macros/s/AKfycb12345/exec"),
    true,
  );
  assert.equal(
    isValidAppsScriptUrl("https://script.google.com/u/0/home/projects/1llLj8IyFH/edit"),
    false,
  );
  assert.equal(isValidAppsScriptUrl("http://script.google.com/macros/s/abc/exec"), false);
  assert.equal(isValidAppsScriptUrl("https://evil.example.com/exec"), false);
});

test("normalizeProductImageUrl accepts https/bundled paths, converts Drive links, and rejects unsafe schemes", () => {
  assert.equal(normalizeProductImageUrl("/image/SERUM.jpeg"), "/image/SERUM.jpeg");
  assert.equal(
    normalizeProductImageUrl("https://cdn.example.com/photo.jpg"),
    "https://cdn.example.com/photo.jpg",
  );
  assert.equal(
    normalizeProductImageUrl("https://drive.google.com/file/d/1AbCdEf_123-xyz/view?usp=sharing"),
    "https://drive.google.com/thumbnail?id=1AbCdEf_123-xyz&sz=w1200",
  );
  assert.equal(
    normalizeProductImageUrl("https://drive.google.com/open?id=9ZyXwV_456"),
    "https://drive.google.com/thumbnail?id=9ZyXwV_456&sz=w1200",
  );
  assert.throws(() => normalizeProductImageUrl("http://example.com/photo.jpg"));
  assert.throws(() => normalizeProductImageUrl("data:image/png;base64,AAAA"));
  assert.throws(() => normalizeProductImageUrl("javascript:alert(1)"));
  assert.throws(() => normalizeProductImageUrl("   "));
});

test("normalizeTrackingUrl allows blank or https URLs and rejects insecure schemes", () => {
  assert.equal(normalizeTrackingUrl(""), "");
  assert.equal(normalizeTrackingUrl("   "), "");
  assert.equal(
    normalizeTrackingUrl("https://track.bluedart.com/track/12345"),
    "https://track.bluedart.com/track/12345",
  );
  assert.throws(() => normalizeTrackingUrl("http://track.bluedart.com/123"));
  assert.throws(() => normalizeTrackingUrl("not-a-url"));
});

test("normalizeReelVideoUrl validates blank, bundled paths, https URLs, and Drive links while blocking unsafe input", () => {
  assert.equal(normalizeReelVideoUrl(""), "");
  assert.equal(normalizeReelVideoUrl("   "), "");
  assert.equal(
    normalizeReelVideoUrl("/image/WhatsApp%20Video%202026-10-31%20at%208.06.22%20AM.mp4"),
    "/image/WhatsApp%20Video%202026-10-31%20at%208.06.22%20AM.mp4",
  );
  assert.equal(normalizeReelVideoUrl("/video/saffron.mp4"), "/video/saffron.mp4");
  assert.equal(
    normalizeReelVideoUrl("https://cdn.kyorp.com/reels/saffron.mp4"),
    "https://cdn.kyorp.com/reels/saffron.mp4",
  );
  assert.equal(
    normalizeReelVideoUrl("https://drive.google.com/file/d/1AbCdEf_123-xyz/view?usp=sharing"),
    "https://drive.google.com/uc?export=download&id=1AbCdEf_123-xyz",
  );
  assert.throws(() => normalizeReelVideoUrl("/image/../secret.mp4"));
  assert.throws(() => normalizeReelVideoUrl("/image/clip.mp4?x=1"));
  assert.throws(() => normalizeReelVideoUrl("/image/has space.mp4"));
  assert.throws(() => normalizeReelVideoUrl("http://cdn.kyorp.com/reels/saffron.mp4"));
  assert.throws(() => normalizeReelVideoUrl("javascript:alert(1)"));
  assert.throws(() => normalizeReelVideoUrl("data:video/mp4;base64,AAAA"));
});

test("computeSalesAnalytics excludes cancelled orders from revenue and ranks divisions/products", () => {
  const sampleOrders: OrderRequestPayload[] = [
    {
      referenceId: "KY-ORD-20261225-AAAAAA",
      createdAt: "2026-12-25T10:00:00Z",
      status: "confirmed",
      submissionMode: "server_saved",
      currencyPreference: "INR",
      billingCurrency: "INR",
      customer: { name: "A", email: "a@example.com", phone: "9876543210", address: "Jaipur 302001" },
      items: [
        { productId: "p1", sku: "001", name: "Elixir", quantity: 2, unitPriceINR: 1000, lineTotalINR: 2000 },
      ],
      subtotalINR: 2000,
      shippingINR: 0,
      totalINR: 2000,
    },
    {
      referenceId: "KY-ORD-20261225-BBBBBB",
      createdAt: "2026-12-25T11:00:00Z",
      status: "cancelled",
      submissionMode: "server_saved",
      currencyPreference: "INR",
      billingCurrency: "INR",
      customer: { name: "B", email: "b@example.com", phone: "9876543210", address: "Delhi 110001" },
      items: [
        { productId: "p2", sku: "002", name: "Cream", quantity: 5, unitPriceINR: 500, lineTotalINR: 2500 },
      ],
      subtotalINR: 2500,
      shippingINR: 0,
      totalINR: 2500,
    },
    {
      referenceId: "KY-ORD-20261225-CCCCCC",
      createdAt: "2026-12-25T12:00:00Z",
      status: "pending",
      submissionMode: "server_saved",
      currencyPreference: "INR",
      billingCurrency: "INR",
      customer: { name: "C", email: "c@example.com", phone: "9876543210", address: "Mumbai 400001" },
      items: [
        { productId: "p3", sku: "101", name: "Mist", quantity: 1, unitPriceINR: 1000, lineTotalINR: 1000 },
      ],
      subtotalINR: 1000,
      shippingINR: 150,
      totalINR: 1150,
    },
  ];
  const analytics = computeSalesAnalytics(sampleOrders, (sku) =>
    sku.startsWith("0") ? "Skin Science" : "Body Science",
  );
  assert.equal(analytics.activeOrderCount, 2);
  assert.equal(analytics.totalRevenueINR, 3150);
  assert.equal(analytics.averageOrderValueINR, 1575);
  assert.equal(analytics.divisionBreakdown[0]?.label, "Skin Science");
  assert.equal(analytics.topProducts[0]?.sku, "001");
  assert.equal(analytics.statusBreakdown.find((s) => s.label === "cancelled")?.count, 1);
});
