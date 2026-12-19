import React from "react";
import { ArrowRight } from "lucide-react";
import { useApp } from "../context/AppContext";
import { catalogService } from "../services/catalogService";
import { formatPriceINR } from "../utils/formatters";
import { ProductMedia } from "../components/ProductMedia";

export const CollectionsPage: React.FC = () => {
  const { navigate, t } = useApp();
  const divisions = catalogService.getAllDivisions();

  return (
    <div>
      <section className="border-b border-[#12100E]/12 bg-[#EDE5D4] py-14 lg:py-20">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
            {t("collections_eyebrow")}
          </p>
          <h1 className="mt-2 font-serif-display text-[clamp(2.25rem,4.4vw,3.5rem)] font-normal text-[#12100E]">
            {t("collections_title")}
          </h1>
          <p className="mt-3 max-w-2xl text-[16px] leading-[1.65] text-[#575046]">
            {t("collections_sub")}
          </p>
        </div>
      </section>

      <section className="py-12 lg:py-16">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {divisions.map((div) => {
              const preview = catalogService.getProductBySku(div.previewSku);
              return (
                <a
                  key={div.id}
                  href={`#category?d=${div.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(`#category?d=${div.id}`);
                  }}
                  className="group flex h-full flex-col overflow-hidden border border-[#12100E]/12 bg-[#FBF8F2] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(18,16,14,0.07)]"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-[#12100E]/10 bg-[#0C0B0A]">
                    <ProductMedia
                      src={preview?.primaryImage ?? null}
                      alt={div.name}
                      tone={div.tone}
                      sku={div.range}
                      className="h-full w-full"
                    />
                  </div>
                  <div className="flex flex-1 flex-col p-6">
                    <div className="flex items-center justify-between gap-2 text-[12px] text-[#575046]">
                      <span className="tabular-nums">
                        {div.num} / 15 · SKU {div.range}
                      </span>
                      <span className={div.status === "live" ? "text-[#1B2A22] font-medium" : "text-[#8A6220] font-medium"}>
                        {div.status === "live" ? "Active Range" : "In Development"}
                      </span>
                    </div>

                    <h2 className="mt-2 font-serif-display text-[26px] font-medium text-[#12100E] group-hover:text-[#8A6220]">
                      {div.name}
                    </h2>
                    <p className="mb-5 mt-2 text-[14px] leading-[1.6] text-[#575046]">{div.desc}</p>

                    <div className="mt-auto flex items-center justify-between border-t border-[#12100E]/10 pt-4">
                      <span className="font-serif-display text-[17px] text-[#12100E] tabular-nums">
                        {div.status === "live"
                          ? `${formatPriceINR(div.minPrice)} – ${formatPriceINR(div.maxPrice)}`
                          : "Regulatory Phase"}
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#12100E] group-hover:text-[#8A6220]">
                        <span>{div.count} SKUs</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </div>
                  </div>
                </a>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
};
