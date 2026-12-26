import React, { useMemo, useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { useApp } from "../context/AppContext";
import { BRAND_CONFIG } from "../data/content";
import { ApiError } from "../services/apiClient";
import { catalogService } from "../services/catalogService";
import { orderService } from "../services/orderService";
import { calculateCartTotals } from "../utils/catalogLogic";
import { formatPriceINR } from "../utils/formatters";
import { validateOrderForm } from "../utils/validators";
import { ProductMedia } from "../components/ProductMedia";

export const CartPage: React.FC = () => {
  const {
    cart,
    curr,
    changeCartQty,
    removeCartItem,
    clearCart,
    navigate,
    openReceipt,
    showToast,
  } = useApp();

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [errors, setErrors] = useState<Partial<Record<"name" | "phone" | "email" | "address", string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const allProducts = catalogService.getAllProducts();

  const totals = useMemo(
    () =>
      calculateCartTotals(
        cart,
        allProducts,
        BRAND_CONFIG.shippingThresholdINR,
        BRAND_CONFIG.flatShippingINR,
      ),
    [cart, allProducts],
  );

  const detailedItems = useMemo(
    () =>
      cart
        .map((item) => {
          const prod = catalogService.getProductBySku(item.sku);
          return prod ? { item, prod } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null),
    [cart],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || detailedItems.length === 0) return;

    const validation = validateOrderForm({ name, phone, email, address });
    if (!validation.valid) {
      setErrors(validation.errors);
      showToast("Please complete all required recipient fields correctly.");
      return;
    }

    setErrors({});
    setSubmitError(null);
    setSubmitting(true);
    try {
      const res = await orderService.submitOrderRequest(
        cart,
        {
          name: name.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
        },
        curr,
      );
      setName("");
      setPhone("");
      setEmail("");
      setAddress("");
      clearCart();
      openReceipt(res.data);
      showToast(`Order request ${res.data.referenceId} saved.`);
    } catch (err) {
      if (err instanceof ApiError) {
        if (Object.keys(err.fieldErrors).length > 0) {
          setErrors(err.fieldErrors as Partial<Record<"name" | "phone" | "email" | "address", string>>);
        }
        setSubmitError(err.message);
        showToast(err.message);
      } else {
        setSubmitError("Unable to submit order request right now. Please try again.");
        showToast("Unable to submit order request right now.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <section className="border-b border-[#12100E]/12 bg-[#EDE5D4] py-12 lg:py-16">
        <div className="mx-auto flex max-w-[1320px] flex-col justify-between gap-4 px-4 sm:flex-row sm:items-end sm:px-6 lg:px-10">
          <div>
            <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
              Concierge Dispatch · Firebase Connected
            </p>
            <h1 className="mt-2 font-serif-display text-[clamp(2.2rem,4vw,3.2rem)] font-normal text-[#12100E]">
              Order Request Summary
            </h1>
            <p className="mt-2 max-w-2xl text-[15px] text-[#575046]">
              Submit your curated order request directly to KYORP. Totals and shipping rules are
              validated securely; payment collection and courier dispatch are arranged separately.
            </p>
          </div>
          {detailedItems.length > 0 && (
            <button
              type="button"
              onClick={clearCart}
              className="inline-flex h-10 shrink-0 items-center gap-2 self-start border border-[#12100E]/25 px-4 text-[13px] font-medium text-[#12100E] hover:border-[#9A3A2E] hover:text-[#9A3A2E] sm:self-auto"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>Clear Cart</span>
            </button>
          )}
        </div>
      </section>

      <section className="py-12 lg:py-16">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          {detailedItems.length === 0 ? (
            <div className="mx-auto max-w-md py-16 text-center">
              <h2 className="font-serif-display text-[30px] font-normal text-[#12100E]">
                Your order request is empty
              </h2>
              <p className="mt-3 text-[15px] text-[#575046]">
                Discover our master formulations across 15 specialised divisions.
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate("#collections")}
                  className="h-11 bg-[#12100E] px-7 text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22]"
                >
                  Browse Collections
                </button>
                <button
                  type="button"
                  onClick={() => navigate("#track")}
                  className="h-11 border border-[#12100E]/25 px-6 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
                >
                  Track Existing Order
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12">
              {/* Items */}
              <div className="space-y-4 lg:col-span-7">
                {!totals.qualifiesForFreeShipping && (
                  <div className="border border-[#B98A3E]/40 bg-[#EDE5D4] p-4 text-[13px] text-[#12100E]">
                    Add{" "}
                    <strong className="tabular-nums">
                      {formatPriceINR(totals.remainingForFreeShippingINR)}
                    </strong>{" "}
                    more to reach complimentary standard delivery (above ₹1,999).
                  </div>
                )}

                {detailedItems.map(({ item, prod }) => (
                  <div
                    key={prod.sku}
                    className="flex flex-col gap-4 border border-[#12100E]/12 bg-[#FBF8F2] p-4 sm:flex-row sm:items-center"
                  >
                    <a
                      href={`#product?sku=${prod.sku}`}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(`#product?sku=${prod.sku}`);
                      }}
                      className="h-24 w-32 shrink-0 overflow-hidden bg-[#0C0B0A]"
                    >
                      <ProductMedia
                        src={prod.primaryImage}
                        alt={prod.name}
                        tone={prod.tone}
                        sku={prod.sku}
                        className="h-full w-full"
                      />
                    </a>

                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] text-[#8A6220] tabular-nums">
                        SKU {prod.sku} · {prod.divisionName}
                      </p>
                      <h3 className="mt-0.5 font-serif-display text-[21px] font-medium text-[#12100E]">
                        <a
                          href={`#product?sku=${prod.sku}`}
                          onClick={(e) => {
                            e.preventDefault();
                            navigate(`#product?sku=${prod.sku}`);
                          }}
                          className="hover:text-[#8A6220]"
                        >
                          {prod.name}
                        </a>
                      </h3>
                      <p className="mt-0.5 text-[13px] text-[#575046] tabular-nums">
                        {formatPriceINR(prod.priceINR)} each
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-4 sm:justify-end">
                      <div className="flex h-9 items-center border border-[#12100E]/20 bg-[#F6F1E7]">
                        <button
                          type="button"
                          onClick={() => changeCartQty(prod.sku, -1)}
                          aria-label={`Decrease quantity of ${prod.name}`}
                          className="flex h-full w-8 items-center justify-center text-[#12100E] hover:bg-[#EDE5D4]"
                        >
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <span className="w-8 text-center text-[13px] font-medium text-[#12100E] tabular-nums">
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => changeCartQty(prod.sku, 1)}
                          aria-label={`Increase quantity of ${prod.name}`}
                          className="flex h-full w-8 items-center justify-center text-[#12100E] hover:bg-[#EDE5D4]"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="min-w-[92px] text-right">
                        <div className="font-serif-display text-[20px] font-medium text-[#12100E] tabular-nums">
                          {formatPriceINR(prod.priceINR * item.qty)}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeCartItem(prod.sku)}
                          className="mt-0.5 text-[12px] text-[#9A3A2E] underline underline-offset-2 hover:text-[#7A271E]"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                ))}

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => navigate("#collections")}
                    className="text-[13px] font-medium text-[#12100E] underline underline-offset-4 hover:text-[#8A6220]"
                  >
                    Continue exploring collections
                  </button>
                </div>
              </div>

              {/* Summary & Checkout Request Form */}
              <div className="lg:col-span-5">
                <div className="border border-[#12100E]/12 bg-[#EDE5D4] p-6 sm:p-8 lg:sticky lg:top-24">
                  <h2 className="border-b border-[#12100E]/12 pb-3 font-serif-display text-[25px] font-medium text-[#12100E]">
                    Order Summary
                  </h2>

                  <dl className="mt-4 space-y-2.5 text-[14px]">
                    <div className="flex justify-between text-[#575046]">
                      <dt>Subtotal ({totals.itemCount} item{totals.itemCount === 1 ? "" : "s"})</dt>
                      <dd className="font-medium text-[#12100E] tabular-nums">
                        {formatPriceINR(totals.subtotalINR)}
                      </dd>
                    </div>
                    <div className="flex justify-between text-[#575046]">
                      <dt>Standard Delivery</dt>
                      <dd className="font-medium text-[#1B2A22] tabular-nums">
                        {totals.shippingINR === 0
                          ? "Complimentary"
                          : formatPriceINR(totals.shippingINR)}
                      </dd>
                    </div>
                    <div className="flex items-baseline justify-between border-t border-[#12100E]/12 pt-3">
                      <dt className="font-semibold text-[#12100E]">Estimated Total (INR)</dt>
                      <dd className="font-serif-display text-[26px] font-semibold text-[#12100E] tabular-nums">
                        {formatPriceINR(totals.totalINR)}
                      </dd>
                    </div>
                  </dl>

                  {curr !== "INR" && (
                    <p className="mt-3 text-[12px] text-[#8A6220]">
                      Preferred display: {curr}. Totals remain in authoritative INR (₹) pending live
                      FX integration in Phase 2.
                    </p>
                  )}

                  <form
                    onSubmit={handleSubmit}
                    noValidate
                    className="mt-6 space-y-4 border-t border-[#12100E]/12 pt-6"
                  >
                    <div>
                      <label htmlFor="order-name" className="block text-[13px] font-medium text-[#12100E]">
                        Full Name *
                      </label>
                      <input
                        id="order-name"
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Recipient full name"
                        aria-invalid={Boolean(errors.name)}
                        className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#FBF8F2] px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                      />
                      {errors.name && (
                        <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                          {errors.name}
                        </p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="order-phone" className="block text-[13px] font-medium text-[#12100E]">
                        Contact Phone *
                      </label>
                      <input
                        id="order-phone"
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 98200 12345"
                        aria-invalid={Boolean(errors.phone)}
                        className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#FBF8F2] px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                      />
                      {errors.phone && (
                        <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                          {errors.phone}
                        </p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="order-email" className="block text-[13px] font-medium text-[#12100E]">
                        Email Address *
                      </label>
                      <input
                        id="order-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@domain.com"
                        aria-invalid={Boolean(errors.email)}
                        className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#FBF8F2] px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                      />
                      {errors.email && (
                        <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                          {errors.email}
                        </p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="order-address" className="block text-[13px] font-medium text-[#12100E]">
                        Delivery Address *
                      </label>
                      <textarea
                        id="order-address"
                        rows={3}
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Street address, city, state, postal code"
                        aria-invalid={Boolean(errors.address)}
                        className="mt-1.5 w-full border border-[#12100E]/20 bg-[#FBF8F2] px-3.5 py-2.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                      />
                      {errors.address && (
                        <p role="alert" className="mt-1 text-[12px] text-[#9A3A2E]">
                          {errors.address}
                        </p>
                      )}
                    </div>

                    {submitError && (
                      <p role="alert" className="border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 p-3 text-[13px] text-[#9A3A2E]">
                        {submitError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="h-12 w-full bg-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#F6F1E7] transition-colors hover:bg-[#1B2A22] disabled:opacity-60"
                    >
                      {submitting ? "Submitting Order Request..." : "Submit Order Request"}
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
