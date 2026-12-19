import React from "react";
import { Heart, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { catalogService } from "../services/catalogService";
import { ProductCard } from "../components/ProductCard";

export const WishlistPage: React.FC = () => {
  const { wishlist, addAllWishlistToCart, clearWishlist, navigate, t } = useApp();

  const savedProducts = wishlist
    .map((sku) => catalogService.getProductBySku(sku))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  return (
    <div>
      <section className="border-b border-[#12100E]/12 bg-[#EDE5D4] py-12 lg:py-16">
        <div className="mx-auto flex max-w-[1320px] flex-col justify-between gap-4 px-4 sm:flex-row sm:items-end sm:px-6 lg:px-10">
          <div>
            <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
              Personal Dossier
            </p>
            <h1 className="mt-2 font-serif-display text-[clamp(2.2rem,4vw,3.2rem)] font-normal text-[#12100E]">
              {t("wishlist_title")}
            </h1>
            <p className="mt-2 max-w-xl text-[15px] text-[#575046]">
              Your curated collection of KYORP formulations saved locally for future rituals.
            </p>
          </div>

          {savedProducts.length > 0 && (
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={addAllWishlistToCart}
                className="h-10 bg-[#12100E] px-5 text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22]"
              >
                {t("add_all_to_order")}
              </button>
              <button
                type="button"
                onClick={clearWishlist}
                className="inline-flex h-10 items-center gap-1.5 border border-[#12100E]/25 px-4 text-[13px] font-medium text-[#12100E] hover:border-[#9A3A2E] hover:text-[#9A3A2E]"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>{t("clear_wishlist")}</span>
              </button>
            </div>
          )}
        </div>
      </section>

      <section className="py-12 lg:py-16">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          {savedProducts.length === 0 ? (
            <div className="mx-auto max-w-md py-16 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center border border-[#12100E]/15 text-[#8A6220]">
                <Heart className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="mt-5 font-serif-display text-[30px] font-normal text-[#12100E]">
                Your wishlist is empty
              </h2>
              <p className="mt-3 text-[15px] text-[#575046]">
                Select the heart button on any formulation across our 15 divisions to save it here.
              </p>
              <button
                type="button"
                onClick={() => navigate("#collections")}
                className="mt-6 h-11 bg-[#12100E] px-7 text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22]"
              >
                Explore 15 Divisions
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {savedProducts.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
