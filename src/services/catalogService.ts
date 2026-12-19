import { DIVISIONS } from "../data/divisions";
import { ALL_PRODUCTS, FEATURED_SKUS } from "../data/products";
import type { Division, Product, ProductStatus, SortOption } from "../types";
import { filterAndSortProducts, getDivisionProductTypes, searchProducts } from "../utils/catalogLogic";
import { apiRequest } from "./apiClient";

interface LiveCatalogOverride {
  readonly sku: string;
  readonly status: ProductStatus;
  readonly priceINR: number;
}

let liveProducts: Product[] = ALL_PRODUCTS.map((p) => ({ ...p }));
let liveDivisions: Division[] = DIVISIONS.map((d) => ({ ...d }));

function recomputeDivisionBounds(products: readonly Product[]): Division[] {
  return DIVISIONS.map((d) => {
    const activePrices = products
      .filter((p) => p.divisionId === d.id && p.status === "live" && p.priceINR > 0)
      .map((p) => p.priceINR);
    if (activePrices.length === 0) return { ...d };
    return {
      ...d,
      minPrice: Math.min(...activePrices),
      maxPrice: Math.max(...activePrices),
    };
  });
}

function applyOverrides(items: readonly LiveCatalogOverride[]): void {
  const bySku = new Map<string, LiveCatalogOverride>();
  for (const item of items) {
    bySku.set(item.sku, item);
  }
  liveProducts = ALL_PRODUCTS.map((base) => {
    const override = bySku.get(base.sku);
    if (!override) return { ...base };
    return {
      ...base,
      status: override.status,
      priceINR: override.priceINR,
    };
  });
  liveDivisions = recomputeDivisionBounds(liveProducts);
}

export const catalogService = {
  async hydrateFromServer(): Promise<boolean> {
    try {
      const res = await apiRequest<{ ok: true; items: LiveCatalogOverride[] }>(
        "/api/catalog/live-summary",
      );
      if (Array.isArray(res.items) && res.items.length > 0) {
        applyOverrides(res.items);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },

  applySingleOverride(sku: string, status: ProductStatus, priceINR: number): void {
    liveProducts = liveProducts.map((p) => (p.sku === sku ? { ...p, status, priceINR } : p));
    liveDivisions = recomputeDivisionBounds(liveProducts);
  },

  getAllDivisions(): readonly Division[] {
    return liveDivisions;
  },

  getDivisionById(divisionId: string): Division | undefined {
    return liveDivisions.find((d) => d.id === divisionId);
  },

  getAllProducts(): readonly Product[] {
    return liveProducts;
  },

  getProductBySku(sku: string): Product | undefined {
    const padded = sku.padStart(3, "0");
    return liveProducts.find((p) => p.sku === padded || p.sku === sku);
  },

  getFeaturedProducts(): Product[] {
    return FEATURED_SKUS.map((sku) => liveProducts.find((p) => p.sku === sku)).filter(
      (p): p is Product => Boolean(p),
    );
  },

  getRelatedProducts(product: Product, limit = 4): Product[] {
    return liveProducts
      .filter((p) => p.divisionId === product.divisionId && p.sku !== product.sku)
      .slice(0, limit);
  },

  queryDivisionProducts(
    divisionId: string,
    typeFilter = "all",
    sort: SortOption = "sku",
  ): Product[] {
    return filterAndSortProducts(liveProducts, { divisionId, typeFilter, sort });
  },

  getTypesForDivision(divisionId: string): string[] {
    return getDivisionProductTypes(liveProducts, divisionId);
  },

  search(query: string, limit = 12): Product[] {
    return searchProducts(liveProducts, query, limit);
  },
};
