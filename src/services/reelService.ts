import { collection, getDocs, query, where } from "firebase/firestore";
import { DEFAULT_REELS } from "../data/content";
import type { ReelItem } from "../types";
import { db } from "./firebase";

export interface ResolvedReel extends ReelItem {
  readonly videoUrl: string;
  readonly isCustom: boolean;
}

const VALID_REEL_IDS = ["0", "1", "2"] as const;

export function buildDefaultResolvedReels(): ResolvedReel[] {
  return DEFAULT_REELS.map((r) => ({
    ...r,
    videoUrl: r.defaultVideoUrl ?? "",
    isCustom: false,
  }));
}

export const reelService = {
  /**
   * Fetches public Ritual Reel overrides from Firestore and merges them onto DEFAULT_REELS.
   * Always falls back gracefully to DEFAULT_REELS if offline or unreachable so the storefront never breaks.
   */
  async getReels(): Promise<ResolvedReel[]> {
    const base = buildDefaultResolvedReels();
    try {
      const snap = await getDocs(
        query(collection(db, "reelConfigs"), where("reelId", "in", [...VALID_REEL_IDS])),
      );
      if (snap.empty) {
        return base;
      }
      const overrides = new Map<number, Record<string, unknown>>();
      for (const docSnap of snap.docs) {
        const d = docSnap.data();
        const parsedId = Number(d.reelId ?? docSnap.id);
        if (parsedId === 0 || parsedId === 1 || parsedId === 2) {
          overrides.set(parsedId, d);
        }
      }
      return base.map((reel) => {
        const ov = overrides.get(reel.id);
        if (!ov) return reel;
        const badge = typeof ov.badge === "string" && ov.badge.trim() ? ov.badge.trim() : reel.badge;
        const tagline = typeof ov.tagline === "string" && ov.tagline.trim() ? ov.tagline.trim() : reel.tagline;
        const title = typeof ov.title === "string" && ov.title.trim() ? ov.title.trim() : reel.title;
        const description =
          typeof ov.description === "string" && ov.description.trim()
            ? ov.description.trim()
            : reel.description;
        const rawVideoUrl = typeof ov.videoUrl === "string" ? ov.videoUrl.trim() : "";
        const safeVideoUrl =
          rawVideoUrl === "" ||
          rawVideoUrl.startsWith("https://") ||
          ((rawVideoUrl.startsWith("/image/") || rawVideoUrl.startsWith("/video/")) &&
            !rawVideoUrl.includes("..") &&
            !/[?#\s]/.test(rawVideoUrl))
            ? rawVideoUrl
            : reel.videoUrl;
        return {
          ...reel,
          badge,
          tagline,
          title,
          description,
          videoUrl: safeVideoUrl,
          isCustom: true,
        };
      });
    } catch {
      return base;
    }
  },
};
