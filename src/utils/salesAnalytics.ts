import type { OrderRequestPayload } from "../types";

export interface SalesAnalyticsBar {
  readonly label: string;
  readonly count: number;
  readonly value: number;
  readonly pct: number;
}

export interface TopProductMetric {
  readonly sku: string;
  readonly name: string;
  readonly units: number;
  readonly revenueINR: number;
}

export interface SalesAnalyticsSummary {
  readonly activeOrderCount: number;
  readonly totalRevenueINR: number;
  readonly averageOrderValueINR: number;
  readonly statusBreakdown: readonly SalesAnalyticsBar[];
  readonly divisionBreakdown: readonly SalesAnalyticsBar[];
  readonly topProducts: readonly TopProductMetric[];
}

const STATUS_ORDER: ReadonlyArray<NonNullable<OrderRequestPayload["status"]>> = [
  "pending",
  "confirmed",
  "packed",
  "dispatched",
  "delivered",
  "cancelled",
];

/**
 * Computes pure client-side sales analytics from already-loaded orders
 * without incurring any additional Firestore reads.
 */
export function computeSalesAnalytics(
  orders: readonly OrderRequestPayload[],
  getDivisionName: (sku: string) => string,
): SalesAnalyticsSummary {
  const activeOrders = orders.filter((o) => o.status !== "cancelled");
  const totalRevenueINR = activeOrders.reduce((sum, o) => sum + o.totalINR, 0);
  const averageOrderValueINR =
    activeOrders.length > 0 ? Math.round(totalRevenueINR / activeOrders.length) : 0;

  const statusCounts = new Map<string, { count: number; value: number }>();
  for (const st of STATUS_ORDER) {
    statusCounts.set(st, { count: 0, value: 0 });
  }
  for (const order of orders) {
    const st = order.status ?? "pending";
    const cur = statusCounts.get(st) ?? { count: 0, value: 0 };
    statusCounts.set(st, { count: cur.count + 1, value: cur.value + order.totalINR });
  }
  const maxStatusCount = Math.max(1, ...Array.from(statusCounts.values()).map((v) => v.count));
  const statusBreakdown: SalesAnalyticsBar[] = STATUS_ORDER.map((st) => {
    const entry = statusCounts.get(st) ?? { count: 0, value: 0 };
    return {
      label: st,
      count: entry.count,
      value: entry.value,
      pct: orders.length > 0 ? Math.round((entry.count / maxStatusCount) * 100) : 0,
    };
  });

  const divisionMap = new Map<string, { count: number; value: number }>();
  const productMap = new Map<string, { name: string; units: number; revenueINR: number }>();

  for (const order of activeOrders) {
    for (const item of order.items) {
      const divName = getDivisionName(item.sku);
      const divCur = divisionMap.get(divName) ?? { count: 0, value: 0 };
      divisionMap.set(divName, {
        count: divCur.count + item.quantity,
        value: divCur.value + item.lineTotalINR,
      });

      const prodCur = productMap.get(item.sku) ?? {
        name: item.name,
        units: 0,
        revenueINR: 0,
      };
      productMap.set(item.sku, {
        name: item.name,
        units: prodCur.units + item.quantity,
        revenueINR: prodCur.revenueINR + item.lineTotalINR,
      });
    }
  }

  const sortedDivisions = Array.from(divisionMap.entries()).sort((a, b) => b[1].value - a[1].value);
  const maxDivValue = Math.max(1, ...sortedDivisions.map(([, v]) => v.value));
  const divisionBreakdown: SalesAnalyticsBar[] = sortedDivisions.slice(0, 6).map(([label, v]) => ({
    label,
    count: v.count,
    value: v.value,
    pct: Math.round((v.value / maxDivValue) * 100),
  }));

  const topProducts: TopProductMetric[] = Array.from(productMap.entries())
    .sort((a, b) => b[1].revenueINR - a[1].revenueINR || b[1].units - a[1].units)
    .slice(0, 5)
    .map(([sku, v]) => ({
      sku,
      name: v.name,
      units: v.units,
      revenueINR: v.revenueINR,
    }));

  return {
    activeOrderCount: activeOrders.length,
    totalRevenueINR,
    averageOrderValueINR,
    statusBreakdown,
    divisionBreakdown,
    topProducts,
  };
}
