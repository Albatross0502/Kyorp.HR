import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type {
  CartItem,
  CurrencyCode,
  LanguageCode,
  OrderRequestPayload,
  RouteState,
  RouteView,
} from "../types";
import { t as translate } from "../data/translations";
import { catalogService } from "../services/catalogService";
import { upsertCartItem } from "../utils/catalogLogic";

const VALID_VIEWS = new Set<RouteView>([
  "home",
  "about",
  "collections",
  "category",
  "product",
  "institutional",
  "contact",
  "cart",
  "wishlist",
  "track",
  "admin",
  "shipping",
  "returns",
  "privacy",
  "terms",
]);

function parseHash(rawHash: string): RouteState {
  const clean = (rawHash || "#home").replace(/^#/, "");
  const [pathPart, queryPart] = clean.split("?");
  const params: Record<string, string> = {};
  if (queryPart) {
    const searchParams = new URLSearchParams(queryPart);
    searchParams.forEach((value, key) => {
      params[key] = value;
    });
  }
  if (pathPart === "reels" || pathPart === "reels-showcase-section") {
    return { view: "home", params: { section: "reels-showcase-section" } };
  }
  const view: RouteView = VALID_VIEWS.has(pathPart as RouteView) ? (pathPart as RouteView) : "home";
  return { view, params };
}

function readStoredString(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readStoredJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

interface AppContextValue {
  readonly route: RouteState;
  readonly lang: LanguageCode;
  readonly curr: CurrencyCode;
  readonly cart: readonly CartItem[];
  readonly wishlist: readonly string[];
  readonly cartCount: number;
  readonly wishCount: number;
  readonly isSearchOpen: boolean;
  readonly isPrefOpen: boolean;
  readonly isMobileMenuOpen: boolean;
  readonly isAnnouncementVisible: boolean;
  readonly toastMessage: string | null;
  readonly receiptOrder: OrderRequestPayload | null;
  readonly t: (key: string) => string;
  readonly navigate: (hash: string) => void;
  readonly addToCart: (sku: string, qty?: number) => void;
  readonly changeCartQty: (sku: string, delta: number) => void;
  readonly removeCartItem: (sku: string) => void;
  readonly clearCart: () => void;
  readonly toggleWishlist: (sku: string) => void;
  readonly addAllWishlistToCart: () => void;
  readonly clearWishlist: () => void;
  readonly setPreferences: (lang: LanguageCode, curr: CurrencyCode) => void;
  readonly openSearch: () => void;
  readonly closeSearch: () => void;
  readonly openPref: () => void;
  readonly closePref: () => void;
  readonly openMobileMenu: () => void;
  readonly closeMobileMenu: () => void;
  readonly dismissAnnouncement: () => void;
  readonly showToast: (msg: string) => void;
  readonly openReceipt: (order: OrderRequestPayload) => void;
  readonly closeReceipt: () => void;
  readonly catalogVersion: number;
  readonly notifyCatalogUpdated: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [route, setRoute] = useState<RouteState>(() => parseHash(window.location.hash));
  const [lang, setLang] = useState<LanguageCode>(() => {
    const saved = readStoredString("kyorp_lang") as LanguageCode | null;
    return saved && ["en", "hi", "fr", "es", "it", "de"].includes(saved) ? saved : "en";
  });
  const [curr, setCurr] = useState<CurrencyCode>(() => {
    const saved = readStoredString("kyorp_curr") as CurrencyCode | null;
    return saved && ["INR", "USD", "GBP"].includes(saved) ? saved : "INR";
  });
  const [cart, setCart] = useState<CartItem[]>(() => {
    const stored = readStoredJSON<CartItem[]>("kyorp_cart", []);
    return Array.isArray(stored) ? stored.filter((i) => i && typeof i.sku === "string" && i.qty > 0) : [];
  });
  const [wishlist, setWishlist] = useState<string[]>(() => {
    const stored = readStoredJSON<string[]>("kyorp_wish", []);
    return Array.isArray(stored) ? Array.from(new Set(stored.filter((s) => typeof s === "string"))) : [];
  });

  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isPrefOpen, setIsPrefOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isAnnouncementVisible, setIsAnnouncementVisible] = useState(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<OrderRequestPayload | null>(null);
  const [catalogVersion, setCatalogVersion] = useState(0);

  const notifyCatalogUpdated = useCallback(() => {
    setCatalogVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    let active = true;
    catalogService.hydrateFromServer().then((updated) => {
      if (active && updated) {
        setCatalogVersion((v) => v + 1);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    try {
      localStorage.setItem("kyorp_lang", lang);
      localStorage.setItem("kyorp_curr", curr);
      localStorage.setItem("kyorp_cart", JSON.stringify(cart));
      localStorage.setItem("kyorp_wish", JSON.stringify(wishlist));
    } catch {
      // Ignore storage quota errors
    }
  }, [lang, curr, cart, wishlist]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.classList.toggle("lang-hi", lang === "hi");
  }, [lang]);

  useEffect(() => {
    const handleHashChange = () => {
      const next = parseHash(window.location.hash);
      setRoute(next);
      setIsMobileMenuOpen(false);
      if (next.params.section) {
        window.setTimeout(() => {
          document.getElementById(next.params.section)?.scrollIntoView({ behavior: "smooth" });
        }, 80);
      } else {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (e.key === "/" && activeTag !== "INPUT" && activeTag !== "TEXTAREA" && activeTag !== "SELECT") {
        e.preventDefault();
        setIsSearchOpen(true);
      } else if (e.key === "Escape") {
        setIsSearchOpen(false);
        setIsPrefOpen(false);
        setIsMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const navigate = useCallback((hash: string) => {
    const target = hash.startsWith("#") ? hash : `#${hash}`;
    setIsSearchOpen(false);
    setIsMobileMenuOpen(false);
    if (window.location.hash === target) {
      const parsed = parseHash(target);
      setRoute(parsed);
      if (parsed.params.section) {
        document.getElementById(parsed.params.section)?.scrollIntoView({ behavior: "smooth" });
      } else {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } else {
      window.location.hash = target;
    }
  }, []);

  const addToCart = useCallback(
    (sku: string, qty = 1) => {
      const prod = catalogService.getProductBySku(sku);
      if (!prod || prod.status !== "live") {
        showToast("This formulation is in regulatory development and cannot be ordered yet.");
        return;
      }
      setCart((prev) => upsertCartItem(prev, prod.sku, qty));
      showToast(`${prod.name} (SKU ${prod.sku}) added to your order request.`);
    },
    [showToast],
  );

  const changeCartQty = useCallback((sku: string, delta: number) => {
    setCart((prev) => upsertCartItem(prev, sku, delta));
  }, []);

  const removeCartItem = useCallback(
    (sku: string) => {
      const prod = catalogService.getProductBySku(sku);
      setCart((prev) => prev.filter((item) => item.sku !== sku));
      showToast(`${prod ? prod.name : `SKU ${sku}`} removed from your order request.`);
    },
    [showToast],
  );

  const clearCart = useCallback(() => {
    setCart([]);
    showToast("Order request cleared.");
  }, [showToast]);

  const toggleWishlist = useCallback(
    (sku: string) => {
      const prod = catalogService.getProductBySku(sku);
      const key = prod?.sku ?? sku;
      setWishlist((prev) => {
        if (prev.includes(key)) {
          showToast(`${prod ? prod.name : `SKU ${key}`} removed from wishlist.`);
          return prev.filter((item) => item !== key);
        }
        showToast(`${prod ? prod.name : `SKU ${key}`} saved to wishlist.`);
        return [...prev, key];
      });
    },
    [showToast],
  );

  const addAllWishlistToCart = useCallback(() => {
    const liveSkus = wishlist.filter((sku) => catalogService.getProductBySku(sku)?.status === "live");
    if (liveSkus.length === 0) {
      showToast("Saved formulations are currently in regulatory development.");
      return;
    }
    setCart((prev) => {
      let next = prev;
      for (const sku of liveSkus) {
        next = upsertCartItem(next, sku, 1);
      }
      return next;
    });
    showToast(`Added ${liveSkus.length} formulation${liveSkus.length === 1 ? "" : "s"} to your order request.`);
  }, [wishlist, showToast]);

  const clearWishlist = useCallback(() => {
    setWishlist([]);
    showToast("Wishlist cleared.");
  }, [showToast]);

  const setPreferences = useCallback(
    (nextLang: LanguageCode, nextCurr: CurrencyCode) => {
      setLang(nextLang);
      setCurr(nextCurr);
      setIsPrefOpen(false);
      showToast(
        nextCurr !== "INR"
          ? `Preferences updated. Display set to ${nextCurr} (billing remains in INR).`
          : "Preferences updated.",
      );
    },
    [showToast],
  );

  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + item.qty, 0), [cart]);
  const wishCount = wishlist.length;
  const t = useCallback((key: string) => translate(lang, key), [lang]);

  const value: AppContextValue = useMemo(
    () => ({
      route,
      lang,
      curr,
      cart,
      wishlist,
      cartCount,
      wishCount,
      isSearchOpen,
      isPrefOpen,
      isMobileMenuOpen,
      isAnnouncementVisible,
      toastMessage,
      receiptOrder,
      t,
      navigate,
      addToCart,
      changeCartQty,
      removeCartItem,
      clearCart,
      toggleWishlist,
      addAllWishlistToCart,
      clearWishlist,
      setPreferences,
      openSearch: () => setIsSearchOpen(true),
      closeSearch: () => setIsSearchOpen(false),
      openPref: () => setIsPrefOpen(true),
      closePref: () => setIsPrefOpen(false),
      openMobileMenu: () => setIsMobileMenuOpen(true),
      closeMobileMenu: () => setIsMobileMenuOpen(false),
      dismissAnnouncement: () => setIsAnnouncementVisible(false),
      showToast,
      openReceipt: (order) => setReceiptOrder(order),
      closeReceipt: () => {
        setReceiptOrder(null);
        navigate("#home");
      },
      catalogVersion,
      notifyCatalogUpdated,
    }),
    [
      route,
      lang,
      curr,
      cart,
      wishlist,
      cartCount,
      wishCount,
      isSearchOpen,
      isPrefOpen,
      isMobileMenuOpen,
      isAnnouncementVisible,
      toastMessage,
      receiptOrder,
      t,
      navigate,
      addToCart,
      changeCartQty,
      removeCartItem,
      clearCart,
      toggleWishlist,
      addAllWishlistToCart,
      clearWishlist,
      setPreferences,
      showToast,
      catalogVersion,
      notifyCatalogUpdated,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
