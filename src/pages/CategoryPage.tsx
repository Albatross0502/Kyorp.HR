import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useApp } from "../context/AppContext";
import { catalogService } from "../services/catalogService";
import type { SortOption } from "../types";
import { ProductCard } from "../components/ProductCard";

const PAGE_SIZE = 12;

export const CategoryPage: React.FC = () => {
  const { route, navigate } = useApp();
  const divisions = catalogService.getAllDivisions();
  const activeDivId = route.params.d || divisions[0].id;
  const division = catalogService.getDivisionById(activeDivId) ?? divisions[0];

  const [typeFilter, setTypeFilter] = useState("all");
  const [sortBy, setSortBy] = useState<SortOption>("sku");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    setTypeFilter("all");
    setVisibleCount(PAGE_SIZE);
  }, [division.id]);

  const types = useMemo(
    () => catalogService.getTypesForDivision(division.id),
    [division.id],
  );

  const filteredProducts = useMemo(
    () => catalogService.queryDivisionProducts(division.id, typeFilter, sortBy),
    [division.id, typeFilter, sortBy],
  );

  const visibleProducts = filteredProducts.slice(0, visibleCount);
  const hasMore = visibleProducts.length < filteredProducts.length;

  return (
    <div>
      <section className="border-b border-[#12100E]/12 bg-[#EDE5D4] py-12 lg:py-16">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap items-center gap-2 text-[12px] text-[#575046]">
            <a
              href="#collections"
              onClick={(e) => {
                e.preventDefault();
                navigate("#collections");
              }}
              className="inline-flex items-center gap-1 hover:text-[#12100E]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>All 15 Divisions</span>
            </a>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-[#8A6220]">
              {division.status === "live"
                ? "Commercial Active Range"
                : "In Development — Subject to Regulatory Filing"}
            </span>
          </nav>

          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div>
              <h1 className="font-serif-display text-[clamp(2.2rem,4vw,3.4rem)] font-normal text-[#12100E]">
                {division.num}. {division.name}
              </h1>
              <p className="mt-2 max-w-2xl text-[15px] leading-[1.65] text-[#575046]">
                {division.desc}
              </p>
            </div>
            <p className="shrink-0 text-[13px] font-medium text-[#575046] tabular-nums">
              {division.count} Master Formulations · SKU {division.range}
            </p>
          </div>
        </div>
      </section>

      <section className="py-8 lg:py-12">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          {/* Quick Division Switcher */}
          <div className="no-scrollbar -mx-4 mb-6 flex gap-2 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
            {divisions.map((d) => {
              const active = d.id === division.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => navigate(`#category?d=${d.id}`)}
                  className={`h-8 shrink-0 whitespace-nowrap border px-3 text-[12px] font-medium transition-colors ${
                    active
                      ? "border-[#12100E] bg-[#12100E] text-[#F6F1E7]"
                      : "border-[#12100E]/15 bg-[#FBF8F2] text-[#575046] hover:border-[#12100E] hover:text-[#12100E]"
                  }`}
                >
                  {d.num}. {d.name}
                </button>
              );
            })}
          </div>

          {/* Type Filter & Sort Toolbar */}
          <div className="flex flex-col justify-between gap-4 border-y border-[#12100E]/12 py-4 lg:flex-row lg:items-center">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by product type">
              {types.map((type) => {
                const active = type === typeFilter;
                return (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setTypeFilter(type);
                      setVisibleCount(PAGE_SIZE);
                    }}
                    className={`h-8 whitespace-nowrap px-3 text-[12px] font-medium capitalize transition-colors ${
                      active
                        ? "bg-[#1B2A22] text-[#F6F1E7]"
                        : "bg-[#EDE5D4] text-[#575046] hover:text-[#12100E]"
                    }`}
                  >
                    {type}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <span className="text-[13px] text-[#575046] tabular-nums">
                Showing {visibleProducts.length} of {filteredProducts.length}
              </span>
              <div className="flex items-center gap-2">
                <label htmlFor="category-sort-select" className="sr-only">
                  Sort formulations
                </label>
                <select
                  id="category-sort-select"
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as SortOption);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  className="h-9 border border-[#12100E]/20 bg-[#FBF8F2] px-3 text-[13px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                >
                  <option value="sku">Sort: SKU Order</option>
                  <option value="name">Sort: Name A–Z</option>
                  <option value="price-asc">Sort: Price Low to High</option>
                  <option value="price-desc">Sort: Price High to Low</option>
                </select>
              </div>
            </div>
          </div>

          {visibleProducts.length === 0 ? (
            <div className="py-16 text-center">
              <p className="font-serif-display text-[26px] text-[#12100E]">
                No formulations match the selected filter.
              </p>
              <button
                type="button"
                onClick={() => setTypeFilter("all")}
                className="mt-4 h-10 border border-[#12100E] px-5 text-[13px] font-medium text-[#12100E]"
              >
                Reset Filter
              </button>
            </div>
          ) : (
            <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visibleProducts.map((product, index) => (
                <ProductCard key={product.id} product={product} priority={index < 4} />
              ))}
            </div>
          )}

          {hasMore && (
            <div className="mt-12 text-center">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                className="h-11 border border-[#12100E] px-8 text-[13px] font-medium tracking-[0.04em] text-[#12100E] transition-colors hover:bg-[#12100E] hover:text-[#F6F1E7]"
              >
                Load More Formulations ({filteredProducts.length - visibleProducts.length} remaining)
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
