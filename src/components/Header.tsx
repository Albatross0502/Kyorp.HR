import React, { useEffect, useState } from "react";
import { ChevronDown, Globe, Heart, Menu, Search, ShoppingBag, X } from "lucide-react";
import { useApp } from "../context/AppContext";
import { catalogService } from "../services/catalogService";
import { BrandLogo } from "./ProductMedia";
import { PWAInstallButton } from "./PWAInstallButton";

export const Header: React.FC = () => {
  const {
    route,
    t,
    navigate,
    cartCount,
    wishCount,
    openSearch,
    openPref,
    isMobileMenuOpen,
    openMobileMenu,
    closeMobileMenu,
  } = useApp();

  const [isMegaOpen, setIsMegaOpen] = useState(false);
  const [scrollPct, setScrollPct] = useState(0);
  const divisions = catalogService.getAllDivisions();

  useEffect(() => {
    const onScroll = () => {
      const scrolled = window.scrollY;
      const total = document.documentElement.scrollHeight - window.innerHeight;
      setScrollPct(total > 0 ? Math.min(100, Math.max(0, (scrolled / total) * 100)) : 0);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setIsMegaOpen(false);
  }, [route]);

  const navItems = [
    { href: "#home", view: "home", label: t("nav_home") },
    { href: "#collections", view: "collections", label: t("nav_collections"), hasMega: true },
    { href: "#about", view: "about", label: t("nav_philosophy") },
    { href: "#institutional", view: "institutional", label: t("nav_institutional") },
    { href: "#contact", view: "contact", label: t("nav_contact") },
  ] as const;

  const isNavActive = (view: string) => {
    if (view === "collections" && (route.view === "collections" || route.view === "category" || route.view === "product")) {
      return true;
    }
    return route.view === view && !route.params.section;
  };

  return (
    <>
      <header
        className="sticky top-0 z-40 border-b border-[#12100E]/12 bg-[#F6F1E7]/96 backdrop-blur-md"
        onMouseLeave={() => setIsMegaOpen(false)}
      >
        <div className="mx-auto flex h-16 max-w-[1320px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-10">
          {/* Zone 1: Mobile menu button + Brand wordmark */}
          <div className="flex items-center gap-1.5 shrink-0 sm:gap-2">
            <button
              type="button"
              onClick={openMobileMenu}
              aria-label="Open navigation menu"
              aria-expanded={isMobileMenuOpen}
              className="flex h-9 w-9 items-center justify-center text-[#12100E] sm:h-10 sm:w-10 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <a
              href="#home"
              onClick={(e) => {
                e.preventDefault();
                navigate("#home");
              }}
              aria-label="KYORP Home"
              className="shrink-0"
            >
              <BrandLogo compact />
            </a>
          </div>

          {/* Zone 2: Clean single-line desktop nav */}
          <nav aria-label="Primary navigation" className="hidden items-center gap-7 lg:flex">
            {navItems.map((item) => {
              const active = isNavActive(item.view);
              if ("hasMega" in item && item.hasMega) {
                return (
                  <div
                    key={item.href}
                    className="relative"
                    onMouseEnter={() => setIsMegaOpen(true)}
                  >
                    <button
                      type="button"
                      onClick={() => navigate(item.href)}
                      aria-expanded={isMegaOpen}
                      className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 border-b py-1 text-[14px] font-medium transition-colors ${
                        active
                          ? "border-[#B98A3E] text-[#12100E]"
                          : "border-transparent text-[#575046] hover:text-[#12100E]"
                      }`}
                    >
                      <span>{item.label}</span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-150 ${isMegaOpen ? "rotate-180" : ""}`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                );
              }

              return (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(item.href);
                  }}
                  aria-current={active ? "page" : undefined}
                  className={`whitespace-nowrap shrink-0 border-b py-1 text-[14px] font-medium transition-colors ${
                    active
                      ? "border-[#B98A3E] text-[#12100E]"
                      : "border-transparent text-[#575046] hover:text-[#12100E]"
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          {/* Zone 3: Essential storefront actions */}
          <div className="flex items-center gap-0 shrink-0 sm:gap-1.5">
            <button
              type="button"
              onClick={openSearch}
              aria-label="Search formulations"
              className="flex h-9 w-9 items-center justify-center text-[#12100E] transition-colors hover:text-[#8A6220] sm:h-10 sm:w-10"
            >
              <Search className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={openPref}
              aria-label="Language and currency preferences"
              className="hidden h-10 w-10 items-center justify-center text-[#12100E] transition-colors hover:text-[#8A6220] sm:flex"
            >
              <Globe className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>

            <a
              href="#wishlist"
              onClick={(e) => {
                e.preventDefault();
                navigate("#wishlist");
              }}
              aria-label={`Saved wishlist (${wishCount} items)`}
              className="relative flex h-9 w-9 items-center justify-center text-[#12100E] transition-colors hover:text-[#8A6220] sm:h-10 sm:w-10"
            >
              <Heart className="h-[18px] w-[18px]" aria-hidden="true" />
              {wishCount > 0 && (
                <span className="absolute right-0.5 top-1 flex h-4 min-w-[16px] items-center justify-center bg-[#9A4B3A] px-1 text-[10px] font-medium leading-none text-[#F6F1E7] tabular-nums sm:right-1 sm:top-1.5">
                  {wishCount}
                </span>
              )}
            </a>

            <a
              href="#cart"
              onClick={(e) => {
                e.preventDefault();
                navigate("#cart");
              }}
              aria-label={`Order request cart (${cartCount} items)`}
              className="relative flex h-9 w-9 items-center justify-center text-[#12100E] transition-colors hover:text-[#8A6220] sm:h-10 sm:w-10"
            >
              <ShoppingBag className="h-[18px] w-[18px]" aria-hidden="true" />
              {cartCount > 0 && (
                <span
                  data-testid="cart-badge"
                  className="absolute right-1 top-1.5 flex h-4 min-w-[16px] items-center justify-center bg-[#1B2A22] px-1 text-[10px] font-medium leading-none text-[#F6F1E7] tabular-nums"
                >
                  {cartCount}
                </span>
              )}
            </a>

            <div className="ml-1 shrink-0 sm:ml-2">
              <PWAInstallButton variant="header" />
            </div>
          </div>
        </div>

        {/* Desktop Mega Menu for All 15 Divisions */}
        {isMegaOpen && (
          <div className="hidden border-t border-[#12100E]/12 bg-[#FBF8F2] shadow-[0_18px_40px_rgba(18,16,14,0.08)] lg:block">
            <div className="mx-auto max-w-[1320px] px-10 py-6">
              <div className="mb-4 flex items-center justify-between border-b border-[#12100E]/10 pb-3">
                <span className="text-[12px] font-medium tracking-[0.06em] text-[#8A6220]">
                  {t("master_divisions")}
                </span>
                <a
                  href="#collections"
                  onClick={(e) => {
                    e.preventDefault();
                    setIsMegaOpen(false);
                    navigate("#collections");
                  }}
                  className="text-[13px] font-medium text-[#12100E] underline-offset-4 hover:text-[#8A6220] hover:underline"
                >
                  View complete directory
                </a>
              </div>
              <div className="grid grid-cols-3 gap-x-8 gap-y-3 xl:grid-cols-5">
                {divisions.map((div) => (
                  <a
                    key={div.id}
                    href={`#category?d=${div.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      setIsMegaOpen(false);
                      navigate(`#category?d=${div.id}`);
                    }}
                    className="group block border-b border-transparent py-1.5 transition-colors hover:border-[#B98A3E]/50"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[13px] font-medium text-[#12100E] group-hover:text-[#8A6220]">
                        {div.num}. {div.name}
                      </span>
                      <span className="shrink-0 text-[11px] text-[#575046] tabular-nums">
                        {div.count}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-[12px] text-[#575046]">{div.desc}</p>
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Scroll Progress Hairline */}
        <div className="h-[2px] w-full bg-transparent">
          <div
            className="h-full bg-[#B98A3E] transition-[width] duration-100"
            style={{ width: `${scrollPct}%` }}
          />
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {isMobileMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
          className="fixed inset-0 z-50 flex flex-col bg-[#F6F1E7] lg:hidden"
        >
          <div className="flex h-16 items-center justify-between border-b border-[#12100E]/12 px-4">
            <a
              href="#home"
              onClick={(e) => {
                e.preventDefault();
                navigate("#home");
              }}
            >
              <BrandLogo compact />
            </a>
            <button
              type="button"
              onClick={closeMobileMenu}
              aria-label="Close navigation menu"
              className="flex h-10 w-10 items-center justify-center text-[#12100E]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <nav className="flex-1 overflow-y-auto px-5 py-6">
            <div className="flex flex-col border-b border-[#12100E]/12 pb-5">
              {[
                { href: "#home", label: t("nav_home") },
                { href: "#collections", label: t("nav_collections") },
                { href: "#reels", label: t("nav_reels") },
                { href: "#about", label: t("nav_philosophy") },
                { href: "#institutional", label: t("nav_institutional") },
                { href: "#contact", label: t("nav_contact") },
                { href: "#wishlist", label: `${t("nav_wishlist")} (${wishCount})` },
                { href: "#cart", label: `${t("nav_cart")} (${cartCount})` },
                { href: "#track", label: "Track Order" },
              ].map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(link.href);
                  }}
                  className="border-b border-[#12100E]/8 py-3.5 font-serif-display text-[24px] font-normal text-[#12100E] last:border-b-0"
                >
                  {link.label}
                </a>
              ))}
            </div>

            <div className="mt-6 flex flex-col gap-3">
              <button
                type="button"
                onClick={() => {
                  closeMobileMenu();
                  openPref();
                }}
                className="inline-flex h-11 items-center justify-center gap-2 border border-[#12100E]/20 px-4 text-[13px] font-medium text-[#12100E]"
              >
                <Globe className="h-4 w-4" aria-hidden="true" />
                <span>Language &amp; Currency</span>
              </button>
              <PWAInstallButton variant="menu" />
            </div>

            <div className="mt-8 text-[13px] text-[#575046]">
              <p className="font-medium text-[#12100E]">KYORP India Private Limited</p>
              <p className="mt-1">Key to Original Purity · Jaipur &amp; Mumbai</p>
            </div>
          </nav>
        </div>
      )}
    </>
  );
};
