import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useApp } from "../context/AppContext";
import { BRAND_CONFIG } from "../data/content";
import { LANGUAGE_OPTIONS } from "../data/translations";
import type { CurrencyCode, LanguageCode } from "../types";

export const PreferencesModal: React.FC = () => {
  const { isPrefOpen, closePref, lang, curr, setPreferences, t } = useApp();
  const [selectedLang, setSelectedLang] = useState<LanguageCode>(lang);
  const [selectedCurr, setSelectedCurr] = useState<CurrencyCode>(curr);

  useEffect(() => {
    if (isPrefOpen) {
      setSelectedLang(lang);
      setSelectedCurr(curr);
    }
  }, [isPrefOpen, lang, curr]);

  if (!isPrefOpen) return null;

  const langInfo = LANGUAGE_OPTIONS.find((l) => l.code === selectedLang);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pref-modal-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0B0A]/70 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) closePref();
      }}
    >
      <div className="w-full max-w-lg border border-[#12100E]/15 bg-[#FBF8F2] p-6 shadow-2xl sm:p-8">
        <div className="flex items-center justify-between border-b border-[#12100E]/12 pb-4">
          <h2 id="pref-modal-heading" className="font-serif-display text-[28px] font-normal text-[#12100E]">
            {t("pref_modal_title")}
          </h2>
          <button
            type="button"
            onClick={closePref}
            aria-label="Close preferences"
            className="flex h-9 w-9 items-center justify-center text-[#575046] hover:text-[#12100E]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-6">
          <p className="text-[12px] font-medium tracking-[0.06em] text-[#8A6220]">
            {t("select_language")}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {LANGUAGE_OPTIONS.map((opt) => {
              const active = selectedLang === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedLang(opt.code)}
                  className={`h-10 border px-3 text-[13px] font-medium transition-colors ${
                    active
                      ? "border-[#12100E] bg-[#12100E] text-[#F6F1E7]"
                      : "border-[#12100E]/18 text-[#12100E] hover:border-[#B98A3E]"
                  }`}
                >
                  {opt.nativeLabel}
                </button>
              );
            })}
          </div>
          {langInfo && (
            <p className="mt-2.5 text-[12px] leading-[1.5] text-[#575046]">
              {langInfo.scopeNote}
            </p>
          )}
        </div>

        <div className="mt-6">
          <p className="text-[12px] font-medium tracking-[0.06em] text-[#8A6220]">
            {t("select_currency")}
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(Object.keys(BRAND_CONFIG.currencies) as CurrencyCode[]).map((code) => {
              const info = BRAND_CONFIG.currencies[code];
              const active = selectedCurr === code;
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedCurr(code)}
                  className={`h-10 border px-3 text-[13px] font-medium transition-colors ${
                    active
                      ? "border-[#12100E] bg-[#12100E] text-[#F6F1E7]"
                      : "border-[#12100E]/18 text-[#12100E] hover:border-[#B98A3E]"
                  }`}
                >
                  {info.symbol} {code}
                </button>
              );
            })}
          </div>
          {selectedCurr !== "INR" ? (
            <p className="mt-2.5 text-[12px] leading-[1.5] text-[#8A6220]">
              Exchange rates are not fabricated in Phase 1. Your {selectedCurr} preference is saved,
              while displayed prices and order summaries remain in authoritative INR (₹) until a
              live FX feed connects in Phase 2.
            </p>
          ) : (
            <p className="mt-2.5 text-[12px] text-[#575046]">
              Authoritative storefront pricing and order summaries are calculated in INR (₹).
            </p>
          )}
        </div>

        <div className="mt-8 flex items-center justify-end gap-3 border-t border-[#12100E]/12 pt-5">
          <button
            type="button"
            onClick={closePref}
            className="h-10 border border-[#12100E]/20 px-4 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => setPreferences(selectedLang, selectedCurr)}
            className="h-10 bg-[#12100E] px-5 text-[13px] font-medium text-[#F6F1E7] transition-colors hover:bg-[#1B2A22]"
          >
            {t("btn_apply")}
          </button>
        </div>
      </div>
    </div>
  );
};
