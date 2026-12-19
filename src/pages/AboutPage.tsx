import React from "react";
import { useApp } from "../context/AppContext";
import { BRAND_CONFIG } from "../data/content";
import { SIGNATURE_WELLNESS_BOX_IMAGES, getProductImageUrl } from "../data/imageMap";
import { ProductMedia } from "../components/ProductMedia";

export const AboutPage: React.FC = () => {
  const { navigate, t } = useApp();
  const wellnessImg = SIGNATURE_WELLNESS_BOX_IMAGES[1]
    ? getProductImageUrl(SIGNATURE_WELLNESS_BOX_IMAGES[1])
    : null;

  return (
    <div>
      <section className="border-b border-[#12100E]/12 bg-[#EDE5D4] py-16 lg:py-24">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
            {t("about_eyebrow")}
          </p>
          <h1 className="mt-3 font-serif-display text-[clamp(2.4rem,4.8vw,4rem)] font-normal leading-[1.08] text-[#12100E]">
            {t("about_title")}
          </h1>
          <p className="mt-4 max-w-[62ch] text-[17px] leading-[1.7] text-[#575046]">
            {t("about_lead")}
          </p>
        </div>
      </section>

      <section className="py-16 lg:py-24">
        <div className="mx-auto max-w-[920px] space-y-16 px-4 sm:px-6">
          <div>
            <p className="text-[12px] font-medium tracking-[0.08em] text-[#8A6220]">
              01. The Core Formula
            </p>
            <h2 className="mt-2 font-serif-display text-[32px] font-normal leading-[1.2] text-[#12100E] sm:text-[38px]">
              Ayurveda × Modern Science × Clinical Validation × Original Purity
            </h2>
            <p className="mt-4 text-[16px] leading-[1.8] text-[#575046]">
              Too often, Ayurvedic products trade on romance without clinical rigour; conventional
              dermocosmetics prioritize synthetic quick-fixes while ignoring systemic equilibrium.
              KYORP resolves this tension by deploying standardized botanical extracts alongside
              verified biomimetic peptides, ceramides, and vitamins.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-10 border-t border-[#12100E]/12 pt-12 md:grid-cols-2">
            <div>
              <h3 className="font-serif-display text-[26px] font-medium text-[#12100E]">
                Ecosystem, Not a Single Brand
              </h3>
              <p className="mt-3 text-[15px] leading-[1.75] text-[#575046]">
                Rather than forcing baby care, clinical dermatology, oral hygiene, and sexual
                wellness into a confusing single catalog, KYORP is architected into 15 dedicated
                divisions. Each maintains its own clinical authority and product rigor while
                upholding master purity benchmarks.
              </p>
            </div>
            <div>
              <h3 className="font-serif-display text-[26px] font-medium text-[#12100E]">
                Uncompromising Original Purity
              </h3>
              <p className="mt-3 text-[15px] leading-[1.75] text-[#575046]">
                Original Purity means no adulteration, zero heavy metals, single-source botanical
                harvesting from certified organic terroirs in Kashmir, Kerala, and Himachal Pradesh,
                verified through batch HPLC analysis.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 items-stretch overflow-hidden border border-[#12100E]/12 bg-[#EDE5D4] md:grid-cols-12">
            <div className="flex flex-col justify-center p-8 md:col-span-7">
              <p className="text-[12px] font-medium tracking-[0.08em] text-[#8A6220]">
                Corporate Governance
              </p>
              <h3 className="mt-2 font-serif-display text-[28px] font-medium text-[#12100E]">
                {BRAND_CONFIG.legalName}
              </h3>
              <p className="mt-3 text-[14px] leading-[1.7] text-[#575046]">
                Incorporated under Indian Company Law with dual operational centres in Jaipur and
                Mumbai. Registered trademarks include {BRAND_CONFIG.trademarks.join(", ")}.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => navigate("#collections")}
                  className="h-10 bg-[#12100E] px-5 text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22]"
                >
                  Explore 15 Divisions
                </button>
                <button
                  type="button"
                  onClick={() => navigate("#institutional")}
                  className="h-10 border border-[#12100E]/25 px-5 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
                >
                  Institutional Care
                </button>
              </div>
            </div>
            <div className="min-h-[220px] bg-[#0C0B0A] md:col-span-5">
              <ProductMedia
                src={wellnessImg}
                alt="KYORP Signature Presentation"
                tone="#1B2A22"
                className="h-full w-full"
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
