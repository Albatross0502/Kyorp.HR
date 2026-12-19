import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, Pause, Play, Upload, Volume2, VolumeX } from "lucide-react";
import { useApp } from "../context/AppContext";
import { DEFAULT_REELS, MARQUEE_HIGHLIGHTS, ROADMAP_PHASES } from "../data/content";
import { HERO_VIDEO_FALLBACK_PATH, HERO_VIDEO_PATH, SIGNATURE_WELLNESS_BOX_IMAGES, getAssetUrl, getProductImageUrl } from "../data/imageMap";
import { catalogService } from "../services/catalogService";
import { ProductCard } from "../components/ProductCard";
import { ProductMedia } from "../components/ProductMedia";

interface ReelRuntimeState {
  readonly videoUrl?: string;
  readonly isPlaying: boolean;
  readonly isMuted: boolean;
  readonly title: string;
  readonly badge: string;
}

export const HomePage: React.FC = () => {
  const { navigate, addToCart, t, showToast } = useApp();
  const heroVideoRef = useRef<HTMLVideoElement>(null);
  const reelVideoRefs = useRef<Record<number, HTMLVideoElement | null>>({});
  const objectUrlsRef = useRef<string[]>([]);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [heroPlaying, setHeroPlaying] = useState(true);
  const [heroMuted, setHeroMuted] = useState(true);

  const [reelsState, setReelsState] = useState<ReelRuntimeState[]>(() =>
    DEFAULT_REELS.map((r) => ({
      videoUrl: r.defaultVideoUrl,
      isPlaying: false,
      isMuted: true,
      title: r.title,
      badge: r.badge,
    })),
  );

  const divisions = catalogService.getAllDivisions();
  const featuredProducts = catalogService.getFeaturedProducts();
  const flagship = catalogService.getProductBySku("076");
  const heroPoster = catalogService.getProductBySku("001")?.primaryImage ?? undefined;
  const wellnessBoxImg = SIGNATURE_WELLNESS_BOX_IMAGES[0]
    ? getProductImageUrl(SIGNATURE_WELLNESS_BOX_IMAGES[0])
    : null;

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    if (mq.matches) setHeroPlaying(false);
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  useEffect(() => {
    const video = heroVideoRef.current;
    if (!video) return;
    if (prefersReducedMotion || !heroPlaying) {
      video.pause();
    } else {
      video.play().catch(() => {
        setHeroPlaying(false);
      });
    }
  }, [prefersReducedMotion, heroPlaying]);

  useEffect(() => {
    return () => {
      objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const toggleHeroPlay = () => {
    const video = heroVideoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().then(() => setHeroPlaying(true)).catch(() => {});
    } else {
      video.pause();
      setHeroPlaying(false);
    }
  };

  const toggleHeroMute = () => {
    const video = heroVideoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setHeroMuted(nextMuted);
  };

  const toggleReelPlay = (idx: number) => {
    const video = reelVideoRefs.current[idx];
    const current = reelsState[idx];
    if (!current.videoUrl) {
      showToast("Upload an MP4 or WebM video to preview this reel slot.");
      return;
    }
    if (!video) return;
    if (video.paused) {
      video.play().then(() => {
        setReelsState((prev) => prev.map((r, i) => (i === idx ? { ...r, isPlaying: true } : r)));
      }).catch(() => {});
    } else {
      video.pause();
      setReelsState((prev) => prev.map((r, i) => (i === idx ? { ...r, isPlaying: false } : r)));
    }
  };

  const toggleReelMute = (idx: number) => {
    const video = reelVideoRefs.current[idx];
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setReelsState((prev) => prev.map((r, i) => (i === idx ? { ...r, isMuted: nextMuted } : r)));
  };

  const handleReelUpload = (e: React.ChangeEvent<HTMLInputElement>, idx: number) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("video/")) {
      showToast("Please select a valid MP4 or WebM video file.");
      return;
    }
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.push(url);
    const cleanName = file.name.replace(/\.[^/.]+$/, "");
    setReelsState((prev) =>
      prev.map((r, i) =>
        i === idx
          ? {
              ...r,
              videoUrl: url,
              isPlaying: true,
              badge: `Reel 0${idx + 1} · Local Preview`,
              title: cleanName.length > 34 ? `${cleanName.slice(0, 34)}…` : cleanName,
            }
          : r,
      ),
    );
    window.setTimeout(() => {
      const video = reelVideoRefs.current[idx];
      if (video) {
        video.load();
        video.play().catch(() => {});
      }
    }, 60);
    showToast(`Preview loaded for Reel 0${idx + 1}. Upload is local to this session.`);
  };

  return (
    <div>
      {/* 1. HERO SECTION */}
      <section className="relative flex min-h-[74vh] items-end overflow-hidden bg-[#0C0B0A] text-[#F6F1E7] lg:min-h-[80vh]">
        <video
          ref={heroVideoRef}
          autoPlay={!prefersReducedMotion}
          muted={heroMuted}
          loop
          playsInline
          preload="metadata"
          poster={heroPoster}
          className="absolute inset-0 h-full w-full object-cover opacity-70"
        >
          <source src={getAssetUrl(HERO_VIDEO_PATH)} type="video/mp4" />
          <source src={getAssetUrl(HERO_VIDEO_FALLBACK_PATH)} type="video/mp4" />
        </video>

        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#0C0B0A]/92 via-[#0C0B0A]/52 to-[#0C0B0A]/28"
        />

        <div className="relative z-10 mx-auto w-full max-w-[1320px] px-4 pb-16 pt-28 sm:px-6 lg:px-10 lg:pb-24">
          <div className="max-w-3xl">
            <p className="text-[12px] font-medium tracking-[0.14em] text-[#DFC38D]">
              {t("hero_eyebrow")}
            </p>
            <h1 className="mt-4 font-serif-display text-[clamp(2.5rem,5.2vw,4.5rem)] font-normal leading-[1.06] tracking-[-0.01em] text-[#F6F1E7]">
              {t("hero_title")}
            </h1>
            <p className="mt-5 max-w-[60ch] text-[15px] leading-[1.7] text-[#F6F1E7]/85 sm:text-[17px]">
              {t("hero_desc")}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => navigate("#collections")}
                className="inline-flex h-12 items-center gap-2 whitespace-nowrap bg-[#B98A3E] px-7 text-[13px] font-medium tracking-[0.06em] text-[#12100E] transition-colors hover:bg-[#DFC38D]"
              >
                <span>{t("btn_explore")}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => navigate("#about")}
                className="inline-flex h-12 items-center whitespace-nowrap border border-[#F6F1E7]/45 px-7 text-[13px] font-medium tracking-[0.06em] text-[#F6F1E7] transition-colors hover:bg-[#F6F1E7] hover:text-[#12100E]"
              >
                {t("btn_philosophy")}
              </button>
            </div>
          </div>

          {/* Ambient hero video controls */}
          <div className="mt-10 flex items-center gap-2 sm:mt-0 sm:absolute sm:bottom-8 sm:right-10">
            <button
              type="button"
              onClick={toggleHeroPlay}
              aria-label={heroPlaying ? "Pause background video" : "Play background video"}
              className="inline-flex h-9 items-center gap-1.5 border border-[#F6F1E7]/30 bg-[#0C0B0A]/55 px-3 text-[12px] text-[#F6F1E7] transition-colors hover:border-[#DFC38D]"
            >
              {heroPlaying ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{heroPlaying ? "Pause" : "Play"}</span>
            </button>
            <button
              type="button"
              onClick={toggleHeroMute}
              aria-label={heroMuted ? "Unmute background video" : "Mute background video"}
              className="inline-flex h-9 w-9 items-center justify-center border border-[#F6F1E7]/30 bg-[#0C0B0A]/55 text-[#F6F1E7] transition-colors hover:border-[#DFC38D]"
            >
              {heroMuted ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </section>

      {/* 2. BRAND MARQUEE */}
      <div
        aria-label="Brand highlights"
        className="overflow-hidden border-b border-[#12100E]/12 bg-[#121D17] py-3 text-[12px] tracking-[0.06em] text-[#DFC38D]"
      >
        <div className="marquee-track">
          {[...MARQUEE_HIGHLIGHTS, ...MARQUEE_HIGHLIGHTS].map((text, idx) => (
            <span key={idx} className="inline-flex items-center whitespace-nowrap pr-10">
              <span className="mr-10 text-[#F6F1E7]/35" aria-hidden="true">
                ·
              </span>
              {text}
            </span>
          ))}
        </div>
      </div>

      {/* 3. FOUR PILLARS */}
      <section className="border-b border-[#12100E]/12 bg-[#EDE5D4] py-14 lg:py-16">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { title: t("pillar_1_title"), desc: t("pillar_1_desc") },
              { title: t("pillar_2_title"), desc: t("pillar_2_desc") },
              { title: t("pillar_3_title"), desc: t("pillar_3_desc") },
              { title: t("pillar_4_title"), desc: t("pillar_4_desc") },
            ].map((pillar, i) => (
              <div key={pillar.title} className="border-t border-[#12100E]/18 pt-4">
                <span className="text-[11px] font-medium text-[#8A6220] tabular-nums">
                  0{i + 1}
                </span>
                <h2 className="mt-1.5 font-serif-display text-[22px] font-medium text-[#12100E]">
                  {pillar.title}
                </h2>
                <p className="mt-2 text-[14px] leading-[1.6] text-[#575046]">{pillar.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. FLAGSHIP SPOTLIGHT (REAL STUDIO PHOTOGRAPHY) */}
      {flagship && (
        <section className="py-16 lg:py-24">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
            <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-2 lg:gap-16">
              <div className="overflow-hidden border border-[#12100E]/12 bg-[#0C0B0A]">
                <ProductMedia
                  src={flagship.primaryImage}
                  alt={flagship.name}
                  tone={flagship.tone}
                  sku={flagship.sku}
                  priority
                  className="aspect-[4/3] h-full w-full"
                />
              </div>

              <div className="flex flex-col justify-center">
                <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
                  {t("flagship_tag")} · SKU {flagship.sku}
                </p>
                <h2 className="mt-3 font-serif-display text-[clamp(2rem,3.6vw,3.1rem)] font-normal leading-[1.1] text-[#12100E]">
                  {flagship.name}
                </h2>
                <p className="mt-4 max-w-[54ch] text-[15px] leading-[1.75] text-[#575046]">
                  {t("flagship_desc")}
                </p>

                <dl className="mt-6 grid grid-cols-2 gap-6 border-y border-[#12100E]/12 py-5">
                  <div>
                    <dt className="text-[12px] font-medium text-[#12100E]">HydraRoot™</dt>
                    <dd className="mt-1 text-[13px] text-[#575046]">SomaRoot Deep Moisture Matrix</dd>
                  </div>
                  <div>
                    <dt className="text-[12px] font-medium text-[#12100E]">Clinically Tested</dt>
                    <dd className="mt-1 text-[13px] text-[#575046]">Barrier Recovery in 72 Hours</dd>
                  </div>
                </dl>

                <div className="mt-7 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => navigate(`#product?sku=${flagship.sku}`)}
                    className="h-11 bg-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#F6F1E7] transition-colors hover:bg-[#1B2A22]"
                  >
                    {t("view_formulation")}
                  </button>
                  <button
                    type="button"
                    onClick={() => addToCart(flagship.sku, 1)}
                    className="h-11 border border-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#12100E] transition-colors hover:bg-[#12100E] hover:text-[#F6F1E7]"
                  >
                    {t("add_to_order")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 5. SIGNATURE FORMULATIONS (8 REAL SKUs) */}
      <section className="border-t border-[#12100E]/12 bg-[#EDE5D4]/65 py-16 lg:py-24">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
                {t("curated_selection")}
              </p>
              <h2 className="mt-2 font-serif-display text-[clamp(2rem,3.4vw,2.75rem)] font-normal text-[#12100E]">
                {t("featured_title")}
              </h2>
              <p className="mt-2 max-w-xl text-[15px] text-[#575046]">
                Explore core flagships across Skin Science, Body, Hair, Beauty, Oral Science, Baby, and KYORP Men.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate("#collections")}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b border-[#12100E] pb-1 text-[13px] font-medium text-[#12100E] hover:border-[#8A6220] hover:text-[#8A6220]"
            >
              <span>{t("view_all_divisions")}</span>
            </button>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {featuredProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </div>
      </section>

      {/* 6. ECOSYSTEM RAIL — ALL 15 DIVISIONS */}
      <section className="py-16 lg:py-24">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
                {t("ecosystem_eyebrow")}
              </p>
              <h2 className="mt-2 font-serif-display text-[clamp(2rem,3.4vw,2.75rem)] font-normal text-[#12100E]">
                {t("ecosystem_title")}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigate("#collections")}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b border-[#12100E] pb-1 text-[13px] font-medium text-[#12100E] hover:border-[#8A6220] hover:text-[#8A6220]"
            >
              <span>View Directory</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="no-scrollbar mt-10 flex gap-5 overflow-x-auto pb-4 snap-x snap-mandatory">
            {divisions.map((div) => {
              const preview = catalogService.getProductBySku(div.previewSku);
              return (
                <a
                  key={div.id}
                  href={`#category?d=${div.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(`#category?d=${div.id}`);
                  }}
                  className="group flex w-[272px] shrink-0 snap-start flex-col overflow-hidden border border-[#12100E]/12 bg-[#FBF8F2] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(18,16,14,0.07)] sm:w-[290px]"
                >
                  <div className="aspect-[4/3] w-full overflow-hidden border-b border-[#12100E]/10 bg-[#0C0B0A]">
                    <ProductMedia
                      src={preview?.primaryImage ?? null}
                      alt={div.name}
                      tone={div.tone}
                      sku={div.range}
                      className="h-full w-full"
                    />
                  </div>
                  <div className="flex flex-1 flex-col p-5">
                    <div className="flex items-center justify-between text-[11px] text-[#8A6220] tabular-nums">
                      <span>Division {div.num} / 15</span>
                      <span>{div.count} SKUs</span>
                    </div>
                    <h3 className="mt-1.5 font-serif-display text-[22px] font-medium text-[#12100E] group-hover:text-[#8A6220]">
                      {div.name}
                    </h3>
                    <p className="mb-4 mt-1.5 line-clamp-2 text-[13px] leading-[1.5] text-[#575046]">
                      {div.desc}
                    </p>
                    <div className="mt-auto flex items-center justify-between border-t border-[#12100E]/10 pt-3 text-[12px] font-medium text-[#12100E]">
                      <span>{div.status === "live" ? "Active Range" : "In Development"}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-[#8A6220]" aria-hidden="true" />
                    </div>
                  </div>
                </a>
              );
            })}
          </div>
        </div>
      </section>

      {/* 7. RITUAL REELS (LOCAL VIDEO + POSTER FALLBACKS) */}
      <section
        id="reels-showcase-section"
        className="border-t border-[#12100E]/12 bg-[#121D17] py-16 text-[#F6F1E7] lg:py-24"
      >
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <div className="max-w-2xl">
            <p className="text-[12px] font-medium tracking-[0.1em] text-[#DFC38D]">
              KYORP In Motion · Master Rituals
            </p>
            <h2 className="mt-2 font-serif-display text-[clamp(2rem,3.4vw,2.75rem)] font-normal text-[#F6F1E7]">
              Formulations &amp; Botanicals In Real Time
            </h2>
            <p className="mt-3 text-[15px] leading-[1.65] text-[#F6F1E7]/78">
              Preview local botanical extraction footage or load your own MP4/WebM clip into any
              slot below. Uploaded clips stay private to your browser session.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
            {DEFAULT_REELS.map((reel, idx) => {
              const state = reelsState[idx];
              const poster = catalogService.getProductBySku(reel.defaultPosterSku)?.primaryImage ?? undefined;
              return (
                <div
                  key={reel.id}
                  className="relative flex aspect-[4/5] flex-col justify-between overflow-hidden border border-[#F6F1E7]/16 bg-[#0C0B0A]"
                >
                  {state.videoUrl ? (
                    <video
                      ref={(el) => {
                        reelVideoRefs.current[idx] = el;
                      }}
                      src={state.videoUrl}
                      poster={poster}
                      muted={state.isMuted}
                      loop
                      playsInline
                      preload="metadata"
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  ) : (
                    poster && (
                      <img
                        src={poster}
                        alt={reel.title}
                        loading="lazy"
                        className="absolute inset-0 h-full w-full object-cover opacity-85"
                      />
                    )
                  )}

                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-[#0C0B0A]/92 via-[#0C0B0A]/25 to-[#0C0B0A]/55"
                  />

                  <div className="relative z-10 flex items-center justify-between gap-2 p-4">
                    <span className="text-[11px] font-medium tracking-[0.06em] text-[#DFC38D]">
                      {state.badge}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {state.videoUrl && (
                        <button
                          type="button"
                          onClick={() => toggleReelMute(idx)}
                          aria-label={state.isMuted ? `Unmute reel ${idx + 1}` : `Mute reel ${idx + 1}`}
                          className="flex h-8 w-8 items-center justify-center border border-[#F6F1E7]/30 bg-[#0C0B0A]/60 text-[#F6F1E7] hover:border-[#DFC38D]"
                        >
                          {state.isMuted ? <VolumeX className="h-3.5 w-3.5" aria-hidden="true" /> : <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleReelPlay(idx)}
                        aria-label={state.isPlaying ? `Pause reel ${idx + 1}` : `Play reel ${idx + 1}`}
                        className="flex h-8 w-8 items-center justify-center border border-[#F6F1E7]/30 bg-[#0C0B0A]/60 text-[#F6F1E7] hover:border-[#DFC38D]"
                      >
                        {state.isPlaying ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
                      </button>
                    </div>
                  </div>

                  <div className="relative z-10 p-5">
                    <p className="text-[11px] tracking-[0.06em] text-[#DFC38D]">{reel.tagline}</p>
                    <h3 className="mt-1 font-serif-display text-[24px] font-normal leading-tight text-[#F6F1E7]">
                      {state.title}
                    </h3>
                    <p className="mt-2 text-[13px] leading-[1.55] text-[#F6F1E7]/78">
                      {reel.description}
                    </p>
                    <label className="mt-4 inline-flex h-9 cursor-pointer items-center gap-2 border border-[#F6F1E7]/35 bg-[#0C0B0A]/55 px-3.5 text-[12px] font-medium text-[#F6F1E7] transition-colors hover:border-[#DFC38D] hover:text-[#DFC38D]">
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{state.videoUrl ? "Replace video" : "Load local video"}</span>
                      <input
                        type="file"
                        accept="video/*"
                        onChange={(e) => handleReelUpload(e, idx)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 8. KEY METRICS BAND */}
      <section className="bg-[#1B2A22] py-14 text-[#F6F1E7] lg:py-16">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <div className="grid grid-cols-2 gap-8 lg:grid-cols-4">
            {[
              { value: "15", label: t("stat_divisions"), sub: "From Skin Science to HealthTech" },
              { value: "429", label: t("stat_skus"), sub: "Frozen master register" },
              { value: "6", label: t("stat_languages"), sub: "Devanagari & Latin scripts" },
              { value: "30Y", label: t("stat_vision"), sub: "A multi-generational house" },
            ].map((stat) => (
              <div key={stat.label} className="border-t border-[#DFC38D]/40 pt-4">
                <div className="font-serif-display text-[44px] font-normal leading-none text-[#DFC38D] tabular-nums sm:text-[54px]">
                  {stat.value}
                </div>
                <div className="mt-2.5 text-[13px] font-medium text-[#F6F1E7]">{stat.label}</div>
                <div className="mt-1 text-[12px] text-[#F6F1E7]/70">{stat.sub}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 9. INSTITUTIONAL CARE TEASER */}
      <section className="py-16 lg:py-24">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <div className="grid grid-cols-1 items-stretch overflow-hidden border border-[#12100E]/12 bg-[#EDE5D4] lg:grid-cols-12">
            <div className="flex flex-col justify-center p-8 sm:p-12 lg:col-span-7">
              <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
                {t("b2b_eyebrow")}
              </p>
              <h2 className="mt-3 font-serif-display text-[clamp(1.9rem,3vw,2.75rem)] font-normal leading-[1.15] text-[#12100E]">
                {t("b2b_title")}
              </h2>
              <p className="mt-4 max-w-[58ch] text-[15px] leading-[1.7] text-[#575046]">
                {t("b2b_desc")}
              </p>
              <div className="mt-7">
                <button
                  type="button"
                  onClick={() => navigate("#institutional")}
                  className="inline-flex h-11 items-center gap-2 bg-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#F6F1E7] transition-colors hover:bg-[#1B2A22]"
                >
                  <span>{t("btn_explore_inst")}</span>
                </button>
              </div>
            </div>
            <div className="min-h-[260px] bg-[#0C0B0A] lg:col-span-5">
              <ProductMedia
                src={wellnessBoxImg}
                alt="KYORP Signature Wellness Box"
                tone="#1B2A22"
                sku="16B"
                className="h-full w-full"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 10. 30-YEAR ROADMAP */}
      <section className="border-t border-[#12100E]/12 py-16 lg:py-24">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          <div className="max-w-2xl">
            <p className="text-[12px] font-medium tracking-[0.1em] text-[#8A6220]">
              {t("roadmap_tag")}
            </p>
            <h2 className="mt-2 font-serif-display text-[clamp(2rem,3.4vw,2.75rem)] font-normal text-[#12100E]">
              {t("roadmap_title")}
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-5">
            {ROADMAP_PHASES.map((item) => (
              <div key={item.phase} className="border-t-2 border-[#B98A3E] pt-4">
                <p className="text-[12px] font-medium text-[#8A6220]">{item.phase}</p>
                <h3 className="mt-2 font-serif-display text-[22px] font-medium text-[#12100E]">
                  {item.title}
                </h3>
                <p className="mt-2 text-[13px] leading-[1.6] text-[#575046]">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
