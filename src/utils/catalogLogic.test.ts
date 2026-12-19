import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateCartTotals,
  filterAndSortProducts,
  getDivisionProductTypes,
  searchProducts,
  upsertCartItem,
} from "./catalogLogic";
import {
  validateContactForm,
  validateInstitutionalForm,
  validateNewsletterEmail,
  validateOrderForm,
} from "./validators";
import { formatPriceWithPreference } from "./formatters";
import type { Product } from "../types";

const SAMPLE: readonly Product[] = [
  {
    id: "kyorp-sku-001",
    sku: "001",
    skuNum: 1,
    name: "Kyorp Saffron Radiance Serum",
    formulation: "Radiance serum",
    divisionId: "skin-science",
    divisionName: "Skin Science",
    type: "serum",
    status: "live",
    priceINR: 1899,
    tone: "#1B2A22",
    images: [],
    primaryImage: null,
  },
  {
    id: "kyorp-sku-076",
    sku: "076",
    skuNum: 76,
    name: "DERMALOCK™ Barrier Repair Cream",
    formulation: "Hero barrier-repair cream / biomimetic lipid system",
    divisionId: "skin-science",
    divisionName: "Skin Science",
    type: "cream",
    status: "live",
    priceINR: 2499,
    tone: "#1B2A22",
    images: [],
    primaryImage: null,
  },
  {
    id: "kyorp-sku-263",
    sku: "263",
    skuNum: 263,
    name: "Clinical 10% Niacinamide + 1% Zinc",
    formulation: "Concentrated sebum and blemish balancing serum",
    divisionId: "clinical-dermatology",
    divisionName: "Clinical Dermatology",
    type: "serum",
    status: "development",
    priceINR: 0,
    tone: "#3E4957",
    images: [],
    primaryImage: null,
  },
];

test("searchProducts prioritizes exact SKU matches", () => {
  const hits = searchProducts(SAMPLE, "076");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].sku, "076");
});

test("searchProducts matches by division name and keyword", () => {
  assert.equal(searchProducts(SAMPLE, "clinical").length, 1);
  assert.equal(searchProducts(SAMPLE, "saffron")[0].sku, "001");
  assert.equal(searchProducts(SAMPLE, "nonexistent-xyz").length, 0);
});

test("filterAndSortProducts filters by division, type, and sorts accurately", () => {
  const byPriceAsc = filterAndSortProducts(SAMPLE, {
    divisionId: "skin-science",
    sort: "price-asc",
  });
  assert.deepEqual(
    byPriceAsc.map((p) => p.sku),
    ["001", "076"],
  );

  const byPriceDesc = filterAndSortProducts(SAMPLE, {
    divisionId: "skin-science",
    sort: "price-desc",
  });
  assert.deepEqual(
    byPriceDesc.map((p) => p.sku),
    ["076", "001"],
  );

  const onlyCream = filterAndSortProducts(SAMPLE, {
    divisionId: "skin-science",
    typeFilter: "cream",
  });
  assert.equal(onlyCream.length, 1);
  assert.equal(onlyCream[0].sku, "076");
});

test("getDivisionProductTypes returns sorted unique types with all first", () => {
  assert.deepEqual(getDivisionProductTypes(SAMPLE, "skin-science"), ["all", "cream", "serum"]);
});

test("calculateCartTotals applies free shipping threshold and excludes development SKUs", () => {
  const below = calculateCartTotals([{ sku: "001", qty: 1 }, { sku: "263", qty: 2 }], SAMPLE, 1999, 150);
  assert.equal(below.itemCount, 1);
  assert.equal(below.subtotalINR, 1899);
  assert.equal(below.shippingINR, 150);
  assert.equal(below.totalINR, 2049);
  assert.equal(below.qualifiesForFreeShipping, false);
  assert.equal(below.remainingForFreeShippingINR, 100);

  const above = calculateCartTotals([{ sku: "076", qty: 1 }], SAMPLE, 1999, 150);
  assert.equal(above.subtotalINR, 2499);
  assert.equal(above.shippingINR, 0);
  assert.equal(above.totalINR, 2499);
  assert.equal(above.qualifiesForFreeShipping, true);
});

test("upsertCartItem adds, increments, decrements, and removes cleanly", () => {
  let cart = upsertCartItem([], "001", 1);
  assert.deepEqual(cart, [{ sku: "001", qty: 1 }]);
  cart = upsertCartItem(cart, "001", 2);
  assert.deepEqual(cart, [{ sku: "001", qty: 3 }]);
  cart = upsertCartItem(cart, "001", -3);
  assert.deepEqual(cart, []);
});

test("formatPriceWithPreference keeps INR authoritative without fabricating FX rates", () => {
  const usd = formatPriceWithPreference(1899, "USD");
  assert.equal(usd.primary, "₹1,899");
  assert.ok(usd.note?.includes("USD"));
  assert.equal(formatPriceWithPreference(0, "INR").primary, "In Development");
});

test("form validators enforce required fields, email, phone, and min length", () => {
  assert.equal(validateOrderForm({ name: "A", phone: "123", email: "bad", address: "short" }).valid, false);
  assert.equal(
    validateOrderForm({
      name: "Asha Mehta",
      phone: "+91 98200 12345",
      email: "asha@example.com",
      address: "12 Civil Lines, Jaipur, Rajasthan 302006",
    }).valid,
    true,
  );

  assert.equal(
    validateInstitutionalForm({
      organisationName: "",
      contactPerson: "",
      email: "nope",
      phone: "abc",
      requirements: "hi",
    }).valid,
    false,
  );

  assert.equal(
    validateContactForm({
      name: "Rohan",
      email: "rohan@domain.com",
      phone: "",
      message: "Looking for formulation details for our clinic.",
    }).valid,
    true,
  );

  assert.equal(validateNewsletterEmail("invalid").valid, false);
  assert.equal(validateNewsletterEmail("reader@kyorp.com").valid, true);
});
