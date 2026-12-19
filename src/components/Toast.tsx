import React from "react";
import { Check } from "lucide-react";
import { useApp } from "../context/AppContext";

export const Toast: React.FC = () => {
  const { toastMessage } = useApp();

  if (!toastMessage) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-2.5 border border-[#B98A3E]/60 bg-[#121D17] px-4 py-3 text-[13px] text-[#F6F1E7] shadow-xl"
    >
      <Check className="h-4 w-4 shrink-0 text-[#DFC38D]" aria-hidden="true" />
      <span>{toastMessage}</span>
    </div>
  );
};
