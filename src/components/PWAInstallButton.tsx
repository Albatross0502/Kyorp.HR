import React, { useState } from "react";
import { createPortal } from "react-dom";
import { Download, X } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

interface PWAInstallButtonProps {
  readonly variant?: "menu" | "footer" | "header";
  readonly asListItem?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = "menu",
  asListItem = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const buttonClass =
    variant === "header"
      ? "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap border border-[#12100E]/20 bg-[#12100E] px-2.5 text-[12px] font-medium text-[#F6F1E7] transition-colors hover:bg-[#1B2A22] sm:h-9 sm:px-3"
      : variant === "footer"
        ? "inline-flex items-center gap-1.5 text-left text-[14px] text-[#DFC38D] transition-colors hover:text-[#F6F1E7]"
        : "inline-flex h-11 w-full items-center justify-center gap-2 bg-[#12100E] px-4 text-[13px] font-medium text-[#F6F1E7] transition-colors hover:bg-[#1B2A22]";

  const handleClick = () => {
    if (isInstallable) {
      void install();
      return;
    }
    setShowGuide(true);
  };

  // Show header button on all non-installed browsers so users always have a clear Download App action.
  // Keep menu/footer buttons visible when natively installable or on iOS (same behavior as before).
  if (variant !== "header" && !isInstallable && !isIOS) {
    return null;
  }

  const label = variant === "header" ? (
    <>
      <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="hidden sm:inline">Get App</span>
    </>
  ) : (
    <>
      <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>Install App</span>
    </>
  );

  const modal = showGuide
    ? createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0B0A]/65 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm border border-[#12100E]/20 bg-[#FBF8F2] p-6 text-[#12100E] shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <h3 id="pwa-install-title" className="font-serif-display text-[24px] font-medium leading-tight">
                {isIOS ? "Install KYORP on iPhone / iPad" : "Install KYORP App"}
              </h3>
              <button
                type="button"
                aria-label="Close install guide"
                onClick={() => setShowGuide(false)}
                className="flex h-8 w-8 shrink-0 items-center justify-center text-[#575046] hover:text-[#12100E]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {isIOS ? (
              <p className="mt-3 text-[14px] leading-[1.6] text-[#575046]">
                1. Open this site in <strong>Safari</strong>.
                <br />
                2. Tap the <strong>Share</strong> button.
                <br />
                3. Scroll down and tap <strong>Add to Home Screen</strong>.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5 text-[14px] leading-[1.6] text-[#575046]">
                <p>
                  <strong className="text-[#12100E]">Android (Chrome):</strong> Tap the{" "}
                  <strong>⋮ menu</strong> → <strong>Install app</strong> (or{" "}
                  <strong>Add to Home screen</strong>).
                </p>
                <p>
                  <strong className="text-[#12100E]">iPhone / iPad (Safari):</strong> Tap{" "}
                  <strong>Share</strong> → <strong>Add to Home Screen</strong>.
                </p>
                <p>
                  <strong className="text-[#12100E]">Desktop (Chrome / Edge):</strong> Click the{" "}
                  <strong>Install icon</strong> in the browser address bar.
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 h-10 w-full bg-[#12100E] text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22]"
            >
              Got it
            </button>
          </div>
        </div>,
        document.body,
      )
    : null;

  const content = (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label="Download or install KYORP app"
        className={buttonClass}
      >
        {label}
      </button>
      {modal}
    </>
  );

  return asListItem ? <li>{content}</li> : content;
};
