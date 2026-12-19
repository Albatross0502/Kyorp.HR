import React from "react";
import { Heart, Plus } from "lucide-react";
import type { Product } from "../types";
import { useApp } from "../context/AppContext";
import { formatPriceWithPreference } from "../utils/formatters";
import { ProductMedia } from "./ProductMedia";

interface ProductCardProps {
  readonly product: Product;
  readonly priority?: boolean;
}

export const ProductCard: React.FC<ProductCardProps> = ({ product, priority = false }) => {
  const { wishlist, toggleWishlist, addToCart, navigate, curr } = useApp();
  const isWished = wishlist.includes(product.sku);
  const price = formatPriceWithPreference(product.priceINR, curr);

  const openDetail = () => navigate(`#product?sku=${product.sku}`);

  return (
    <article className="group flex h-full flex-col overflow-hidden border border-[#12100E]/12 bg-[#FBF8F2] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(18,16,14,0.07)]">
      <a
        href={`#product?sku=${product.sku}`}
        onClick={(e) => {
          e.preventDefault();
          openDetail();
        }}
        aria-label={`View ${product.name} details`}
        className="relative block aspect-[4/3] w-full overflow-hidden border-b border-[#12100E]/10 bg-[#0C0B0A]"
      >
        <ProductMedia
          src={product.primaryImage}
          alt={product.name}
          tone={product.tone}
          sku={product.sku}
          priority={priority}
          className="h-full w-full"
        />
        {product.status === "development" && (
          <span className="absolute bottom-2.5 left-2.5 bg-[#12100E]/82 px-2 py-0.5 text-[11px] font-medium tracking-[0.04em] text-[#DFC38D]">
            In Development
          </span>
        )}
      </a>

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex items-center gap-1.5 text-[12px] text-[#575046]">
          <span className="tabular-nums">SKU {product.sku}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate capitalize">{product.type}</span>
        </div>

        <h3 className="mt-1.5 font-serif-display text-[20px] font-medium leading-[1.2] text-[#12100E]">
          <a
            href={`#product?sku=${product.sku}`}
            onClick={(e) => {
              e.preventDefault();
              openDetail();
            }}
            className="line-clamp-2 transition-colors hover:text-[#8A6220]"
          >
            {product.name}
          </a>
        </h3>

        <p className="mb-4 mt-1.5 line-clamp-2 text-[13px] leading-[1.5] text-[#575046]">
          {product.formulation}
        </p>

        <div className="mt-auto flex items-end justify-between gap-3 border-t border-[#12100E]/10 pt-3.5">
          <div className="min-w-0">
            <div className="font-serif-display text-[19px] font-medium leading-none text-[#12100E] tabular-nums">
              {price.primary}
            </div>
            {price.note && (
              <div className="mt-1 truncate text-[10px] text-[#575046]" title={price.note}>
                Billed in INR
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => toggleWishlist(product.sku)}
              aria-pressed={isWished}
              aria-label={isWished ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
              className={`flex h-9 w-9 items-center justify-center border transition-colors ${
                isWished
                  ? "border-[#9A4B3A] bg-[#9A4B3A]/10 text-[#9A4B3A]"
                  : "border-[#12100E]/15 text-[#575046] hover:border-[#12100E] hover:text-[#12100E]"
              }`}
            >
              <Heart className="h-4 w-4" fill={isWished ? "currentColor" : "none"} aria-hidden="true" />
            </button>

            {product.status === "live" ? (
              <button
                type="button"
                onClick={() => addToCart(product.sku, 1)}
                aria-label={`Add ${product.name} to order request`}
                className="inline-flex h-9 items-center gap-1 whitespace-nowrap bg-[#12100E] px-3 text-[12px] font-medium tracking-[0.04em] text-[#F6F1E7] transition-colors hover:bg-[#1B2A22]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add</span>
              </button>
            ) : (
              <a
                href={`#product?sku=${product.sku}`}
                onClick={(e) => {
                  e.preventDefault();
                  openDetail();
                }}
                className="inline-flex h-9 items-center whitespace-nowrap border border-[#12100E]/25 px-3 text-[12px] font-medium text-[#12100E] transition-colors hover:border-[#12100E]"
              >
                Details
              </a>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};
