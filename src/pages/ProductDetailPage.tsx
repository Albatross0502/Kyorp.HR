import React, { useEffect, useState } from "react";
import { ChevronDown, Heart, Minus, Plus } from "lucide-react";
import { useApp } from "../context/AppContext";
import { catalogService } from "../services/catalogService";
import { formatPriceWithPreference } from "../utils/formatters";
import { ProductCard } from "../components/ProductCard";
import { ProductMedia } from "../components/ProductMedia";

export const ProductDetailPage: React.FC = () => {
  const { route, navigate, addToCart, toggleWishlist, wishlist, showToast, curr, t } = useApp();
  const skuParam = route.params.sku || "001";
  const product = catalogService.getProductBySku(skuParam) ?? catalogService.getAllProducts()[0];

  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [qty, setQty] = useState(1);
  const [openAccordion, setOpenAccordion] = useState<string | null>("formulation");

  useEffect(() => {
    setSelectedImageIdx(0);
    setQty(1);
    setOpenAccordion("formulation");
  }, [product.sku]);

  const isWished = wishlist.includes(product.sku);
  const price = formatPriceWithPreference(product.priceINR, curr);
  const related = catalogService.getRelatedProducts(product, 4);
  const activeImage = product.images[selectedImageIdx] ?? product.primaryImage;

  const accordions = [
    {
      id: "formulation",
      title: "Formulation & Rationale",
      content: `${product.formulation}. Listed under ${product.divisionName} (SKU ${product.sku}). Detailed INCI ingredient lists, clinical dossiers, and usage specifications are not yet published in this Phase 1 catalog preview and will sync from the Phase 2 product database.`,
    },
    {
      id: "pillars",
      title: "The Four Pillars",
      content:
        "Ancient Indian Ayurveda × Modern Dermatological & Cosmetic Science × Clinical Validation × Original Purity.",
    },
    {
      id: "dispatch",
      title: "Dispatch & Handling",
      content:
        "Order requests in Phase 1 are drafted locally in your browser without online card charging. Live dispatch confirmation activates in Phase 2.",
    },
  ];

  return (
    <div className="py-8 lg:py-14">
      <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
        {/* Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="mb-8 flex flex-wrap items-center gap-2 text-[12px] text-[#575046]"
        >
          <a
            href="#home"
            onClick={(e) => {
              e.preventDefault();
              navigate("#home");
            }}
            className="hover:text-[#12100E]"
          >
            Home
          </a>
          <span aria-hidden="true">/</span>
          <a
            href="#collections"
            onClick={(e) => {
              e.preventDefault();
              navigate("#collections");
            }}
            className="hover:text-[#12100E]"
          >
            Collections
          </a>
          <span aria-hidden="true">/</span>
          <a
            href={`#category?d=${product.divisionId}`}
            onClick={(e) => {
              e.preventDefault();
              navigate(`#category?d=${product.divisionId}`);
            }}
            className="hover:text-[#12100E]"
          >
            {product.divisionName}
          </a>
          <span aria-hidden="true">/</span>
          <span className="font-medium text-[#12100E]">{product.name}</span>
        </nav>

        {/* Contiguous PDP Layout */}
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-14">
          {/* Left Gallery */}
          <div className="lg:col-span-7 lg:sticky lg:top-24">
            <div className="overflow-hidden border border-[#12100E]/12 bg-[#0C0B0A]">
              <ProductMedia
                src={activeImage}
                alt={`${product.name} — view ${selectedImageIdx + 1}`}
                tone={product.tone}
                sku={product.sku}
                priority
                className="aspect-[4/3] w-full"
              />
            </div>

            {product.images.length > 1 && (
              <div className="no-scrollbar mt-3 flex gap-2.5 overflow-x-auto pb-1">
                {product.images.slice(0, 8).map((imgUrl, idx) => {
                  const active = idx === selectedImageIdx;
                  return (
                    <button
                      key={imgUrl}
                      type="button"
                      onClick={() => setSelectedImageIdx(idx)}
                      aria-label={`Show image ${idx + 1} of ${product.name}`}
                      aria-pressed={active}
                      className={`h-16 w-20 shrink-0 overflow-hidden border transition-colors ${
                        active ? "border-[#B98A3E]" : "border-[#12100E]/15 opacity-75 hover:opacity-100"
                      }`}
                    >
                      <img
                        src={imgUrl}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Purchase Module */}
          <div className="lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="font-medium text-[#8A6220] tabular-nums">
                SKU {product.sku} · {product.type.toUpperCase()}
              </span>
              <span
                className={`font-medium ${
                  product.status === "live" ? "text-[#1B2A22]" : "text-[#8A6220]"
                }`}
              >
                {product.status === "live" ? "Available for Order Request" : "In Development"}
              </span>
            </div>

            <h1 className="mt-3 font-serif-display text-[clamp(2rem,3.4vw,2.9rem)] font-medium leading-[1.12] text-[#12100E]">
              {product.name}
            </h1>

            <p className="mt-3 text-[15px] leading-[1.65] text-[#575046]">{product.formulation}</p>

            <div className="mt-6 border-y border-[#12100E]/12 py-5">
              <div className="font-serif-display text-[34px] font-medium leading-none text-[#12100E] tabular-nums">
                {price.primary}
              </div>
              {price.note && <p className="mt-2 text-[12px] text-[#8A6220]">{price.note}</p>}
            </div>

            {/* Actions */}
            <div className="mt-6 flex flex-wrap items-stretch gap-3">
              {product.status === "live" && (
                <div className="flex h-12 items-center border border-[#12100E]/25 bg-[#FBF8F2]">
                  <button
                    type="button"
                    onClick={() => setQty((prev) => Math.max(1, prev - 1))}
                    aria-label="Decrease quantity"
                    className="flex h-full w-11 items-center justify-center text-[#12100E] hover:bg-[#EDE5D4]"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span
                    aria-live="polite"
                    className="w-10 text-center text-[14px] font-medium text-[#12100E] tabular-nums"
                  >
                    {qty}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQty((prev) => prev + 1)}
                    aria-label="Increase quantity"
                    className="flex h-full w-11 items-center justify-center text-[#12100E] hover:bg-[#EDE5D4]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}

              {product.status === "live" ? (
                <button
                  type="button"
                  onClick={() => addToCart(product.sku, qty)}
                  className="h-12 flex-1 whitespace-nowrap bg-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#F6F1E7] transition-colors hover:bg-[#1B2A22]"
                >
                  Add to Order Request
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    showToast(`Interest noted locally for ${product.name} (live notifications activate in Phase 2).`)
                  }
                  className="h-12 flex-1 whitespace-nowrap border border-[#12100E] px-6 text-[13px] font-medium text-[#12100E] transition-colors hover:bg-[#12100E] hover:text-[#F6F1E7]"
                >
                  Register Local Interest Note
                </button>
              )}

              <button
                type="button"
                onClick={() => toggleWishlist(product.sku)}
                aria-pressed={isWished}
                aria-label={isWished ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
                className={`flex h-12 w-12 shrink-0 items-center justify-center border transition-colors ${
                  isWished
                    ? "border-[#9A4B3A] bg-[#9A4B3A]/10 text-[#9A4B3A]"
                    : "border-[#12100E]/25 text-[#12100E] hover:border-[#12100E]"
                }`}
              >
                <Heart className="h-5 w-5" fill={isWished ? "currentColor" : "none"} aria-hidden="true" />
              </button>
            </div>

            {/* Accordions */}
            <div className="mt-8 divide-y divide-[#12100E]/12 border-y border-[#12100E]/12">
              {accordions.map((item) => {
                const isOpen = openAccordion === item.id;
                return (
                  <div key={item.id}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenAccordion(isOpen ? null : item.id)}
                      className="flex w-full items-center justify-between gap-4 py-4 text-left text-[14px] font-medium text-[#12100E]"
                    >
                      <span>{item.title}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-[#8A6220] transition-transform duration-150 ${
                          isOpen ? "rotate-180" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-4 text-[14px] leading-[1.65] text-[#575046]">
                        {item.content}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Related Formulations */}
        {related.length > 0 && (
          <section className="mt-20 border-t border-[#12100E]/12 pt-14">
            <h2 className="font-serif-display text-[30px] font-normal text-[#12100E]">
              {t("complete_ritual")}
            </h2>
            <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {related.map((item) => (
                <ProductCard key={item.id} product={item} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
