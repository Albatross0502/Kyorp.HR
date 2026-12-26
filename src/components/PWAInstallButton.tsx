import React, { useState } from "react";
import { Download } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

interface PWAInstallButtonProps {
  readonly variant?: "menu" | "footer";
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = "menu" }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const buttonClass =
    variant === "footer"
      ? "inline-flex items-center gap-1.5 text-left text-[14px] text-[#DFC38D] transition-colors hover:text-[#F6F1E7]"
      : "inline-flex h-11 w-full items-center justify-center gap-2 bg-[#12100E] px-4 text-[13px] font-medium text-[#F6F1E7] transition-colors hover:bg-[#1B2A22]";

  if (isInstallable) {
    return (
      <button type="button" onClick={() => void install()} className={buttonClass}>
        <Download className="h-4 w-4" aria-hidden="true" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button type="button" onClick={() => setShowIOSGuide(true)} className={buttonClass}>
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>Install App</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0B0A]/60 p-4"
          >
            <div className="w-full max-w-sm border border-[#12100E]/20 bg-[#FBF8F2] p-6 text-[#12100E]">
              <h3 id="ios-install-title" className="font-serif-display text-[22px] font-medium">
                Install KYORP on iPhone / iPad
              </h3>
              <p className="mt-2 text-[14px] leading-[1.6] text-[#575046]">
                1. Tap the <strong>Share</strong> button in Safari.
                <br />
                2. Scroll down and tap <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 h-10 w-full bg-[#12100E] text-[13px] font-medium text-[#F6F1E7]"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
