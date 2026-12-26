import React, { useEffect, useState } from "react";
import { BRAND_LOGO_PATH, getAssetUrl } from "../data/imageMap";

interface BrandLogoProps {
  readonly className?: string;
  readonly variant?: "dark" | "light";
  readonly compact?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  className = "",
  variant = "dark",
  compact = false,
}) => {
  const [failed, setFailed] = useState(false);

  return (
    <span className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 sm:gap-2.5 ${className}`}>
      {!failed ? (
        <img
          src={getAssetUrl(BRAND_LOGO_PATH)}
          alt="KYORP monogram"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={`${compact ? "h-8 w-8" : "h-9 w-9"} rounded-sm bg-[#0C0B0A] object-cover`}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`inline-flex ${compact ? "h-8 w-8 text-sm" : "h-9 w-9 text-base"} items-center justify-center rounded-sm bg-[#0C0B0A] font-serif-display font-semibold text-[#DFC38D]`}
        >
          K
        </span>
      )}
      <span
        className={`font-serif-display text-[18px] font-semibold tracking-[0.16em] sm:text-[22px] sm:tracking-[0.2em] ${
          variant === "light" ? "text-[#F6F1E7]" : "text-[#12100E]"
        }`}
      >
        KYORP
      </span>
    </span>
  );
};

interface ProductVesselFallbackProps {
  readonly label: string;
  readonly tone: string;
  readonly sku?: string;
}

export const ProductVesselFallback: React.FC<ProductVesselFallbackProps> = ({
  label,
  tone,
  sku,
}) => {
  const cleanLabel = label.replace(/™|®/g, "").slice(0, 18).toUpperCase();

  return (
    <div className="flex h-full w-full items-center justify-center bg-[#EFE9DC] p-4">
      <svg
        viewBox="0 0 240 180"
        className="h-full w-full max-w-[240px]"
        role="img"
        aria-label={label}
        xmlns="http://www.w3.org/2000/svg"
      >
        <ellipse cx="120" cy="158" rx="44" ry="6" fill="rgba(18,16,14,0.09)" />
        <g transform="translate(120, 92)">
          <rect x="-12" y="-58" width="24" height="16" rx="2" fill={tone} opacity="0.92" />
          <rect x="-7" y="-68" width="14" height="11" rx="1.5" fill="#B98A3E" />
          <rect x="-2" y="-76" width="4" height="9" fill="#B98A3E" />
          <path
            d="M-30 -40 C-30 -42, -16 -43, 0 -43 C16 -43, 30 -42, 30 -40 L32 54 C32 59, 26 62, 0 62 C-26 62, -32 59, -32 54 Z"
            fill={tone}
          />
          <path
            d="M-26 -36 L-24 50"
            stroke="rgba(246,241,231,0.22)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <rect
            x="-23"
            y="-14"
            width="46"
            height="50"
            rx="1"
            fill="#FBF8F2"
            stroke="#B98A3E"
            strokeWidth="0.8"
          />
          <text
            x="0"
            y="-2"
            fill="#9A702B"
            fontFamily="Cormorant Garamond, Georgia, serif"
            fontSize="7"
            fontWeight="600"
            textAnchor="middle"
            letterSpacing="1.2"
          >
            KYORP
          </text>
          <line x1="-13" y1="3" x2="13" y2="3" stroke="#B98A3E" strokeWidth="0.5" />
          <text
            x="0"
            y="14"
            fill="#12100E"
            fontFamily="Jost, sans-serif"
            fontSize="4.2"
            fontWeight="500"
            textAnchor="middle"
          >
            {cleanLabel}
          </text>
          <text
            x="0"
            y="26"
            fill="#575046"
            fontFamily="Jost, sans-serif"
            fontSize="3.6"
            textAnchor="middle"
            letterSpacing="0.5"
          >
            {sku ? `SKU ${sku}` : "ORIGINAL PURITY"}
          </text>
        </g>
      </svg>
    </div>
  );
};

interface ProductMediaProps {
  readonly src: string | null;
  readonly alt: string;
  readonly tone: string;
  readonly sku?: string;
  readonly className?: string;
  readonly priority?: boolean;
}

export const ProductMedia: React.FC<ProductMediaProps> = ({
  src,
  alt,
  tone,
  sku,
  className = "",
  priority = false,
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  if (!src || imgError) {
    return (
      <div className={`overflow-hidden ${className}`}>
        <ProductVesselFallback label={alt} tone={tone} sku={sku} />
      </div>
    );
  }

  return (
    <div className={`overflow-hidden bg-[#0C0B0A] ${className}`}>
      <img
        src={src}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        decoding={priority ? "sync" : "async"}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className="h-full w-full object-cover object-center transition-transform duration-300 ease-out group-hover:scale-[1.03]"
      />
    </div>
  );
};
