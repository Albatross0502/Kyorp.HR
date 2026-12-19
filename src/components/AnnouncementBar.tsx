import React from "react";
import { X } from "lucide-react";
import { useApp } from "../context/AppContext";

export const AnnouncementBar: React.FC = () => {
  const { isAnnouncementVisible, dismissAnnouncement, t } = useApp();

  if (!isAnnouncementVisible) return null;

  return (
    <div
      role="region"
      aria-label="Storefront announcement"
      className="relative flex h-9 items-center justify-center bg-[#121D17] px-10 text-center text-[12px] tracking-[0.04em] text-[#F6F1E7]"
    >
      <p className="truncate">{t("announcement")}</p>
      <button
        type="button"
        onClick={dismissAnnouncement}
        aria-label="Dismiss announcement"
        className="absolute right-2 flex h-7 w-7 items-center justify-center text-[#F6F1E7]/75 transition-colors hover:text-[#DFC38D]"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
};
