import React, { useState } from "react";
import { ArrowUp } from "lucide-react";
import { useApp } from "../context/AppContext";
import { BRAND_CONFIG } from "../data/content";
import { ApiError } from "../services/apiClient";
import { enquiryService } from "../services/enquiryService";
import { validateNewsletterEmail } from "../utils/validators";
import { BrandLogo } from "./ProductMedia";
import { PWAInstallButton } from "./PWAInstallButton";

export const Footer: React.FC = () => {
  const { navigate, openPref, t } = useApp();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setNotice(null);

    const validation = validateNewsletterEmail(email);
    if (!validation.valid) {
      setError(validation.errors.email ?? "Please enter a valid email address.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await enquiryService.subscribeNewsletter(email);
      setEmail("");
      setNotice(result.notice);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to subscribe right now. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <footer className="border-t border-[#F6F1E7]/10 bg-[#121D17] text-[#F6F1E7]">
      <div className="mx-auto max-w-[1320px] px-4 py-16 sm:px-6 lg:px-10 lg:py-20">
        <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-12 lg:gap-12">
          {/* Col 1: Brand */}
          <div className="lg:col-span-4">
            <a
              href="#home"
              onClick={(e) => {
                e.preventDefault();
                navigate("#home");
              }}
              aria-label="KYORP Home"
            >
              <BrandLogo variant="light" />
            </a>
            <p className="mt-4 max-w-sm text-[14px] leading-[1.65] text-[#F6F1E7]/78">
              A premier Indian consumer health ecosystem uniting Ancient Ayurveda, biotechnology,
              cosmetic science, oral care, nutrition, and non-invasive HealthTech.
            </p>
            <p className="mt-5 text-[12px] tracking-[0.04em] text-[#DFC38D]">
              {BRAND_CONFIG.legalName} · Est. {BRAND_CONFIG.establishedYear}
            </p>
          </div>

          {/* Col 2: Divisions */}
          <div className="lg:col-span-2">
            <h2 className="text-[12px] font-medium tracking-[0.08em] text-[#DFC38D]">
              {t("footer_divisions")}
            </h2>
            <ul className="mt-4 space-y-2.5 text-[14px] text-[#F6F1E7]/80">
              {[
                { id: "skin-science", label: "Skin Science (76)" },
                { id: "body-science", label: "Body Science (24)" },
                { id: "hair-science", label: "Hair Science (18)" },
                { id: "beauty", label: "KYORP Beauty (40)" },
                { id: "oral-science", label: "Oral Science (22)" },
                { id: "baby", label: "KYORP Baby (24)" },
              ].map((item) => (
                <li key={item.id}>
                  <a
                    href={`#category?d=${item.id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(`#category?d=${item.id}`);
                    }}
                    className="transition-colors hover:text-[#DFC38D]"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
              <li>
                <a
                  href="#collections"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("#collections");
                  }}
                  className="font-medium text-[#DFC38D] transition-colors hover:text-[#F6F1E7]"
                >
                  All 15 Divisions
                </a>
              </li>
            </ul>
          </div>

          {/* Col 3: Company */}
          <div className="lg:col-span-2">
            <h2 className="text-[12px] font-medium tracking-[0.08em] text-[#DFC38D]">
              {t("footer_company")}
            </h2>
            <ul className="mt-4 space-y-2.5 text-[14px] text-[#F6F1E7]/80">
              {[
                { href: "#about", label: "Our Philosophy" },
                { href: "#reels", label: "Ritual Reels" },
                { href: "#institutional", label: "Institutional & Hospitality" },
                { href: "#wishlist", label: "Saved Wishlist" },
                { href: "#cart", label: "Order Request" },
                { href: "#track", label: "Track Order" },
                { href: "#contact", label: "Contact Concierge" },
                { href: "#admin", label: "Admin Portal" },
              ].map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(link.href);
                    }}
                    className="transition-colors hover:text-[#DFC38D]"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  onClick={openPref}
                  className="text-left transition-colors hover:text-[#DFC38D]"
                >
                  Language &amp; Currency
                </button>
              </li>
              <PWAInstallButton variant="footer" asListItem />
            </ul>
          </div>

          {/* Col 4: Bulletin */}
          <div className="lg:col-span-4">
            <h2 className="text-[12px] font-medium tracking-[0.08em] text-[#DFC38D]">
              {t("footer_bulletin")}
            </h2>
            <p className="mt-4 text-[14px] leading-[1.6] text-[#F6F1E7]/76">
              Periodic research briefings on botanical biotechnology, clinical barrier studies, and
              limited harvest releases.
            </p>
            <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-2.5">
              <label htmlFor="newsletter-email" className="sr-only">
                Email address for formulation bulletin
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="newsletter-email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Enter your email"
                  aria-invalid={Boolean(error)}
                  className="h-11 flex-1 border border-[#F6F1E7]/25 bg-[#F6F1E7]/8 px-3.5 text-[14px] text-[#F6F1E7] placeholder:text-[#F6F1E7]/50 focus:border-[#DFC38D] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-11 shrink-0 whitespace-nowrap bg-[#B98A3E] px-5 text-[13px] font-medium text-[#12100E] transition-colors hover:bg-[#DFC38D] disabled:opacity-60"
                >
                  {submitting ? "Saving..." : "Join Circle"}
                </button>
              </div>
              {error && (
                <p role="alert" className="text-[12px] text-[#F3B6AA]">
                  {error}
                </p>
              )}
              {notice && (
                <p role="status" className="text-[12px] text-[#DFC38D]">
                  {notice}
                </p>
              )}
            </form>
          </div>
        </div>

        <div className="mt-14 flex flex-col items-start justify-between gap-4 border-t border-[#F6F1E7]/14 pt-6 text-[12px] text-[#F6F1E7]/68 lg:flex-row lg:items-center">
          <div className="space-y-2">
            <p>
              © {BRAND_CONFIG.establishedYear} {BRAND_CONFIG.legalName}. All master formulations,{" "}
              {BRAND_CONFIG.trademarks.join(", ")} are protected trademarks.
            </p>
            <nav aria-label="Legal and policy links" className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              {[
                { href: "#shipping", label: "Shipping Policy" },
                { href: "#returns", label: "Returns & Refunds" },
                { href: "#privacy", label: "Privacy Policy" },
                { href: "#terms", label: "Terms & Conditions" },
              ].map((policy) => (
                <a
                  key={policy.href}
                  href={policy.href}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(policy.href);
                  }}
                  className="transition-colors hover:text-[#DFC38D]"
                >
                  {policy.label}
                </a>
              ))}
            </nav>
          </div>
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[#DFC38D] transition-colors hover:text-[#F6F1E7]"
          >
            <span>Back to top</span>
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </footer>
  );
};
