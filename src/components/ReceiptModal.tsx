import React from "react";
import { Printer } from "lucide-react";
import { useApp } from "../context/AppContext";
import { BRAND_CONFIG } from "../data/content";
import { formatPriceINR } from "../utils/formatters";

export const ReceiptModal: React.FC = () => {
  const { receiptOrder, closeReceipt } = useApp();

  if (!receiptOrder) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-heading"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0C0B0A]/75 p-4"
    >
      <div
        id="printable-order-section"
        className="w-full max-w-2xl border border-[#12100E]/15 bg-[#FBF8F2] p-6 shadow-2xl sm:p-10"
      >
        {receiptOrder.submissionMode === "server_saved" ? (
          <div className="mb-5 border border-[#1B2A22]/35 bg-[#1B2A22]/8 p-3.5 text-[13px] text-[#12100E]">
            <strong className="text-[#1B2A22]">Order Request Saved ({receiptOrder.status ?? "pending"}):</strong>{" "}
            Your request and server-verified INR total have been recorded in the KYORP database.
            No payment has been collected yet.
          </div>
        ) : (
          <div className="mb-5 border border-[#B98A3E]/50 bg-[#EDE5D4] p-3.5 text-[13px] text-[#12100E]">
            <strong>Preview Draft (Local Demo Mode):</strong> No real order has been transmitted and
            no payment has been taken.
          </div>
        )}

        <div className="flex flex-col justify-between gap-4 border-b border-[#B98A3E] pb-5 sm:flex-row sm:items-start">
          <div>
            <h2
              id="receipt-modal-heading"
              className="font-serif-display text-[32px] font-medium tracking-[0.18em] text-[#12100E]"
            >
              {BRAND_CONFIG.name}
            </h2>
            <p className="text-[12px] tracking-[0.06em] text-[#8A6220]">{BRAND_CONFIG.tagline}</p>
            <p className="mt-1 text-[12px] text-[#575046]">{BRAND_CONFIG.legalName}</p>
          </div>
          <div className="sm:text-right">
            <div className="text-[14px] font-semibold text-[#12100E] tabular-nums">
              {receiptOrder.referenceId}
            </div>
            <div className="text-[12px] text-[#575046]">
              {new Date(receiptOrder.createdAt).toLocaleString("en-IN")}
            </div>
          </div>
        </div>

        <div className="mt-5 text-[13px] leading-[1.6] text-[#575046]">
          <p>
            <strong className="text-[#12100E]">Recipient:</strong> {receiptOrder.customer.name} ·{" "}
            {receiptOrder.customer.phone} · {receiptOrder.customer.email}
          </p>
          <p className="mt-1">
            <strong className="text-[#12100E]">Dispatch Address:</strong>{" "}
            {receiptOrder.customer.address}
          </p>
        </div>

        <div className="mt-6 border-t border-[#12100E]/12">
          <div className="divide-y divide-[#12100E]/10">
            {receiptOrder.items.map((item) => (
              <div key={item.sku} className="flex items-baseline justify-between gap-4 py-3 text-[14px]">
                <div className="min-w-0">
                  <span className="font-medium text-[#12100E] tabular-nums">{item.quantity}×</span>{" "}
                  <span className="text-[#12100E]">{item.name}</span>{" "}
                  <span className="text-[12px] text-[#575046] tabular-nums">(SKU {item.sku})</span>
                </div>
                <span className="shrink-0 font-medium text-[#12100E] tabular-nums">
                  {formatPriceINR(item.lineTotalINR)}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-4 space-y-1.5 border-t border-[#12100E]/12 pt-4 text-[14px]">
          <div className="flex justify-between text-[#575046]">
            <span>Subtotal</span>
            <span className="tabular-nums">{formatPriceINR(receiptOrder.subtotalINR)}</span>
          </div>
          <div className="flex justify-between text-[#575046]">
            <span>Standard Shipping</span>
            <span className="tabular-nums">
              {receiptOrder.shippingINR === 0 ? "Complimentary" : formatPriceINR(receiptOrder.shippingINR)}
            </span>
          </div>
          <div className="flex items-baseline justify-between border-t border-[#12100E]/12 pt-3">
            <span className="font-semibold text-[#12100E]">Estimated Total (INR)</span>
            <span className="font-serif-display text-[26px] font-semibold text-[#12100E] tabular-nums">
              {formatPriceINR(receiptOrder.totalINR)}
            </span>
          </div>
        </div>

        <div className="no-print mt-8 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-11 items-center justify-center gap-2 border border-[#12100E]/25 px-5 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            <span>Print Summary</span>
          </button>
          <button
            type="button"
            onClick={closeReceipt}
            className="inline-flex h-11 items-center justify-center bg-[#12100E] px-6 text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
