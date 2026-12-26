import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { DIVISIONS } from "../data/divisions";
import { ALL_PRODUCTS, FEATURED_SKUS } from "../data/products";
import type { Division, Product, ProductStatus, SortOption } from "../types";
import { filterAndSortProducts, getDivisionProductTypes, searchProducts } from "../utils/catalogLogic";
import { OperationType, db, handleFirestoreError, testConnection } from "./firebase";

export interface LiveCatalogOverride {
  readonly sku: string;
  readonly status: ProductStatus;
  readonly priceINR: number;
}

let liveProducts: Product[] = ALL_PRODUCTS.map((p) => ({ ...p }));
let liveDivisions: Division[] = DIVISIONS.map((d) => ({ ...d }));
let inflightHydration: Promise<boolean> | null = null;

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
  hydrateFromServer(): Promise<boolean> {
    if (inflightHydration) return inflightHydration;
    inflightHydration = (async () => {
      void testConnection();
      const path = "catalogOverrides";
      try {
        const snap = await getDocs(
          query(
            collection(db, path),
            where("status", "in", ["live", "development"]),
            limit(500),
          ),
        );
        if (snap.empty) {
          return false;
        }
        const overrides: LiveCatalogOverride[] = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          if (
            typeof d.sku === "string" &&
            (d.status === "live" || d.status === "development") &&
            typeof d.priceINR === "number"
          ) {
            overrides.push({
              sku: d.sku,
              status: d.status,
              priceINR: Math.round(d.priceINR),
            });
          }
        });
        if (overrides.length > 0) {
          applyOverrides(overrides);
          return true;
        }
        return false;
      } catch (error) {
        // Log structured diagnostics without blocking storefront rendering
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch {
          // Non-fatal on initial storefront boot
        }
        return false;
      } finally {
        inflightHydration = null;
      }
    })();
    return inflightHydration;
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

  getRelatedProducts(product: Product, limitCount = 4): Product[] {
    return liveProducts
      .filter((p) => p.divisionId === product.divisionId && p.sku !== product.sku)
      .slice(0, limitCount);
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

  search(searchQuery: string, limitCount = 12): Product[] {
    return searchProducts(liveProducts, searchQuery, limitCount);
  },
};
