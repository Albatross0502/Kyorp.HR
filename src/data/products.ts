import type { Product } from "../types";
import { DIVISIONS } from "./divisions";
import { RAW_VERBATIM_SKUS } from "./rawProducts";
import { SKU_IMAGE_MAP, getProductImageUrl } from "./imageMap";

export const ALL_PRODUCTS: readonly Product[] = RAW_VERBATIM_SKUS.map(([skuNum, name, formulation, type]) => {
  const sku = String(skuNum).padStart(3, "0");

  const div =
    DIVISIONS.find((d) => {
      const [start, end] = d.range.split("–").map((n) => parseInt(n, 10));
      return skuNum >= start && skuNum <= end;
    }) ?? DIVISIONS[0];

  let priceINR = 0;
  if (div.status === "live") {
    const spread = div.maxPrice - div.minPrice;
    const hashVal = (skuNum * 37 + name.length * 19) % 100;
    const rawPrice = div.minPrice + Math.floor(spread * (hashVal / 100));
    priceINR = Math.round(rawPrice / 50) * 50 - 1;
    if (priceINR < div.minPrice) priceINR = div.minPrice;
  }

  const rawFiles = SKU_IMAGE_MAP[sku] ?? [];
  const images = rawFiles.map((f) => getProductImageUrl(f));

  return {
    id: `kyorp-sku-${sku}`,
    sku,
    skuNum,
    name,
    formulation,
    divisionId: div.id,
    divisionName: div.name,
    type,
    status: div.status,
    priceINR,
    tone: div.tone,
    images,
    primaryImage: images[0] ?? null,
  };
});

export const FEATURED_SKUS: readonly string[] = [
  "001",
  "076",
  "077",
  "101",
  "133",
  "167",
  "181",
  "205",
];
