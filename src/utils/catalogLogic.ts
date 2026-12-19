import type { CartItem, Product, SortOption } from "../types";

export interface CartTotals {
  readonly itemCount: number;
  readonly subtotalINR: number;
  readonly shippingINR: number;
  readonly totalINR: number;
  readonly qualifiesForFreeShipping: boolean;
  readonly remainingForFreeShippingINR: number;
}

export function searchProducts(
  products: readonly Product[],
  rawQuery: string,
  limit = 12,
): Product[] {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 1) return [];

  const exactSku: Product[] = [];
  const prefixMatches: Product[] = [];
  const otherMatches: Product[] = [];

  for (const p of products) {
    const skuMatch = p.sku.toLowerCase() === q || String(p.skuNum) === q;
    const nameLower = p.name.toLowerCase();
    const formLower = p.formulation.toLowerCase();
    const divLower = p.divisionName.toLowerCase();
    const typeLower = p.type.toLowerCase();

    if (skuMatch) {
      exactSku.push(p);
    } else if (nameLower.startsWith(q) || p.sku.includes(q)) {
      prefixMatches.push(p);
    } else if (
      nameLower.includes(q) ||
      formLower.includes(q) ||
      divLower.includes(q) ||
      typeLower.includes(q)
    ) {
      otherMatches.push(p);
    }
  }

  return [...exactSku, ...prefixMatches, ...otherMatches].slice(0, limit);
}

export function filterAndSortProducts(
  products: readonly Product[],
  options: {
    readonly divisionId?: string;
    readonly typeFilter?: string;
    readonly sort?: SortOption;
  },
): Product[] {
  const { divisionId, typeFilter = "all", sort = "sku" } = options;

  let result = products.slice();
  if (divisionId) {
    result = result.filter((p) => p.divisionId === divisionId);
  }
  if (typeFilter && typeFilter !== "all") {
    result = result.filter((p) => p.type === typeFilter);
  }

  if (sort === "name") {
    result.sort((a, b) => a.name.localeCompare(b.name));
  } else if (sort === "price-asc") {
    result.sort((a, b) => a.priceINR - b.priceINR || a.skuNum - b.skuNum);
  } else if (sort === "price-desc") {
    result.sort((a, b) => b.priceINR - a.priceINR || a.skuNum - b.skuNum);
  } else {
    result.sort((a, b) => a.skuNum - b.skuNum);
  }

  return result;
}

export function getDivisionProductTypes(products: readonly Product[], divisionId: string): string[] {
  const seen = new Set<string>();
  for (const p of products) {
    if (p.divisionId === divisionId) {
      seen.add(p.type);
    }
  }
  return ["all", ...Array.from(seen).sort()];
}

export function calculateCartTotals(
  cart: readonly CartItem[],
  products: readonly Product[],
  shippingThresholdINR: number,
  flatShippingINR: number,
): CartTotals {
  let itemCount = 0;
  let subtotalINR = 0;

  for (const item of cart) {
    if (item.qty <= 0) continue;
    const prod = products.find((p) => p.sku === item.sku);
    if (!prod || prod.status !== "live") continue;
    itemCount += item.qty;
    subtotalINR += prod.priceINR * item.qty;
  }

  const qualifiesForFreeShipping = subtotalINR >= shippingThresholdINR;
  const shippingINR = itemCount === 0 ? 0 : qualifiesForFreeShipping ? 0 : flatShippingINR;
  const totalINR = subtotalINR + shippingINR;
  const remainingForFreeShippingINR = Math.max(0, shippingThresholdINR - subtotalINR);

  return {
    itemCount,
    subtotalINR,
    shippingINR,
    totalINR,
    qualifiesForFreeShipping,
    remainingForFreeShippingINR,
  };
}

export function upsertCartItem(
  cart: readonly CartItem[],
  sku: string,
  delta: number,
): CartItem[] {
  const next = cart.map((item) => ({ ...item }));
  const existing = next.find((item) => item.sku === sku);
  if (existing) {
    existing.qty += delta;
    if (existing.qty <= 0) {
      return next.filter((item) => item.sku !== sku);
    }
    return next;
  }
  if (delta > 0) {
    next.push({ sku, qty: delta });
  }
  return next;
}
