import React, { useEffect, useMemo, useState } from "react";
import { Bell, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Heart, MessageCircle, Minus, Plus, Share2, X, ZoomIn } from "lucide-react";
import { useApp } from "../context/AppContext";
import { BRAND_CONFIG } from "../data/content";
import { ApiError } from "../services/apiClient";
import { catalogService } from "../services/catalogService";
import { enquiryService } from "../services/enquiryService";
import { formatPriceWithPreference } from "../utils/formatters";
import { ProductCard } from "../components/ProductCard";
import { ProductMedia } from "../components/ProductMedia";

const RECENTLY_VIEWED_KEY = "kyorp_recently_viewed";
const MAX_RECENT_SKUS = 5;

export const ProductDetailPage: React.FC = () => {
  const { route, navigate, addToCart, toggleWishlist, wishlist, showToast, curr, t } = useApp();
  const skuParam = route.params.sku || "001";
  const product = catalogService.getProductBySku(skuParam) ?? catalogService.getAllProducts()[0];

  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [qty, setQty] = useState(1);
  const [openAccordion, setOpenAccordion] = useState<string | null>("formulation");
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [recentSkus, setRecentSkus] = useState<string[]>([]);
  const [waitlistEmail, setWaitlistEmail] = useState("");
  const [waitlistPhone, setWaitlistPhone] = useState("");
  const [waitlistError, setWaitlistError] = useState<string | null>(null);
  const [waitlistBusy, setWaitlistBusy] = useState(false);
  const [waitlistRef, setWaitlistRef] = useState<string | null>(null);

  useEffect(() => {
    setSelectedImageIdx(0);
    setQty(1);
    setOpenAccordion("formulation");
    setLightboxOpen(false);
    setWaitlistError(null);
    setWaitlistRef(null);
    try {
      const raw = window.localStorage.getItem(RECENTLY_VIEWED_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      const prevList = Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [];
      setRecentSkus(prevList.filter((s) => s !== product.sku).slice(0, 4));
      const updated = [product.sku, ...prevList.filter((s) => s !== product.sku)].slice(
        0,
        MAX_RECENT_SKUS,
      );
      window.localStorage.setItem(RECENTLY_VIEWED_KEY, JSON.stringify(updated));
    } catch {
      setRecentSkus([]);
    }
  }, [product.sku]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxOpen(false);
      } else if (e.key === "ArrowLeft" && product.images.length > 1) {
        setSelectedImageIdx((prev) => (prev - 1 + product.images.length) % product.images.length);
      } else if (e.key === "ArrowRight" && product.images.length > 1) {
        setSelectedImageIdx((prev) => (prev + 1) % product.images.length);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxOpen, product.images.length]);

  const isWished = wishlist.includes(product.sku);
  const price = formatPriceWithPreference(product.priceINR, curr);
  const related = catalogService.getRelatedProducts(product, 4);
  const recentlyViewed = useMemo(
    () =>
      recentSkus
        .map((sku) => catalogService.getProductBySku(sku))
        .filter((item): item is NonNullable<typeof item> => Boolean(item)),
    [recentSkus],
  );
  const activeImage = product.images[selectedImageIdx] ?? product.primaryImage;
  const whatsappMessage = `Hello KYORP Concierge, I have a question about ${product.name} (SKU ${product.sku}, ${price.primary}).`;
  const whatsappHref = `https://wa.me/${BRAND_CONFIG.contact.whatsappNumber}?text=${encodeURIComponent(whatsappMessage)}`;

  const handleShareProduct = async () => {
    const shareUrl = window.location.href;
    const shareData = {
      title: `${product.name} — KYORP`,
      text: `${product.name} (SKU ${product.sku}) · ${price.primary}`,
      url: shareUrl,
    };
    try {
      if (typeof navigator.share === "function") {
        await navigator.share(shareData);
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        showToast("Product link copied to clipboard.");
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
    showToast("Copy the page URL from your browser address bar to share.");
  };

  const handleWaitlistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (waitlistBusy) return;
    setWaitlistError(null);
    setWaitlistBusy(true);
    try {
      const res = await enquiryService.joinWaitlist({
        sku: product.sku,
        productName: product.name,
        email: waitlistEmail,
        phone: waitlistPhone,
      });
      setWaitlistRef(res.data.referenceId);
      setWaitlistEmail("");
      setWaitlistPhone("");
      showToast(res.notice);
    } catch (err) {
      setWaitlistError(
        err instanceof ApiError ? err.message : "Could not save your launch request. Please try again.",
      );
    } finally {
      setWaitlistBusy(false);
    }
  };

  const accordions = [
    {
      id: "formulation",
      title: "Formulation & Rationale",
      content: `${product.formulation}. Listed under ${product.divisionName} (SKU ${product.sku}). Detailed INCI ingredient lists, clinical dossiers, and usage specifications are available on request through our concierge.`,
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
        "Order requests are saved directly for our concierge team with no online card charging at checkout. Payment and dispatch confirmation are coordinated separately.",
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
            <div className="group relative overflow-hidden border border-[#12100E]/12 bg-[#0C0B0A]">
              <ProductMedia
                src={activeImage}
                alt={`${product.name} — view ${selectedImageIdx + 1}`}
                tone={product.tone}
                sku={product.sku}
                priority
                className="aspect-[4/3] w-full"
              />
              {activeImage && (
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label={`Zoom image ${selectedImageIdx + 1} of ${product.name}`}
                  className="absolute bottom-3 right-3 inline-flex h-9 items-center gap-1.5 border border-[#F6F1E7]/30 bg-[#0C0B0A]/75 px-3 text-[12px] font-medium text-[#F6F1E7] backdrop-blur-xs transition-opacity hover:bg-[#0C0B0A] sm:opacity-90 sm:group-hover:opacity-100"
                >
                  <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Zoom</span>
                </button>
              )}
            </div>

            {product.images.length > 1 && (
              <div className="no-scrollbar mt-3 flex gap-2.5 overflow-x-auto pb-1">
                {product.images.map((imgUrl, idx) => {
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
                <div className="flex h-12 flex-1 items-center gap-2 border border-[#B98A3E]/45 bg-[#EDE5D4]/60 px-4 text-[13px] font-medium text-[#8A6220]">
                  <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Coming Soon · Join Launch Waitlist</span>
                </div>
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

            {/* Real Firestore Waitlist Form for In Development Products */}
            {product.status !== "live" && (
              <div className="mt-4 border border-[#12100E]/15 bg-[#FBF8F2] p-5">
                {waitlistRef ? (
                  <div role="status" className="flex items-start gap-2.5 text-[13px] text-[#1B2A22]">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#1B2A22]" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-[#12100E]">You’re on the launch list.</p>
                      <p className="mt-1 text-[#575046]">
                        We’ll notify you as soon as <strong>{product.name}</strong> opens for orders.
                        Reference: <span className="font-medium text-[#12100E] tabular-nums">{waitlistRef}</span>
                      </p>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleWaitlistSubmit} noValidate className="space-y-3">
                    <div>
                      <h2 className="text-[14px] font-semibold text-[#12100E]">
                        Notify Me at Launch
                      </h2>
                      <p className="mt-0.5 text-[12px] text-[#575046]">
                        Leave your email (and optional phone) to receive a priority launch alert for SKU {product.sku}.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div>
                        <label htmlFor="waitlist-email" className="sr-only">
                          Email address for launch alert
                        </label>
                        <input
                          id="waitlist-email"
                          type="email"
                          required
                          value={waitlistEmail}
                          onChange={(e) => {
                            setWaitlistEmail(e.target.value);
                            if (waitlistError) setWaitlistError(null);
                          }}
                          placeholder="Email address *"
                          className="h-10 w-full border border-[#12100E]/20 bg-[#F6F1E7]/70 px-3 text-[13px] text-[#12100E] placeholder:text-[#575046]/70 focus:border-[#B98A3E] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="waitlist-phone" className="sr-only">
                          Optional phone or WhatsApp number
                        </label>
                        <input
                          id="waitlist-phone"
                          type="tel"
                          value={waitlistPhone}
                          onChange={(e) => {
                            setWaitlistPhone(e.target.value);
                            if (waitlistError) setWaitlistError(null);
                          }}
                          placeholder="Phone / WhatsApp (optional)"
                          className="h-10 w-full border border-[#12100E]/20 bg-[#F6F1E7]/70 px-3 text-[13px] text-[#12100E] placeholder:text-[#575046]/70 focus:border-[#B98A3E] focus:outline-none"
                        />
                      </div>
                    </div>
                    {waitlistError && (
                      <p role="alert" className="text-[12px] text-[#9A3A2E]">
                        {waitlistError}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={waitlistBusy}
                      className="h-10 w-full bg-[#12100E] px-5 text-[13px] font-medium text-[#F6F1E7] transition-colors hover:bg-[#1B2A22] disabled:opacity-60 sm:w-auto"
                    >
                      {waitlistBusy ? "Saving..." : "Notify Me"}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* Concierge WhatsApp & Share */}
            <div className="mt-3 flex flex-wrap gap-3">
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 flex-1 items-center justify-center gap-2 whitespace-nowrap border border-[#1B2A22]/30 bg-[#FBF8F2] px-4 text-[13px] font-medium text-[#1B2A22] transition-colors hover:border-[#1B2A22] hover:bg-[#1B2A22] hover:text-[#F6F1E7]"
              >
                <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Ask on WhatsApp</span>
              </a>
              <button
                type="button"
                onClick={() => void handleShareProduct()}
                className="inline-flex h-10 flex-1 items-center justify-center gap-2 whitespace-nowrap border border-[#12100E]/20 bg-[#FBF8F2] px-4 text-[13px] font-medium text-[#12100E] transition-colors hover:border-[#B98A3E] hover:text-[#8A6220]"
              >
                <Share2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Share Product</span>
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

        {/* Recently Viewed */}
        {recentlyViewed.length > 0 && (
          <section className="mt-16 border-t border-[#12100E]/12 pt-12">
            <h2 className="font-serif-display text-[28px] font-normal text-[#12100E]">
              Recently Viewed
            </h2>
            <div className="mt-7 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {recentlyViewed.map((item) => (
                <ProductCard key={item.id} product={item} />
              ))}
            </div>
          </section>
        )}
        {/* Full-Screen Photo Lightbox */}
        {lightboxOpen && activeImage && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${product.name} full-screen photo viewer`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setLightboxOpen(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0B0A]/92 p-4 backdrop-blur-xs"
          >
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              aria-label="Close full-screen photo"
              className="absolute right-4 top-4 z-10 flex h-10 w-10 items-center justify-center border border-[#F6F1E7]/25 bg-[#0C0B0A]/80 text-[#F6F1E7] hover:border-[#DFC38D] hover:text-[#DFC38D]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>

            {product.images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedImageIdx(
                      (prev) => (prev - 1 + product.images.length) % product.images.length,
                    )
                  }
                  aria-label="Previous photo"
                  className="absolute left-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center border border-[#F6F1E7]/25 bg-[#0C0B0A]/80 text-[#F6F1E7] hover:border-[#DFC38D] hover:text-[#DFC38D] sm:left-6"
                >
                  <ChevronLeft className="h-6 w-6" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedImageIdx((prev) => (prev + 1) % product.images.length)
                  }
                  aria-label="Next photo"
                  className="absolute right-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center border border-[#F6F1E7]/25 bg-[#0C0B0A]/80 text-[#F6F1E7] hover:border-[#DFC38D] hover:text-[#DFC38D] sm:right-6"
                >
                  <ChevronRight className="h-6 w-6" aria-hidden="true" />
                </button>
              </>
            )}

            <div className="flex max-h-[88vh] max-w-[90vw] flex-col items-center gap-3">
              <img
                src={activeImage}
                alt={`${product.name} — view ${selectedImageIdx + 1}`}
                referrerPolicy="no-referrer"
                className="max-h-[80vh] max-w-full object-contain"
              />
              <p className="text-[12px] tracking-[0.06em] text-[#F6F1E7]/85 tabular-nums">
                {product.name} · {selectedImageIdx + 1} / {product.images.length}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
