import React, { useState } from "react";
import { ExternalLink, Truck } from "lucide-react";
import { useApp } from "../context/AppContext";
import { ApiError } from "../services/apiClient";
import { orderService } from "../services/orderService";
import type { OrderRequestPayload } from "../types";
import { formatPriceINR } from "../utils/formatters";
import { isValidEmail } from "../utils/validators";

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending Review",
  confirmed: "Confirmed",
  packed: "Packed at Dispatch Hub",
  dispatched: "Dispatched",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export const OrderTrackPage: React.FC = () => {
  const { navigate } = useApp();
  const [referenceId, setReferenceId] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [order, setOrder] = useState<OrderRequestPayload | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setOrder(null);

    const refClean = referenceId.trim().toUpperCase();
    if (!refClean) {
      setError("Please enter your order reference ID (for example, KY-ORD-...).");
      return;
    }
    if (!isValidEmail(email)) {
      setError("Please enter the matching email address used when submitting the order.");
      return;
    }

    setLoading(true);
    try {
      const found = await orderService.lookupOrder(refClean, email);
      setOrder(found);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No matching order found.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <section className="border-b border-[#12100E]/12 bg-[#EDE5D4] py-14 lg:py-20">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
            Client Concierge · Live Lookup
          </p>
          <h1 className="mt-2 font-serif-display text-[clamp(2.2rem,4vw,3.3rem)] font-normal text-[#12100E]">
            Track Your Order Request
          </h1>
          <p className="mt-2 max-w-2xl text-[15px] text-[#575046]">
            Enter your KYORP order reference and the matching email address to check its live
            processing status.
          </p>
        </div>
      </section>

      <section className="py-12 lg:py-16">
        <div className="mx-auto max-w-2xl px-4 sm:px-6">
          <form onSubmit={handleSubmit} noValidate className="space-y-4 border border-[#12100E]/12 bg-[#FBF8F2] p-6 sm:p-8">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="track-ref" className="block text-[13px] font-medium text-[#12100E]">
                  Order Reference *
                </label>
                <input
                  id="track-ref"
                  type="text"
                  value={referenceId}
                  onChange={(e) => setReferenceId(e.target.value)}
                  placeholder="KY-ORD-..."
                  className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] uppercase text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="track-email" className="block text-[13px] font-medium text-[#12100E]">
                  Matching Email *
                </label>
                <input
                  id="track-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                />
              </div>
            </div>

            {error && (
              <p role="alert" className="border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 p-3 text-[13px] text-[#9A3A2E]">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="h-11 w-full bg-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#F6F1E7] hover:bg-[#1B2A22] disabled:opacity-60 sm:w-auto"
            >
              {loading ? "Looking Up Order..." : "Check Status"}
            </button>
          </form>

          {order && (
            <div className="mt-8 border border-[#12100E]/12 bg-[#FBF8F2] p-6 sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#12100E]/12 pb-4">
                <div>
                  <p className="text-[12px] font-medium tracking-[0.06em] text-[#8A6220] tabular-nums">
                    {order.referenceId}
                  </p>
                  <h2 className="mt-1 font-serif-display text-[28px] font-normal text-[#12100E]">
                    {STATUS_LABELS[order.status ?? "pending"] ?? order.status}
                  </h2>
                </div>
                <div className="text-left sm:text-right">
                  <div className="text-[12px] text-[#575046]">
                    Submitted {new Date(order.createdAt).toLocaleDateString("en-IN")}
                  </div>
                  <div className="mt-1 font-serif-display text-[24px] font-medium text-[#12100E] tabular-nums">
                    {formatPriceINR(order.totalINR)}
                  </div>
                </div>
              </div>

              <div className="mt-4 divide-y divide-[#12100E]/10 text-[14px]">
                {order.items.map((item) => (
                  <div key={item.sku} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="text-[#12100E]">
                      {item.quantity}× {item.name}{" "}
                      <span className="text-[12px] text-[#575046] tabular-nums">(SKU {item.sku})</span>
                    </span>
                    <span className="font-medium text-[#12100E] tabular-nums">
                      {formatPriceINR(item.lineTotalINR)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-4 border-t border-[#12100E]/12 pt-4 text-[13px] text-[#575046]">
                <strong className="text-[#12100E]">Dispatch Region:</strong> {order.customer.address}
              </div>

              {(order.courierName || order.trackingNumber || order.trackingUrl) && (
                <div className="mt-4 border border-[#1B2A22]/20 bg-[#EDE5D4]/65 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <Truck className="mt-0.5 h-4 w-4 shrink-0 text-[#1B2A22]" aria-hidden="true" />
                      <div className="text-[13px]">
                        <p className="font-semibold text-[#12100E]">Shipment Tracking</p>
                        {order.courierName && (
                          <p className="text-[#575046]">
                            Courier: <span className="font-medium text-[#12100E]">{order.courierName}</span>
                          </p>
                        )}
                        {order.trackingNumber && (
                          <p className="text-[#575046] tabular-nums">
                            AWB / Tracking No.:{" "}
                            <span className="font-medium text-[#12100E]">{order.trackingNumber}</span>
                          </p>
                        )}
                      </div>
                    </div>
                    {order.trackingUrl && order.trackingUrl.startsWith("https://") && (
                      <a
                        href={order.trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap bg-[#12100E] px-4 text-[12px] font-medium text-[#F6F1E7] transition-colors hover:bg-[#1B2A22]"
                      >
                        <span>Track Shipment</span>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="mt-8 text-center">
            <button
              type="button"
              onClick={() => navigate("#cart")}
              className="text-[13px] font-medium text-[#12100E] underline underline-offset-4 hover:text-[#8A6220]"
            >
              Return to Order Cart
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
