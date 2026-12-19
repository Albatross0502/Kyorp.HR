import React, { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { useApp } from "../context/AppContext";
import { catalogService } from "../services/catalogService";
import { formatPriceWithPreference } from "../utils/formatters";
import { ProductMedia } from "./ProductMedia";

const SUGGESTED_QUERIES = ["Saffron", "Dermalock", "076", "SPF", "Baby", "Shampoo", "Serum"] as const;

export const SearchOverlay: React.FC = () => {
  const { isSearchOpen, closeSearch, navigate, curr } = useApp();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isSearchOpen) {
      setQuery("");
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [isSearchOpen]);

  const results = useMemo(() => {
    if (query.trim().length < 2) return [];
    return catalogService.search(query, 10);
  }, [query]);

  if (!isSearchOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search formulations"
      className="fixed inset-0 z-50 flex flex-col bg-[#0C0B0A]/96 px-4 py-6 text-[#F6F1E7] backdrop-blur-md sm:px-8 sm:py-10"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeSearch();
      }}
    >
      <div className="mx-auto flex w-full max-w-[880px] flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between pb-6">
          <span className="text-[12px] font-medium tracking-[0.08em] text-[#DFC38D]">
            Search 429 Master Formulations
          </span>
          <button
            type="button"
            onClick={closeSearch}
            aria-label="Close search"
            className="flex h-10 w-10 items-center justify-center text-[#F6F1E7] transition-colors hover:text-[#DFC38D]"
          >
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>

        <div className="relative border-b border-[#DFC38D]/60 pb-3">
          <Search
            className="pointer-events-none absolute left-0 top-1/2 h-5 w-5 -translate-y-1/2 text-[#DFC38D]"
            aria-hidden="true"
          />
          <label htmlFor="site-search-input" className="sr-only">
            Search by product name, SKU, division, or keyword
          </label>
          <input
            ref={inputRef}
            id="site-search-input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, SKU (e.g. 076), division, or formulation..."
            autoComplete="off"
            className="w-full bg-transparent pl-8 pr-10 font-serif-display text-[24px] text-[#F6F1E7] placeholder:text-[#F6F1E7]/45 focus:outline-none sm:text-[30px]"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search query"
              className="absolute right-0 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-[#F6F1E7]/70 hover:text-[#F6F1E7]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {query.trim().length < 2 ? (
          <div className="mt-6">
            <p className="text-[12px] text-[#F6F1E7]/65">Suggested searches:</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {SUGGESTED_QUERIES.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => setQuery(term)}
                  className="border border-[#F6F1E7]/22 px-3.5 py-1.5 text-[13px] text-[#F6F1E7]/85 transition-colors hover:border-[#DFC38D] hover:text-[#DFC38D]"
                >
                  {term}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mt-6 flex-1 overflow-y-auto pr-1">
            {results.length === 0 ? (
              <div className="py-12 text-center">
                <p className="font-serif-display text-[24px] text-[#F6F1E7]">
                  No formulations matched “{query.trim()}”
                </p>
                <p className="mt-2 text-[14px] text-[#F6F1E7]/68">
                  Try searching by SKU number (001–429), division name, or a simpler ingredient term.
                </p>
              </div>
            ) : (
              <div>
                <p className="mb-3 text-[12px] text-[#F6F1E7]/65 tabular-nums">
                  {results.length} matching result{results.length === 1 ? "" : "s"}
                </p>
                <ul className="divide-y divide-[#F6F1E7]/12">
                  {results.map((product) => {
                    const price = formatPriceWithPreference(product.priceINR, curr);
                    return (
                      <li key={product.id}>
                        <a
                          href={`#product?sku=${product.sku}`}
                          onClick={(e) => {
                            e.preventDefault();
                            navigate(`#product?sku=${product.sku}`);
                          }}
                          className="group flex items-center gap-4 py-3.5 transition-colors hover:bg-[#F6F1E7]/5 sm:px-2"
                        >
                          <div className="h-14 w-[72px] shrink-0 overflow-hidden bg-[#181614]">
                            <ProductMedia
                              src={product.primaryImage}
                              alt={product.name}
                              tone={product.tone}
                              sku={product.sku}
                              className="h-full w-full"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] tracking-[0.04em] text-[#DFC38D] tabular-nums">
                              SKU {product.sku} · {product.divisionName}
                            </div>
                            <h3 className="truncate font-serif-display text-[20px] text-[#F6F1E7] group-hover:text-[#DFC38D]">
                              {product.name}
                            </h3>
                            <p className="truncate text-[13px] text-[#F6F1E7]/70">
                              {product.formulation}
                            </p>
                          </div>
                          <div className="shrink-0 text-right font-serif-display text-[18px] text-[#DFC38D] tabular-nums">
                            {price.primary}
                          </div>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
