import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, Download, Image as ImageIcon, LogOut, Plus, Printer, RefreshCw, ShieldCheck, Trash2, Truck, Upload, X } from "lucide-react";
import { useApp } from "../context/AppContext";
import { appsScriptClient, type AppsScriptPingResult } from "../services/appsScriptClient";
import {
  adminService,
  authService,
  type ActivityLogEntry,
  type AdminProductRow,
  type AdminSubscriber,
  type IntegrationSettings,
  type SheetsOutboxEvent,
} from "../services/authService";
import { catalogService } from "../services/catalogService";
import { buildDefaultResolvedReels, reelService, type ResolvedReel } from "../services/reelService";
import { getAssetUrl } from "../data/imageMap";
import {
  MAX_PRODUCT_IMAGES,
  getFriendlyFirestoreMessage,
  isValidAppsScriptUrl,
  normalizeProductImageUrl,
  normalizeReelVideoUrl,
} from "../services/firebaseLogic";
import type {
  AuthSession,
  ContactEnquiryPayload,
  InstitutionalEnquiryPayload,
  OrderRequestPayload,
  ProductStatus,
  WaitlistRequestPayload,
} from "../types";
import { formatPriceINR } from "../utils/formatters";
import { extractDriveFolderId, prepareImageForDriveUpload } from "../utils/imageUpload";
import { computeSalesAnalytics } from "../utils/salesAnalytics";

type AdminTab = "overview" | "orders" | "institutional" | "messages" | "catalog" | "reels" | "integrations";

const ORDER_STATUS_OPTIONS: ReadonlyArray<NonNullable<OrderRequestPayload["status"]>> = [
  "pending",
  "confirmed",
  "packed",
  "dispatched",
  "delivered",
  "cancelled",
];

const INST_STATUS_OPTIONS: ReadonlyArray<NonNullable<InstitutionalEnquiryPayload["status"]>> = [
  "new",
  "reviewing",
  "quoted",
  "closed",
];

const CONTACT_STATUS_OPTIONS: ReadonlyArray<NonNullable<ContactEnquiryPayload["status"]>> = [
  "new",
  "in_progress",
  "resolved",
];

function csvCell(value: unknown): string {
  const str = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]): void {
  const lines = [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const DEFAULT_SETTINGS: IntegrationSettings = {
  appsScriptWebhookUrl:
    "https://script.google.com/macros/s/AKfycbx0SRc26MpOJJHE6YFAmj0CUqJtvWPbxoCTc91R0ltN5_X4RBZRAepGB9GJjyJn7qBF/exec",
  workbookLabel: "KYORP Operations Sheet",
  driveFolderUrl: "https://drive.google.com/drive/folders/1ijnRILWst3_sOYrZ30Ezxm4CdL1InBIg?usp=drive_link",
  whatsappAlertsEnabled: false,
};

export const AdminPage: React.FC = () => {
  const { showToast, notifyCatalogUpdated, navigate } = useApp();

  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<AuthSession>({
    authenticated: false,
    user: null,
    phaseNote: "Firebase Google Auth",
  });
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Dashboard state
  const [tab, setTab] = useState<AdminTab>("overview");
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [orders, setOrders] = useState<OrderRequestPayload[]>([]);
  const [instEnquiries, setInstEnquiries] = useState<InstitutionalEnquiryPayload[]>([]);
  const [contactEnquiries, setContactEnquiries] = useState<ContactEnquiryPayload[]>([]);
  const [subscribers, setSubscribers] = useState<AdminSubscriber[]>([]);
  const [waitlistRequests, setWaitlistRequests] = useState<WaitlistRequestPayload[]>([]);
  const [outboxEvents, setOutboxEvents] = useState<SheetsOutboxEvent[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [orderSearch, setOrderSearch] = useState("");
  const [invoiceOrder, setInvoiceOrder] = useState<OrderRequestPayload | null>(null);
  const [trackingOrder, setTrackingOrder] = useState<OrderRequestPayload | null>(null);
  const [trackingCourier, setTrackingCourier] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");
  const [trackingError, setTrackingError] = useState<string | null>(null);
  const [savingTracking, setSavingTracking] = useState(false);

  // Catalog editor state
  const CATALOG_PAGE_SIZE = 30;
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogDivision, setCatalogDivision] = useState("all");
  const [catalogPhotoFilter, setCatalogPhotoFilter] = useState<"all" | "missing" | "custom">("all");
  const [catalogPage, setCatalogPage] = useState(0);
  const [catalogRows, setCatalogRows] = useState<AdminProductRow[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [statusDrafts, setStatusDrafts] = useState<Record<string, ProductStatus>>({});
  const [savingSku, setSavingSku] = useState<string | null>(null);

  // Photo manager modal state
  const [photoModalRow, setPhotoModalRow] = useState<AdminProductRow | null>(null);
  const [photoDraft, setPhotoDraft] = useState<string[]>([]);
  const [newPhotoUrl, setNewPhotoUrl] = useState("");
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [savingPhotos, setSavingPhotos] = useState(false);
  const [uploadingPhotos, setUploadingPhotos] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Ritual Reels state (Admin-only management for HomePage 3-video section)
  const [reels, setReels] = useState<ResolvedReel[]>(() => buildDefaultResolvedReels());
  const [reelDrafts, setReelDrafts] = useState<
    Record<number, { badge: string; tagline: string; title: string; description: string; videoUrl: string }>
  >(() =>
    Object.fromEntries(
      buildDefaultResolvedReels().map((r) => [
        r.id,
        {
          badge: r.badge,
          tagline: r.tagline,
          title: r.title,
          description: r.description,
          videoUrl: r.videoUrl,
        },
      ]),
    ),
  );
  const [savingReelId, setSavingReelId] = useState<number | null>(null);
  const [reelErrors, setReelErrors] = useState<Record<number, string>>({});

  // Integrations state
  const [settings, setSettings] = useState<IntegrationSettings>(DEFAULT_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const [verifyingSheets, setVerifyingSheets] = useState(false);
  const [sheetsReport, setSheetsReport] = useState<AppsScriptPingResult | null>(null);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [replayingEventId, setReplayingEventId] = useState<string | null>(null);
  const [testingWhatsApp, setTestingWhatsApp] = useState(false);

  const firebaseMeta = authService.getFirebaseMeta();
  const divisions = catalogService.getAllDivisions();

  useEffect(() => {
    const unsub = authService.subscribe(({ ready, session: nextSession }) => {
      setAuthReady(ready);
      setSession(nextSession);
    });
    return unsub;
  }, []);

  const refreshCatalogList = useCallback(() => {
    const res = adminService.getProducts({
      q: catalogQuery.trim(),
      division: catalogDivision,
      photoFilter: catalogPhotoFilter,
      limit: CATALOG_PAGE_SIZE,
      offset: catalogPage * CATALOG_PAGE_SIZE,
    });
    setCatalogRows(res.products);
    setCatalogTotal(res.total);
    const nextPrices: Record<string, string> = {};
    const nextStatuses: Record<string, ProductStatus> = {};
    for (const p of res.products) {
      nextPrices[p.sku] = String(p.priceINR);
      nextStatuses[p.sku] = p.status;
    }
    setPriceDrafts(nextPrices);
    setStatusDrafts(nextStatuses);
  }, [catalogQuery, catalogDivision, catalogPhotoFilter, catalogPage]);

  const autoSyncingRef = useRef(false);

  const loadDashboardData = useCallback(async () => {
    setDataLoading(true);
    setDataError(null);
    try {
      const [ord, inst, msg, sub, wait, integ, outbox, logs, loadedReels] = await Promise.all([
        adminService.getOrders(100),
        adminService.getInstitutionalEnquiries(),
        adminService.getContactEnquiries(),
        adminService.getSubscribers(),
        adminService.getWaitlistRequests(),
        adminService.getIntegrationSettings(),
        adminService.getSheetsOutbox(50),
        adminService.getActivityLogs(20),
        reelService.getReels(),
      ]);
      setOrders(ord);
      setInstEnquiries(inst);
      setContactEnquiries(msg);
      setSubscribers(sub);
      setWaitlistRequests(wait);
      setSettings(integ);
      setOutboxEvents(outbox);
      setActivityLogs(logs);
      setReels(loadedReels);
      setReelDrafts(
        Object.fromEntries(
          loadedReels.map((r) => [
            r.id,
            {
              badge: r.badge,
              tagline: r.tagline,
              title: r.title,
              description: r.description,
              videoUrl: r.videoUrl,
            },
          ]),
        ),
      );

      // Automatically sync any pending records to Google Sheets when opening Admin
      const pendingOnly = outbox.filter((e) => e.status === "pending");
      if (
        !autoSyncingRef.current &&
        pendingOnly.length > 0 &&
        isValidAppsScriptUrl(integ.appsScriptWebhookUrl)
      ) {
        autoSyncingRef.current = true;
        setSyncingSheets(true);
        try {
          const syncRes = await adminService.syncPendingOutbox(integ.appsScriptWebhookUrl, pendingOnly, {
            includeFailed: false,
          });
          if (syncRes.synced > 0) {
            showToast(`Auto-synced ${syncRes.synced} record${syncRes.synced === 1 ? "" : "s"} to Google Sheets.`);
          }
          const refreshedOutbox = await adminService.getSheetsOutbox(50);
          setOutboxEvents(refreshedOutbox);
        } catch {
          // Leave in queue so manual Sync Pending can retry safely
        } finally {
          setSyncingSheets(false);
          autoSyncingRef.current = false;
        }
      }
    } catch (err) {
      setDataError(getFriendlyFirestoreMessage(err, "Unable to load admin records from Firebase."));
    } finally {
      setDataLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (session.authenticated) {
      void loadDashboardData();
    }
  }, [session.authenticated, loadDashboardData]);

  useEffect(() => {
    if (session.authenticated) {
      refreshCatalogList();
    }
  }, [session.authenticated, refreshCatalogList]);

  useEffect(() => {
    if (!invoiceOrder && !trackingOrder && !photoModalRow) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (trackingOrder && !savingTracking) {
        setTrackingOrder(null);
      } else if (invoiceOrder) {
        setInvoiceOrder(null);
      } else if (photoModalRow && !savingPhotos && !uploadingPhotos) {
        setPhotoModalRow(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [invoiceOrder, trackingOrder, savingTracking, photoModalRow, savingPhotos, uploadingPhotos]);

  const metrics = useMemo(
    () => adminService.computeOverview(orders, instEnquiries, contactEnquiries, subscribers),
    [orders, instEnquiries, contactEnquiries, subscribers],
  );

  const salesAnalytics = useMemo(
    () =>
      computeSalesAnalytics(
        orders,
        (sku) => catalogService.getProductBySku(sku)?.divisionName ?? "Other",
      ),
    [orders],
  );

  const topWaitlistSkus = useMemo(() => {
    const counts = new Map<string, { sku: string; productName: string; count: number }>();
    for (const w of waitlistRequests) {
      const existing = counts.get(w.sku);
      if (existing) existing.count += 1;
      else counts.set(w.sku, { sku: w.sku, productName: w.productName, count: 1 });
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [waitlistRequests]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.referenceId.toLowerCase().includes(q) ||
        o.customer.name.toLowerCase().includes(q) ||
        o.customer.email.toLowerCase().includes(q) ||
        o.items.some((i) => i.sku.includes(q)),
    );
  }, [orders, orderSearch]);

  const outboxCounts = useMemo(() => {
    let pending = 0;
    let synced = 0;
    let failed = 0;
    for (const evt of outboxEvents) {
      if (evt.status === "synced") synced += 1;
      else if (evt.status === "failed") failed += 1;
      else pending += 1;
    }
    return { pending, synced, failed };
  }, [outboxEvents]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      await authService.signInWithGoogle();
      showToast("Signed in to KYORP Operations.");
    } catch (err) {
      setAuthError(getFriendlyFirestoreMessage(err, "Google sign-in was cancelled or failed."));
    } finally {
      setAuthBusy(false);
    }
  };

  const updateReelDraft = (
    id: number,
    patch: Partial<{ badge: string; tagline: string; title: string; description: string; videoUrl: string }>,
  ) => {
    setReelDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? { badge: "", tagline: "", title: "", description: "", videoUrl: "" }), ...patch },
    }));
    setReelErrors((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleSaveReel = async (id: number) => {
    const draft = reelDrafts[id];
    if (!draft) return;
    setSavingReelId(id);
    setReelErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const saved = await adminService.saveReelConfig({ id, ...draft });
      setReels((prev) =>
        prev.map((r) =>
          r.id === id
            ? {
                ...r,
                badge: saved.badge,
                tagline: saved.tagline,
                title: saved.title,
                description: saved.description,
                videoUrl: saved.videoUrl,
                isCustom: true,
              }
            : r,
        ),
      );
      setReelDrafts((prev) => ({
        ...prev,
        [id]: {
          badge: saved.badge,
          tagline: saved.tagline,
          title: saved.title,
          description: saved.description,
          videoUrl: saved.videoUrl,
        },
      }));
      showToast(`Saved Reel 0${id + 1}. Changes are now live on the storefront.`);
    } catch (err) {
      setReelErrors((prev) => ({
        ...prev,
        [id]: getFriendlyFirestoreMessage(err, "Unable to save reel configuration."),
      }));
    } finally {
      setSavingReelId(null);
    }
  };

  const handleResetReel = async (id: number) => {
    setSavingReelId(id);
    setReelErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      await adminService.resetReelConfig(id);
      const defaults = buildDefaultResolvedReels();
      const def = defaults.find((r) => r.id === id);
      if (def) {
        setReels((prev) => prev.map((r) => (r.id === id ? def : r)));
        setReelDrafts((prev) => ({
          ...prev,
          [id]: {
            badge: def.badge,
            tagline: def.tagline,
            title: def.title,
            description: def.description,
            videoUrl: def.videoUrl,
          },
        }));
      }
      showToast(`Restored Reel 0${id + 1} to defaults.`);
    } catch (err) {
      setReelErrors((prev) => ({
        ...prev,
        [id]: getFriendlyFirestoreMessage(err, "Unable to reset reel configuration."),
      }));
    } finally {
      setSavingReelId(null);
    }
  };

  const handleLogout = async () => {
    await authService.logout();
    setOrders([]);
    setInstEnquiries([]);
    setContactEnquiries([]);
    setSubscribers([]);
    setWaitlistRequests([]);
    setOutboxEvents([]);
    setActivityLogs([]);
    setSheetsReport(null);
    showToast("Signed out safely.");
  };

  const handleOrderStatus = async (
    order: OrderRequestPayload,
    status: NonNullable<OrderRequestPayload["status"]>,
  ) => {
    try {
      await adminService.updateOrderStatus(order, status);
      setOrders((prev) => prev.map((o) => (o.referenceId === order.referenceId ? { ...o, status } : o)));
      let nextOutbox = await adminService.getSheetsOutbox(50);
      let syncedNote = "";
      if (isValidAppsScriptUrl(settings.appsScriptWebhookUrl)) {
        const pendingOnly = nextOutbox.filter((e) => e.status === "pending");
        if (pendingOnly.length > 0) {
          const syncRes = await adminService.syncPendingOutbox(
            settings.appsScriptWebhookUrl,
            pendingOnly,
            { includeFailed: false },
          );
          if (syncRes.synced > 0 && syncRes.failed === 0) {
            syncedNote = " & synced to Sheets";
          } else if (syncRes.failed > 0) {
            syncedNote = " (Sheets sync queued)";
          }
          nextOutbox = await adminService.getSheetsOutbox(50);
        }
      }
      setOutboxEvents(nextOutbox);
      showToast(`${order.referenceId} updated to ${status}${syncedNote}.`);
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, "Unable to update order status."));
    }
  };

  const handleInstStatus = async (
    referenceId: string,
    status: NonNullable<InstitutionalEnquiryPayload["status"]>,
  ) => {
    try {
      await adminService.updateInstitutionalStatus(referenceId, status);
      setInstEnquiries((prev) => prev.map((e) => (e.referenceId === referenceId ? { ...e, status } : e)));
      showToast(`${referenceId} marked ${status}.`);
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, "Unable to update enquiry status."));
    }
  };

  const handleContactStatus = async (
    referenceId: string,
    status: NonNullable<ContactEnquiryPayload["status"]>,
  ) => {
    try {
      await adminService.updateContactStatus(referenceId, status);
      setContactEnquiries((prev) => prev.map((e) => (e.referenceId === referenceId ? { ...e, status } : e)));
      showToast(`${referenceId} marked ${status}.`);
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, "Unable to update message status."));
    }
  };

  const openTrackingModal = (order: OrderRequestPayload) => {
    setTrackingOrder(order);
    setTrackingCourier(order.courierName ?? "");
    setTrackingNumber(order.trackingNumber ?? "");
    setTrackingUrl(order.trackingUrl ?? "");
    setTrackingError(null);
  };

  const handleSaveTracking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackingOrder || savingTracking) return;
    setTrackingError(null);
    setSavingTracking(true);
    try {
      const saved = await adminService.updateOrderTracking(trackingOrder, {
        courierName: trackingCourier,
        trackingNumber,
        trackingUrl,
      });
      setOrders((prev) =>
        prev.map((o) =>
          o.referenceId === trackingOrder.referenceId
            ? {
                ...o,
                courierName: saved.courierName || undefined,
                trackingNumber: saved.trackingNumber || undefined,
                trackingUrl: saved.trackingUrl || undefined,
              }
            : o,
        ),
      );
      setTrackingOrder(null);
      showToast(`Tracking saved for ${trackingOrder.referenceId}.`);
    } catch (err) {
      setTrackingError(getFriendlyFirestoreMessage(err, "Unable to save courier tracking details."));
    } finally {
      setSavingTracking(false);
    }
  };

  const handleWaitlistStatus = async (referenceId: string, status: "new" | "notified") => {
    try {
      await adminService.updateWaitlistStatus(referenceId, status);
      setWaitlistRequests((prev) =>
        prev.map((w) => (w.referenceId === referenceId ? { ...w, status } : w)),
      );
      showToast(`${referenceId} marked ${status}.`);
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, "Unable to update waitlist status."));
    }
  };

  const handleSaveProduct = async (sku: string) => {
    const rawPrice = Number(priceDrafts[sku] ?? 0);
    const nextStatus = statusDrafts[sku] ?? "development";
    setSavingSku(sku);
    try {
      await adminService.updateProduct(sku, {
        priceINR: Math.round(rawPrice),
        status: nextStatus,
      });
      notifyCatalogUpdated();
      refreshCatalogList();
      showToast(`SKU ${sku} saved to Firebase and live on storefront.`);
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, `Unable to update SKU ${sku}.`));
    } finally {
      setSavingSku(null);
    }
  };

  const openPhotoManager = (row: AdminProductRow) => {
    setPhotoModalRow(row);
    setPhotoDraft([...row.images]);
    setNewPhotoUrl("");
    setPhotoError(null);
  };

  const handleAddPhotoUrl = () => {
    setPhotoError(null);
    if (photoDraft.length >= MAX_PRODUCT_IMAGES) {
      setPhotoError(`Maximum ${MAX_PRODUCT_IMAGES} photos per product.`);
      return;
    }
    try {
      const normalized = normalizeProductImageUrl(newPhotoUrl);
      if (photoDraft.includes(normalized)) {
        setPhotoError("That photo is already added.");
        return;
      }
      setPhotoDraft((prev) => [...prev, normalized]);
      setNewPhotoUrl("");
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Invalid image URL.");
    }
  };

  const handleRemovePhoto = (index: number) => {
    setPhotoDraft((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleMakeCoverPhoto = (index: number) => {
    if (index <= 0) return;
    setPhotoDraft((prev) => {
      const copy = [...prev];
      const [picked] = copy.splice(index, 1);
      if (picked !== undefined) copy.unshift(picked);
      return copy;
    });
  };

  const handleSavePhotos = async () => {
    if (!photoModalRow) return;
    setSavingPhotos(true);
    setPhotoError(null);
    try {
      const currentPrice = Number(priceDrafts[photoModalRow.sku] ?? photoModalRow.priceINR);
      const currentStatus = statusDrafts[photoModalRow.sku] ?? photoModalRow.status;
      await adminService.updateProductImages(photoModalRow.sku, photoDraft, {
        priceINR: Math.round(currentPrice),
        status: currentStatus,
      });
      notifyCatalogUpdated();
      refreshCatalogList();
      setPhotoModalRow(null);
      showToast(`Saved ${photoDraft.length} photo${photoDraft.length === 1 ? "" : "s"} for SKU ${photoModalRow.sku}.`);
    } catch (err) {
      setPhotoError(getFriendlyFirestoreMessage(err, "Unable to save photos."));
    } finally {
      setSavingPhotos(false);
    }
  };

  const handleResetPhotos = async () => {
    if (!photoModalRow) return;
    setSavingPhotos(true);
    setPhotoError(null);
    try {
      const currentPrice = Number(priceDrafts[photoModalRow.sku] ?? photoModalRow.priceINR);
      const currentStatus = statusDrafts[photoModalRow.sku] ?? photoModalRow.status;
      await adminService.updateProductImages(photoModalRow.sku, null, {
        priceINR: Math.round(currentPrice),
        status: currentStatus,
      });
      notifyCatalogUpdated();
      refreshCatalogList();
      setPhotoModalRow(null);
      showToast(`Restored default photos for SKU ${photoModalRow.sku}.`);
    } catch (err) {
      setPhotoError(getFriendlyFirestoreMessage(err, "Unable to restore default photos."));
    } finally {
      setSavingPhotos(false);
    }
  };

  const handleDirectPhotoUpload = async (files: FileList | null) => {
    if (!photoModalRow || !files || files.length === 0) return;
    if (!isValidAppsScriptUrl(settings.appsScriptWebhookUrl)) {
      setPhotoError("Please configure your Google Apps Script Web App URL under Integrations first.");
      return;
    }

    const picked = Array.from(files);
    const remainingSlots = MAX_PRODUCT_IMAGES - photoDraft.length;
    if (remainingSlots <= 0) {
      setPhotoError(`Maximum ${MAX_PRODUCT_IMAGES} photos per product.`);
      return;
    }
    const toUpload = picked.slice(0, remainingSlots);
    const folderId = extractDriveFolderId(settings.driveFolderUrl);

    setPhotoError(null);
    const uploadedUrls: string[] = [];

    try {
      for (let i = 0; i < toUpload.length; i += 1) {
        const file = toUpload[i];
        setUploadingPhotos(`Uploading ${i + 1} of ${toUpload.length} to Google Drive...`);
        const prepared = await prepareImageForDriveUpload(photoModalRow.sku, file);
        const res = await appsScriptClient.uploadProductPhotoToDrive(settings.appsScriptWebhookUrl, {
          folderId,
          fileName: prepared.fileName,
          mimeType: prepared.mimeType,
          base64Data: prepared.base64Data,
        });
        uploadedUrls.push(res.imageUrl);
      }

      const nextDraft = [...photoDraft, ...uploadedUrls].slice(0, MAX_PRODUCT_IMAGES);
      setPhotoDraft(nextDraft);

      // Immediately save to Firebase so mobile uploads are live in one step
      setUploadingPhotos("Saving to Firebase...");
      const currentPrice = Number(priceDrafts[photoModalRow.sku] ?? photoModalRow.priceINR);
      const currentStatus = statusDrafts[photoModalRow.sku] ?? photoModalRow.status;
      await adminService.updateProductImages(photoModalRow.sku, nextDraft, {
        priceINR: Math.round(currentPrice),
        status: currentStatus,
      });
      notifyCatalogUpdated();
      refreshCatalogList();
      setPhotoModalRow((prev) => (prev ? { ...prev, images: nextDraft, hasCustomImages: true } : prev));
      showToast(
        `Uploaded ${uploadedUrls.length} photo${uploadedUrls.length === 1 ? "" : "s"} to Drive & saved live for SKU ${photoModalRow.sku}.`,
      );
    } catch (err) {
      if (uploadedUrls.length > 0) {
        setPhotoDraft((prev) => [...prev, ...uploadedUrls].slice(0, MAX_PRODUCT_IMAGES));
      }
      setPhotoError(getFriendlyFirestoreMessage(err, "Photo upload failed. Please try again."));
    } finally {
      setUploadingPhotos(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await adminService.saveIntegrationSettings(settings);
      showToast("Integration settings saved to Firebase.");
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, "Could not save integration settings."));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleVerifySheets = async () => {
    setVerifyingSheets(true);
    try {
      const report = await adminService.verifySheetsWebhook(settings);
      setSheetsReport(report);
      setSettings((prev) => ({ ...prev, lastVerifiedAt: report.checkedAt }));
      showToast(
        report.allTabsPresent
          ? "Google Sheet verified: all 6 tabs are ready."
          : "Apps Script reached, but run initializeKyorpWorkbook once to create missing tabs.",
      );
    } catch (err) {
      setSheetsReport(null);
      showToast(getFriendlyFirestoreMessage(err, "Could not verify Google Apps Script Web App."));
    } finally {
      setVerifyingSheets(false);
    }
  };

  const handleSyncSheets = async () => {
    setSyncingSheets(true);
    try {
      const res = await adminService.syncPendingOutbox(settings.appsScriptWebhookUrl, outboxEvents);
      showToast(`Sheets sync complete: ${res.synced} synced, ${res.failed} failed.`);
      const nextOutbox = await adminService.getSheetsOutbox(50);
      setOutboxEvents(nextOutbox);
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, "Sheets sync could not run."));
    } finally {
      setSyncingSheets(false);
    }
  };

  const handleReplayEvent = async (evt: SheetsOutboxEvent) => {
    setReplayingEventId(evt.eventId);
    try {
      const res = await adminService.replaySheetsEvent(settings.appsScriptWebhookUrl, evt);
      showToast(res.message);
      const nextOutbox = await adminService.getSheetsOutbox(50);
      setOutboxEvents(nextOutbox);
    } finally {
      setReplayingEventId(null);
    }
  };

  const handleWhatsAppTest = async () => {
    setTestingWhatsApp(true);
    try {
      const outcome = await adminService.sendWhatsAppTest(settings.appsScriptWebhookUrl);
      showToast(`WhatsApp test alert: ${outcome}.`);
    } catch (err) {
      showToast(getFriendlyFirestoreMessage(err, "WhatsApp relay test failed."));
    } finally {
      setTestingWhatsApp(false);
    }
  };

  if (!authReady) {
    return (
      <section className="py-20">
        <div className="mx-auto max-w-md px-4 text-center text-[15px] text-[#575046]">
          Connecting to KYORP Firebase Auth...
        </div>
      </section>
    );
  }

  if (!session.authenticated) {
    return (
      <section className="py-16 lg:py-24">
        <div className="mx-auto max-w-md px-4 sm:px-6">
          <div className="border border-[#12100E]/15 bg-[#FBF8F2] p-8">
            <div className="flex items-center gap-2 text-[#8A6220]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              <span className="text-[12px] font-medium uppercase tracking-[0.12em]">
                KYORP Operations · Firebase Auth
              </span>
            </div>
            <h1 className="mt-3 font-serif-display text-[32px] font-normal text-[#12100E]">
              Admin Portal
            </h1>
            <p className="mt-2 text-[14px] leading-[1.6] text-[#575046]">
              Sign in with your authorized Google account to manage orders, enquiries, catalog
              pricing, and Google Sheets sync.
            </p>

            {authError && (
              <p
                role="alert"
                className="mt-4 border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 p-3 text-[13px] text-[#9A3A2E]"
              >
                {authError}
              </p>
            )}

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={authBusy}
              className="mt-6 flex h-12 w-full items-center justify-center gap-2.5 bg-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#F6F1E7] transition-colors hover:bg-[#1B2A22] disabled:opacity-60"
            >
              <span>{authBusy ? "Signing in..." : "Sign in with Google"}</span>
            </button>

            <button
              type="button"
              onClick={() => navigate("#home")}
              className="mt-4 w-full text-center text-[13px] text-[#575046] underline underline-offset-4 hover:text-[#12100E]"
            >
              Return to Storefront
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div>
      {/* Header */}
      <section className="border-b border-[#12100E]/12 bg-[#121D17] py-10 text-[#F6F1E7] print:hidden">
        <div className="mx-auto flex max-w-[1320px] flex-wrap items-end justify-between gap-4 px-4 sm:px-6 lg:px-10">
          <div>
            <p className="text-[12px] font-medium uppercase tracking-[0.12em] text-[#DFC38D]">
              Firebase Firestore · Google Apps Script
            </p>
            <h1 className="mt-1 font-serif-display text-[clamp(2rem,3.6vw,3rem)] font-normal text-[#F6F1E7]">
              KYORP Operations Console
            </h1>
            <p className="mt-1 text-[13px] text-[#F6F1E7]/76">
              Signed in as {session.user?.email}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadDashboardData()}
              disabled={dataLoading}
              className="inline-flex h-10 items-center gap-2 border border-[#F6F1E7]/25 px-4 text-[13px] font-medium text-[#F6F1E7] hover:border-[#DFC38D] hover:text-[#DFC38D] disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${dataLoading ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex h-10 items-center gap-2 bg-[#B98A3E] px-4 text-[13px] font-medium text-[#12100E] hover:bg-[#DFC38D]"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </section>

      {/* Tabs */}
      <div className="border-b border-[#12100E]/12 bg-[#EDE5D4] print:hidden">
        <nav
          aria-label="Admin sections"
          className="mx-auto flex max-w-[1320px] gap-1 overflow-x-auto px-4 sm:px-6 lg:px-10"
        >
          {(
            [
              { id: "overview", label: "Overview" },
              { id: "orders", label: `Orders (${orders.length})` },
              { id: "institutional", label: `Institutional (${instEnquiries.length})` },
              { id: "messages", label: `Messages & List (${contactEnquiries.length + subscribers.length + waitlistRequests.length})` },
              { id: "catalog", label: `Catalog (${metrics.catalogTotal})` },
              { id: "reels", label: "Reels (3)" },
              { id: "integrations", label: "Integrations" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`whitespace-nowrap border-b-2 px-4 py-3.5 text-[13px] font-medium transition-colors ${
                tab === item.id
                  ? "border-[#12100E] text-[#12100E]"
                  : "border-transparent text-[#575046] hover:text-[#12100E]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Main Content */}
      <section className="py-10 lg:py-14 print:hidden">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          {dataError && (
            <div
              role="alert"
              className="mb-6 border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 p-4 text-[14px] text-[#9A3A2E]"
            >
              {dataError}
            </div>
          )}

          {/* OVERVIEW */}
          {tab === "overview" && (
            <div className="space-y-8">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {[
                  { label: "Total Orders", value: String(metrics.orders), sub: `${metrics.pendingOrders} pending` },
                  { label: "Order Volume", value: formatPriceINR(metrics.orderVolumeINR), sub: "Excl. cancelled" },
                  { label: "Enquiries", value: String(metrics.institutionalEnquiries + metrics.contactEnquiries), sub: `${metrics.institutionalEnquiries} B2B · ${metrics.contactEnquiries} msg` },
                  { label: "Live SKUs", value: `${metrics.liveSkus} / ${metrics.catalogTotal}`, sub: `${metrics.newsletterSubscribers} subscribers` },
                ].map((card) => (
                  <div key={card.label} className="border border-[#12100E]/12 bg-[#FBF8F2] p-5">
                    <p className="text-[12px] font-medium uppercase tracking-[0.06em] text-[#8A6220]">
                      {card.label}
                    </p>
                    <p className="mt-2 font-serif-display text-[30px] font-medium text-[#12100E] tabular-nums">
                      {card.value}
                    </p>
                    <p className="mt-1 text-[12px] text-[#575046]">{card.sub}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-serif-display text-[22px] font-medium text-[#12100E]">
                      Sheets Sync Queue
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab("integrations")}
                      className="text-[12px] font-medium text-[#8A6220] underline underline-offset-4"
                    >
                      Configure Apps Script
                    </button>
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                    <div className="bg-[#EDE5D4] p-3">
                      <div className="font-serif-display text-[24px] tabular-nums text-[#12100E]">
                        {outboxCounts.pending}
                      </div>
                      <div className="text-[12px] text-[#575046]">Pending</div>
                    </div>
                    <div className="bg-[#EDE5D4] p-3">
                      <div className="font-serif-display text-[24px] tabular-nums text-[#1B2A22]">
                        {outboxCounts.synced}
                      </div>
                      <div className="text-[12px] text-[#575046]">Synced</div>
                    </div>
                    <div className="bg-[#EDE5D4] p-3">
                      <div className="font-serif-display text-[24px] tabular-nums text-[#9A3A2E]">
                        {outboxCounts.failed}
                      </div>
                      <div className="text-[12px] text-[#575046]">Failed</div>
                    </div>
                  </div>
                </div>

                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                  <h2 className="font-serif-display text-[22px] font-medium text-[#12100E]">
                    Recent Activity
                  </h2>
                  {activityLogs.length === 0 ? (
                    <p className="mt-3 text-[13px] text-[#575046]">No admin actions recorded yet.</p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[#12100E]/10 text-[13px]">
                      {activityLogs.slice(0, 5).map((log) => (
                        <li key={log.id} className="flex items-start justify-between gap-3 py-2">
                          <span className="text-[#12100E]">{log.summary || log.action}</span>
                          <span className="shrink-0 text-[11px] text-[#575046] tabular-nums">
                            {new Date(log.createdAt).toLocaleDateString("en-IN")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Sales Analytics (Pure Client-Side, Zero Extra Firestore Reads) */}
              <div className="space-y-6 border-t border-[#12100E]/12 pt-8">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#8A6220]">
                      Client-Side Insights
                    </p>
                    <h2 className="mt-0.5 font-serif-display text-[26px] font-normal text-[#12100E]">
                      Sales Analytics
                    </h2>
                  </div>
                  <div className="flex flex-wrap gap-6 text-[13px]">
                    <div>
                      <span className="text-[#575046]">Revenue (excl. cancelled): </span>
                      <strong className="font-semibold tabular-nums text-[#12100E]">
                        {formatPriceINR(salesAnalytics.totalRevenueINR)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[#575046]">Avg. Order Value: </span>
                      <strong className="font-semibold tabular-nums text-[#12100E]">
                        {formatPriceINR(salesAnalytics.averageOrderValueINR)}
                      </strong>
                    </div>
                  </div>
                </div>

                {orders.length === 0 ? (
                  <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-8 text-center text-[14px] text-[#575046]">
                    Analytics will appear automatically as soon as order requests arrive.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    {/* Orders by Status */}
                    <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                      <h3 className="font-serif-display text-[20px] font-medium text-[#12100E]">
                        Orders by Status
                      </h3>
                      <div className="mt-4 space-y-3">
                        {salesAnalytics.statusBreakdown.map((row) => (
                          <div key={row.label} className="space-y-1">
                            <div className="flex items-center justify-between text-[13px]">
                              <span className="capitalize text-[#12100E]">{row.label}</span>
                              <span className="tabular-nums text-[#575046]">
                                {row.count} · {formatPriceINR(row.value)}
                              </span>
                            </div>
                            <div className="h-2.5 w-full bg-[#EDE5D4]">
                              <div
                                className={`h-full transition-all ${
                                  row.label === "cancelled" ? "bg-[#9A3A2E]" : "bg-[#1B2A22]"
                                }`}
                                style={{ width: `${row.pct}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Revenue by Division */}
                    <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                      <h3 className="font-serif-display text-[20px] font-medium text-[#12100E]">
                        Revenue by Division
                      </h3>
                      {salesAnalytics.divisionBreakdown.length === 0 ? (
                        <p className="mt-3 text-[13px] text-[#575046]">No active order items yet.</p>
                      ) : (
                        <div className="mt-4 space-y-3">
                          {salesAnalytics.divisionBreakdown.map((row) => (
                            <div key={row.label} className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[13px]">
                                <span className="truncate text-[#12100E]">{row.label}</span>
                                <span className="shrink-0 tabular-nums text-[#575046]">
                                  {formatPriceINR(row.value)} ({row.count} units)
                                </span>
                              </div>
                              <div className="h-2.5 w-full bg-[#EDE5D4]">
                                <div
                                  className="h-full bg-[#B98A3E] transition-all"
                                  style={{ width: `${row.pct}%` }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Top 5 Requested Products */}
                    <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6 lg:col-span-2">
                      <h3 className="font-serif-display text-[20px] font-medium text-[#12100E]">
                        Top 5 Requested Products
                      </h3>
                      {salesAnalytics.topProducts.length === 0 ? (
                        <p className="mt-3 text-[13px] text-[#575046]">No active order items yet.</p>
                      ) : (
                        <div className="mt-3 overflow-x-auto">
                          <table className="w-full min-w-[480px] text-left text-[13px]">
                            <thead className="border-b border-[#12100E]/12 text-[12px] uppercase tracking-[0.05em] text-[#575046]">
                              <tr>
                                <th className="py-2 pr-3 font-medium">SKU</th>
                                <th className="py-2 pr-3 font-medium">Product</th>
                                <th className="py-2 pr-3 text-right font-medium">Units</th>
                                <th className="py-2 text-right font-medium">Revenue (INR)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#12100E]/10">
                              {salesAnalytics.topProducts.map((item) => (
                                <tr key={item.sku}>
                                  <td className="py-2.5 pr-3 tabular-nums text-[#575046]">{item.sku}</td>
                                  <td className="py-2.5 pr-3 font-medium text-[#12100E]">{item.name}</td>
                                  <td className="py-2.5 pr-3 text-right tabular-nums text-[#12100E]">
                                    {item.units}
                                  </td>
                                  <td className="py-2.5 text-right font-medium tabular-nums text-[#12100E]">
                                    {formatPriceINR(item.revenueINR)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ORDERS */}
          {tab === "orders" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="search"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Search reference, customer, email, or SKU..."
                  className="h-10 w-full max-w-sm border border-[#12100E]/20 bg-[#FBF8F2] px-3.5 text-[14px] focus:border-[#B98A3E] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      "kyorp-orders.csv",
                      ["Reference", "Date", "Status", "Customer", "Email", "Phone", "Address", "Subtotal INR", "Shipping INR", "Total INR", "Courier", "Tracking No.", "Tracking URL"],
                      orders.map((o) => [
                        o.referenceId,
                        o.createdAt,
                        o.status ?? "pending",
                        o.customer.name,
                        o.customer.email,
                        o.customer.phone,
                        o.customer.address,
                        o.subtotalINR,
                        o.shippingINR,
                        o.totalINR,
                        o.courierName ?? "",
                        o.trackingNumber ?? "",
                        o.trackingUrl ?? "",
                      ]),
                    )
                  }
                  className="inline-flex h-10 items-center gap-2 border border-[#12100E]/20 bg-[#FBF8F2] px-4 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Export CSV</span>
                </button>
              </div>

              {filteredOrders.length === 0 ? (
                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-10 text-center text-[14px] text-[#575046]">
                  No orders found yet.
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#12100E]/12 bg-[#FBF8F2]">
                  <table className="w-full min-w-[780px] text-left text-[13px]">
                    <thead className="border-b border-[#12100E]/12 bg-[#EDE5D4] text-[12px] uppercase tracking-[0.05em] text-[#575046]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Reference</th>
                        <th className="px-4 py-3 font-medium">Customer</th>
                        <th className="px-4 py-3 font-medium">Items</th>
                        <th className="px-4 py-3 font-medium">Total (INR)</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#12100E]/10">
                      {filteredOrders.map((order) => (
                        <tr key={order.referenceId} className="align-top">
                          <td className="px-4 py-3 tabular-nums">
                            <div className="font-medium text-[#12100E]">{order.referenceId}</div>
                            <div className="text-[11px] text-[#575046]">
                              {new Date(order.createdAt).toLocaleString("en-IN")}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#12100E]">{order.customer.name}</div>
                            <div className="text-[12px] text-[#575046]">
                              {order.customer.email} · {order.customer.phone}
                            </div>
                            <div className="mt-1 max-w-xs text-[12px] text-[#575046]">
                              {order.customer.address}
                            </div>
                            {(order.courierName || order.trackingNumber) && (
                              <div className="mt-1 text-[11px] font-medium text-[#1B2A22]">
                                {[order.courierName, order.trackingNumber].filter(Boolean).join(" · ")}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-[12px] text-[#12100E]">
                            {order.items.map((item) => (
                              <div key={item.sku}>
                                {item.quantity}× {item.name} ({item.sku})
                              </div>
                            ))}
                          </td>
                          <td className="px-4 py-3 font-medium tabular-nums text-[#12100E]">
                            {formatPriceINR(order.totalINR)}
                            <div className="text-[11px] font-normal text-[#575046]">
                              Ship: {order.shippingINR === 0 ? "Free" : formatPriceINR(order.shippingINR)}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <select
                              aria-label={`Status for ${order.referenceId}`}
                              value={order.status ?? "pending"}
                              onChange={(e) =>
                                void handleOrderStatus(
                                  order,
                                  e.target.value as NonNullable<OrderRequestPayload["status"]>,
                                )
                              }
                              className="h-9 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[13px] capitalize focus:border-[#B98A3E] focus:outline-none"
                            >
                              {ORDER_STATUS_OPTIONS.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => openTrackingModal(order)}
                                aria-label={`Edit tracking for ${order.referenceId}`}
                                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[12px] font-medium text-[#12100E] hover:border-[#B98A3E]"
                              >
                                <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Tracking</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setInvoiceOrder(order)}
                                aria-label={`Print invoice for ${order.referenceId}`}
                                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[12px] font-medium text-[#12100E] hover:border-[#B98A3E]"
                              >
                                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Print</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* INSTITUTIONAL */}
          {tab === "institutional" && (
            <div className="space-y-4">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      "kyorp-institutional-enquiries.csv",
                      ["Reference", "Date", "Status", "Organisation", "Type", "Contact", "Email", "Phone", "Volume", "Requirements"],
                      instEnquiries.map((e) => [
                        e.referenceId,
                        e.createdAt,
                        e.status ?? "new",
                        e.organisationName,
                        e.organisationType,
                        e.contactPerson,
                        e.email,
                        e.phone,
                        e.monthlyVolume,
                        e.requirements,
                      ]),
                    )
                  }
                  className="inline-flex h-10 items-center gap-2 border border-[#12100E]/20 bg-[#FBF8F2] px-4 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  <span>Export CSV</span>
                </button>
              </div>
              {instEnquiries.length === 0 ? (
                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-10 text-center text-[14px] text-[#575046]">
                  No institutional enquiries submitted yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {instEnquiries.map((enq) => (
                    <div key={enq.referenceId} className="border border-[#12100E]/12 bg-[#FBF8F2] p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-[12px] font-medium text-[#8A6220] tabular-nums">
                            {enq.referenceId} · {enq.organisationType}
                          </p>
                          <h3 className="mt-1 font-serif-display text-[22px] font-medium text-[#12100E]">
                            {enq.organisationName}
                          </h3>
                          <p className="text-[13px] text-[#575046]">
                            {enq.contactPerson} · {enq.email}
                            {enq.phone ? ` · ${enq.phone}` : ""}
                            {enq.monthlyVolume ? ` · Volume: ${enq.monthlyVolume}` : ""}
                          </p>
                        </div>
                        <select
                          aria-label={`Status for ${enq.referenceId}`}
                          value={enq.status ?? "new"}
                          onChange={(e) =>
                            void handleInstStatus(
                              enq.referenceId,
                              e.target.value as NonNullable<InstitutionalEnquiryPayload["status"]>,
                            )
                          }
                          className="h-9 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[13px] capitalize focus:border-[#B98A3E] focus:outline-none"
                        >
                          {INST_STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                      <p className="mt-3 text-[14px] leading-[1.6] text-[#12100E]">{enq.requirements}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* MESSAGES & NEWSLETTER */}
          {tab === "messages" && (
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <h2 className="font-serif-display text-[24px] font-medium text-[#12100E]">
                  Contact Messages ({contactEnquiries.length})
                </h2>
                {contactEnquiries.length === 0 ? (
                  <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-8 text-[14px] text-[#575046]">
                    No messages yet.
                  </div>
                ) : (
                  contactEnquiries.map((msg) => (
                    <div key={msg.referenceId} className="border border-[#12100E]/12 bg-[#FBF8F2] p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-[12px] text-[#8A6220] tabular-nums">
                            {msg.referenceId} · {msg.topic}
                          </p>
                          <p className="mt-0.5 font-medium text-[#12100E]">
                            {msg.name}{" "}
                            <span className="font-normal text-[#575046]">({msg.email})</span>
                          </p>
                        </div>
                        <select
                          aria-label={`Status for ${msg.referenceId}`}
                          value={msg.status ?? "new"}
                          onChange={(e) =>
                            void handleContactStatus(
                              msg.referenceId,
                              e.target.value as NonNullable<ContactEnquiryPayload["status"]>,
                            )
                          }
                          className="h-9 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[13px] capitalize focus:border-[#B98A3E] focus:outline-none"
                        >
                          {CONTACT_STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                      <p className="mt-3 text-[14px] leading-[1.6] text-[#12100E]">{msg.message}</p>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-4 lg:col-span-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-serif-display text-[24px] font-medium text-[#12100E]">
                    Subscribers ({subscribers.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        "kyorp-newsletter.csv",
                        ["Reference", "Email", "Status", "Subscribed At"],
                        subscribers.map((s) => [s.referenceId, s.email, s.status, s.createdAt]),
                      )
                    }
                    className="inline-flex h-9 items-center gap-1.5 border border-[#12100E]/20 bg-[#FBF8F2] px-3 text-[12px] font-medium text-[#12100E]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>CSV</span>
                  </button>
                </div>
                <div className="border border-[#12100E]/12 bg-[#FBF8F2]">
                  {subscribers.length === 0 ? (
                    <p className="p-6 text-[14px] text-[#575046]">No newsletter subscribers yet.</p>
                  ) : (
                    <ul className="divide-y divide-[#12100E]/10 text-[13px]">
                      {subscribers.map((s) => (
                        <li key={s.id} className="flex items-center justify-between gap-2 px-4 py-3">
                          <span className="truncate text-[#12100E]">{s.email}</span>
                          <span className="shrink-0 text-[11px] text-[#575046] tabular-nums">
                            {new Date(s.createdAt).toLocaleDateString("en-IN")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Launch Waitlist (In Development Products) */}
              <div className="space-y-4 border-t border-[#12100E]/12 pt-8 lg:col-span-12">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-serif-display text-[24px] font-medium text-[#12100E]">
                      Launch Waitlist ({waitlistRequests.length})
                    </h2>
                    <p className="text-[12px] text-[#575046]">
                      Priority notification requests submitted from In Development product pages.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        "kyorp-launch-waitlist.csv",
                        ["Reference", "SKU", "Product", "Email", "Phone", "Status", "Created At"],
                        waitlistRequests.map((w) => [
                          w.referenceId,
                          w.sku,
                          w.productName,
                          w.email,
                          w.phone ?? "",
                          w.status,
                          w.createdAt,
                        ]),
                      )
                    }
                    className="inline-flex h-9 items-center gap-1.5 border border-[#12100E]/20 bg-[#FBF8F2] px-3 text-[12px] font-medium text-[#12100E] hover:border-[#12100E]"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Export Waitlist CSV</span>
                  </button>
                </div>

                {topWaitlistSkus.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {topWaitlistSkus.map((item) => (
                      <div
                        key={item.sku}
                        className="border border-[#12100E]/12 bg-[#EDE5D4] px-3 py-1.5 text-[12px] text-[#12100E]"
                      >
                        <span className="font-medium tabular-nums">SKU {item.sku}</span> ·{" "}
                        {item.productName}{" "}
                        <span className="font-semibold text-[#8A6220] tabular-nums">
                          ({item.count})
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {waitlistRequests.length === 0 ? (
                  <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-8 text-[14px] text-[#575046]">
                    No launch waitlist signups yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-[#12100E]/12 bg-[#FBF8F2]">
                    <table className="w-full min-w-[680px] text-left text-[13px]">
                      <thead className="border-b border-[#12100E]/12 bg-[#EDE5D4] text-[12px] uppercase tracking-[0.05em] text-[#575046]">
                        <tr>
                          <th className="px-4 py-3 font-medium">Reference</th>
                          <th className="px-4 py-3 font-medium">Product</th>
                          <th className="px-4 py-3 font-medium">Contact</th>
                          <th className="px-4 py-3 font-medium">Date</th>
                          <th className="px-4 py-3 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#12100E]/10">
                        {waitlistRequests.map((w) => (
                          <tr key={w.referenceId}>
                            <td className="px-4 py-3 text-[12px] tabular-nums text-[#575046]">
                              {w.referenceId}
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-medium text-[#12100E]">{w.productName}</div>
                              <div className="text-[11px] tabular-nums text-[#8A6220]">SKU {w.sku}</div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="text-[#12100E]">{w.email}</div>
                              {w.phone && (
                                <div className="text-[12px] text-[#575046] tabular-nums">{w.phone}</div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-[12px] tabular-nums text-[#575046]">
                              {new Date(w.createdAt).toLocaleDateString("en-IN")}
                            </td>
                            <td className="px-4 py-3">
                              <select
                                aria-label={`Waitlist status for ${w.referenceId}`}
                                value={w.status}
                                onChange={(e) =>
                                  void handleWaitlistStatus(
                                    w.referenceId,
                                    e.target.value as "new" | "notified",
                                  )
                                }
                                className="h-9 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[13px] capitalize focus:border-[#B98A3E] focus:outline-none"
                              >
                                <option value="new">new</option>
                                <option value="notified">notified</option>
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* CATALOG */}
          {tab === "catalog" && (() => {
            const totalPages = Math.max(1, Math.ceil(catalogTotal / CATALOG_PAGE_SIZE));
            const rangeStart = catalogTotal === 0 ? 0 : catalogPage * CATALOG_PAGE_SIZE + 1;
            const rangeEnd = Math.min(catalogTotal, catalogPage * CATALOG_PAGE_SIZE + catalogRows.length);
            return (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="search"
                    value={catalogQuery}
                    onChange={(e) => {
                      setCatalogQuery(e.target.value);
                      setCatalogPage(0);
                    }}
                    placeholder="Search SKU or formulation..."
                    className="h-10 w-full max-w-xs border border-[#12100E]/20 bg-[#FBF8F2] px-3.5 text-[14px] focus:border-[#B98A3E] focus:outline-none"
                  />
                  <select
                    aria-label="Filter by division"
                    value={catalogDivision}
                    onChange={(e) => {
                      setCatalogDivision(e.target.value);
                      setCatalogPage(0);
                    }}
                    className="h-10 border border-[#12100E]/20 bg-[#FBF8F2] px-3 text-[14px] focus:border-[#B98A3E] focus:outline-none"
                  >
                    <option value="all">All 15 Divisions</option>
                    {divisions.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.num} · {d.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter by photo status"
                    value={catalogPhotoFilter}
                    onChange={(e) => {
                      setCatalogPhotoFilter(e.target.value as "all" | "missing" | "custom");
                      setCatalogPage(0);
                    }}
                    className="h-10 border border-[#12100E]/20 bg-[#FBF8F2] px-3 text-[14px] focus:border-[#B98A3E] focus:outline-none"
                  >
                    <option value="all">All Photos</option>
                    <option value="missing">Missing Photos</option>
                    <option value="custom">Custom Uploaded</option>
                  </select>
                  <span className="text-[13px] text-[#575046] tabular-nums">
                    Showing {rangeStart}–{rangeEnd} of {catalogTotal} · Stored in Firebase Firestore
                  </span>
                </div>

                <div className="overflow-x-auto border border-[#12100E]/12 bg-[#FBF8F2]">
                  <table className="w-full min-w-[820px] text-left text-[13px]">
                    <thead className="border-b border-[#12100E]/12 bg-[#EDE5D4] text-[12px] uppercase tracking-[0.05em] text-[#575046]">
                      <tr>
                        <th className="px-4 py-3 font-medium">SKU</th>
                        <th className="px-4 py-3 font-medium">Product</th>
                        <th className="px-4 py-3 font-medium">Photos</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 font-medium">Price (INR)</th>
                        <th className="px-4 py-3 font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#12100E]/10">
                      {catalogRows.map((p) => (
                        <tr key={p.sku}>
                          <td className="px-4 py-2.5 font-medium tabular-nums text-[#8A6220]">{p.sku}</td>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-[#12100E]">{p.name}</div>
                            <div className="text-[11px] text-[#575046]">{p.divisionName} · {p.type}</div>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2.5">
                              {p.images[0] ? (
                                <img
                                  src={p.images[0]}
                                  alt={p.name}
                                  referrerPolicy="no-referrer"
                                  className="h-9 w-9 border border-[#12100E]/15 bg-[#EDE5D4] object-cover"
                                />
                              ) : (
                                <div className="flex h-9 w-9 items-center justify-center border border-[#12100E]/15 bg-[#EDE5D4] text-[#8A6220]">
                                  <ImageIcon className="h-4 w-4" aria-hidden="true" />
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() => openPhotoManager(p)}
                                className="inline-flex h-8 items-center gap-1 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[12px] font-medium text-[#12100E] hover:border-[#B98A3E]"
                              >
                                <span>Photos ({p.images.length})</span>
                              </button>
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <select
                              aria-label={`Status for SKU ${p.sku}`}
                              value={statusDrafts[p.sku] ?? p.status}
                              onChange={(e) =>
                                setStatusDrafts((prev) => ({
                                  ...prev,
                                  [p.sku]: e.target.value as ProductStatus,
                                }))
                              }
                              className="h-9 border border-[#12100E]/20 bg-[#F6F1E7] px-2 text-[13px]"
                            >
                              <option value="live">live</option>
                              <option value="development">development</option>
                            </select>
                          </td>
                          <td className="px-4 py-2.5">
                            <input
                              aria-label={`Price INR for SKU ${p.sku}`}
                              type="number"
                              min={0}
                              max={1000000}
                              value={priceDrafts[p.sku] ?? String(p.priceINR)}
                              onChange={(e) =>
                                setPriceDrafts((prev) => ({ ...prev, [p.sku]: e.target.value }))
                              }
                              className="h-9 w-28 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[13px] tabular-nums"
                            />
                          </td>
                          <td className="px-4 py-2.5">
                            <button
                              type="button"
                              disabled={savingSku === p.sku}
                              onClick={() => void handleSaveProduct(p.sku)}
                              className="h-9 bg-[#12100E] px-3.5 text-[12px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22] disabled:opacity-60"
                            >
                              {savingSku === p.sku ? "Saving..." : "Save"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                {catalogTotal > CATALOG_PAGE_SIZE && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border border-[#12100E]/12 bg-[#FBF8F2] px-4 py-3 text-[13px]">
                    <span className="text-[#575046] tabular-nums">
                      Page <strong className="text-[#12100E]">{catalogPage + 1}</strong> of{" "}
                      <strong className="text-[#12100E]">{totalPages}</strong> ({catalogTotal} items)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={catalogPage === 0}
                        onClick={() => setCatalogPage((p) => Math.max(0, p - 1))}
                        className="inline-flex h-9 items-center gap-1 border border-[#12100E]/20 bg-[#F6F1E7] px-3 font-medium text-[#12100E] hover:border-[#12100E] disabled:opacity-40"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                        <span>Previous</span>
                      </button>
                      <button
                        type="button"
                        disabled={catalogPage + 1 >= totalPages}
                        onClick={() => setCatalogPage((p) => Math.min(totalPages - 1, p + 1))}
                        className="inline-flex h-9 items-center gap-1 border border-[#12100E]/20 bg-[#F6F1E7] px-3 font-medium text-[#12100E] hover:border-[#12100E] disabled:opacity-40"
                      >
                        <span>Next</span>
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}

                {/* Product Photo Manager Modal */}
                {photoModalRow && (
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="photo-modal-title"
                    className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0B0A]/60 p-4"
                  >
                    <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto border border-[#12100E]/20 bg-[#FBF8F2] p-6">
                      <div className="flex items-start justify-between gap-4 border-b border-[#12100E]/12 pb-4">
                        <div>
                          <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#8A6220] tabular-nums">
                            SKU {photoModalRow.sku} · {photoDraft.length} / {MAX_PRODUCT_IMAGES} photos
                          </p>
                          <h3
                            id="photo-modal-title"
                            className="mt-1 font-serif-display text-[24px] font-medium text-[#12100E]"
                          >
                            Manage Photos — {photoModalRow.name}
                          </h3>
                        </div>
                        <button
                          type="button"
                          aria-label="Close photo manager"
                          onClick={() => setPhotoModalRow(null)}
                          className="p-1.5 text-[#575046] hover:text-[#12100E]"
                        >
                          <X className="h-5 w-5" aria-hidden="true" />
                        </button>
                      </div>

                      {/* Direct Upload to Google Drive */}
                      <div className="mt-4 border border-dashed border-[#B98A3E]/60 bg-[#EDE5D4]/60 p-4">
                        <input
                          ref={fileInputRef}
                          id="direct-photo-upload"
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          multiple
                          className="sr-only"
                          onChange={(e) => void handleDirectPhotoUpload(e.target.files)}
                        />
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="text-[13px] font-medium text-[#12100E]">
                              Upload Directly from Phone or Computer
                            </p>
                            <p className="mt-0.5 text-[12px] text-[#575046]">
                              Saves automatically into your Google Drive folder and publishes live to Firebase.
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(uploadingPhotos) || savingPhotos || photoDraft.length >= MAX_PRODUCT_IMAGES}
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex h-10 items-center gap-2 bg-[#12100E] px-4 text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22] disabled:opacity-50"
                          >
                            <Upload className="h-4 w-4" aria-hidden="true" />
                            <span>{uploadingPhotos ? uploadingPhotos : "Upload Photo"}</span>
                          </button>
                        </div>
                      </div>

                      {/* Optional Paste Link */}
                      <div className="mt-4 space-y-2">
                        <label htmlFor="new-photo-url" className="block text-[12px] font-medium text-[#575046]">
                          Or paste an image URL / Google Drive link
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <input
                            id="new-photo-url"
                            type="url"
                            value={newPhotoUrl}
                            onChange={(e) => setNewPhotoUrl(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleAddPhotoUrl();
                              }
                            }}
                            placeholder="https://drive.google.com/file/d/.../view or https://..."
                            className="h-10 min-w-[220px] flex-1 border border-[#12100E]/20 bg-[#F6F1E7] px-3 text-[13px] focus:border-[#B98A3E] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={Boolean(uploadingPhotos)}
                            onClick={handleAddPhotoUrl}
                            className="inline-flex h-10 items-center gap-1.5 border border-[#12100E]/25 bg-[#F6F1E7] px-4 text-[13px] font-medium text-[#12100E] hover:border-[#12100E] disabled:opacity-50"
                          >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                            <span>Add Link</span>
                          </button>
                        </div>
                      </div>

                      {photoError && (
                        <p
                          role="alert"
                          className="mt-3 border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 px-3 py-2 text-[13px] text-[#9A3A2E]"
                        >
                          {photoError}
                        </p>
                      )}

                      {photoDraft.length === 0 ? (
                        <div className="mt-5 border border-dashed border-[#12100E]/20 bg-[#EDE5D4]/60 p-8 text-center text-[13px] text-[#575046]">
                          No photos assigned to this item. Add one above or click Save Photos to hide all photos.
                        </div>
                      ) : (
                        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                          {photoDraft.map((imgUrl, idx) => (
                            <div
                              key={`${imgUrl}-${idx}`}
                              className={`border bg-[#F6F1E7] p-2 ${
                                idx === 0 ? "border-[#B98A3E]" : "border-[#12100E]/15"
                              }`}
                            >
                              <div className="aspect-square overflow-hidden bg-[#EDE5D4]">
                                <img
                                  src={imgUrl}
                                  alt={`${photoModalRow.name} photo ${idx + 1}`}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                              </div>
                              <div className="mt-2 flex items-center justify-between gap-1 text-[11px]">
                                {idx === 0 ? (
                                  <span className="font-medium text-[#8A6220]">Cover Photo</span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleMakeCoverPhoto(idx)}
                                    className="font-medium text-[#12100E] underline underline-offset-2 hover:text-[#8A6220]"
                                  >
                                    Make Cover
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label={`Delete photo ${idx + 1}`}
                                  onClick={() => handleRemovePhoto(idx)}
                                  className="inline-flex items-center gap-0.5 text-[#9A3A2E] hover:underline"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#12100E]/12 pt-4">
                        <div>
                          {photoModalRow.hasCustomImages && (
                            <button
                              type="button"
                              disabled={savingPhotos}
                              onClick={() => void handleResetPhotos()}
                              className="h-10 border border-[#12100E]/20 px-4 text-[13px] font-medium text-[#575046] hover:border-[#12100E] hover:text-[#12100E] disabled:opacity-50"
                            >
                              Reset to Default
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={savingPhotos}
                            onClick={() => setPhotoModalRow(null)}
                            className="h-10 border border-[#12100E]/20 px-4 text-[13px] font-medium text-[#12100E] disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingPhotos}
                            onClick={() => void handleSavePhotos()}
                            className="h-10 bg-[#B98A3E] px-5 text-[13px] font-medium text-[#12100E] hover:bg-[#DFC38D] disabled:opacity-50"
                          >
                            {savingPhotos ? "Saving..." : "Save Photos"}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* RITUAL REELS (ADMIN-ONLY MANAGEMENT) */}
          {tab === "reels" && (
            <div className="space-y-6">
              <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#8A6220]">
                      Storefront Home · Video Slots
                    </p>
                    <h2 className="mt-1 font-serif-display text-[26px] font-normal text-[#12100E]">
                      Formulations &amp; Botanicals In Real Time
                    </h2>
                    <p className="mt-1.5 max-w-2xl text-[13px] leading-[1.6] text-[#575046]">
                      Only signed-in verified admins can update these 3 storefront video slots. Public
                      visitors can only play or mute the published reels. Paste a direct{" "}
                      <code>https://</code> MP4/WebM URL (most reliable on mobile &amp; Safari), a
                      bundled <code>/image/...</code> path, or leave blank to display the product poster.
                    </p>
                  </div>
                  {settings.driveFolderUrl && settings.driveFolderUrl.startsWith("https://") && (
                    <a
                      href={settings.driveFolderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-10 items-center border border-[#12100E]/20 px-4 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
                    >
                      Open KYORP Drive Folder
                    </a>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                {reels.map((reel) => {
                  const draft = reelDrafts[reel.id] ?? {
                    badge: reel.badge,
                    tagline: reel.tagline,
                    title: reel.title,
                    description: reel.description,
                    videoUrl: reel.videoUrl,
                  };
                  const poster = catalogService.getProductBySku(reel.defaultPosterSku)?.primaryImage ?? undefined;
                  let previewUrl = "";
                  try {
                    const normalized = normalizeReelVideoUrl(draft.videoUrl);
                    previewUrl = normalized
                      ? normalized.startsWith("/")
                        ? getAssetUrl(normalized)
                        : normalized
                      : "";
                  } catch {
                    previewUrl = "";
                  }
                  const errMsg = reelErrors[reel.id];
                  const isBusy = savingReelId === reel.id;
                  const isDriveLink = draft.videoUrl.includes("drive.google.com");

                  return (
                    <div
                      key={reel.id}
                      className="flex flex-col border border-[#12100E]/12 bg-[#FBF8F2]"
                    >
                      <div className="relative aspect-[4/5] w-full overflow-hidden border-b border-[#12100E]/10 bg-[#0C0B0A]">
                        {previewUrl ? (
                          <video
                            key={previewUrl}
                            src={previewUrl}
                            poster={poster}
                            controls
                            muted
                            playsInline
                            preload="metadata"
                            className="h-full w-full object-cover"
                          />
                        ) : poster ? (
                          <img
                            src={poster}
                            alt={draft.title}
                            className="h-full w-full object-cover opacity-85"
                          />
                        ) : null}
                        <span className="absolute left-3 top-3 bg-[#0C0B0A]/80 px-2.5 py-1 text-[11px] font-medium text-[#DFC38D]">
                          Slot 0{reel.id + 1} · {reel.isCustom ? "Custom" : "Default"}
                        </span>
                      </div>

                      <div className="flex flex-1 flex-col gap-3 p-5">
                        <div>
                          <label
                            htmlFor={`reel-video-${reel.id}`}
                            className="block text-[12px] font-medium text-[#12100E]"
                          >
                            Video URL (MP4 / WebM https:// or /image/ path)
                          </label>
                          <input
                            id={`reel-video-${reel.id}`}
                            type="text"
                            value={draft.videoUrl}
                            onChange={(e) => updateReelDraft(reel.id, { videoUrl: e.target.value })}
                            placeholder="https://... or leave blank for poster only"
                            className="mt-1 h-10 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3 text-[13px] focus:border-[#B98A3E] focus:outline-none"
                          />
                          {isDriveLink && (
                            <p className="mt-1 text-[11px] text-[#8A6220]">
                              Google Drive links are converted automatically; make sure sharing is set
                              to &ldquo;Anyone with the link&rdquo;. Direct MP4/WebM HTTPS URLs play
                              most reliably on iOS/Safari.
                            </p>
                          )}
                        </div>

                        <div>
                          <label
                            htmlFor={`reel-badge-${reel.id}`}
                            className="block text-[12px] font-medium text-[#12100E]"
                          >
                            Badge
                          </label>
                          <input
                            id={`reel-badge-${reel.id}`}
                            type="text"
                            maxLength={80}
                            value={draft.badge}
                            onChange={(e) => updateReelDraft(reel.id, { badge: e.target.value })}
                            className="mt-1 h-10 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3 text-[13px] focus:border-[#B98A3E] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`reel-tagline-${reel.id}`}
                            className="block text-[12px] font-medium text-[#12100E]"
                          >
                            Tagline
                          </label>
                          <input
                            id={`reel-tagline-${reel.id}`}
                            type="text"
                            maxLength={100}
                            value={draft.tagline}
                            onChange={(e) => updateReelDraft(reel.id, { tagline: e.target.value })}
                            className="mt-1 h-10 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3 text-[13px] focus:border-[#B98A3E] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`reel-title-${reel.id}`}
                            className="block text-[12px] font-medium text-[#12100E]"
                          >
                            Title
                          </label>
                          <input
                            id={`reel-title-${reel.id}`}
                            type="text"
                            maxLength={100}
                            value={draft.title}
                            onChange={(e) => updateReelDraft(reel.id, { title: e.target.value })}
                            className="mt-1 h-10 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3 text-[13px] focus:border-[#B98A3E] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label
                            htmlFor={`reel-desc-${reel.id}`}
                            className="block text-[12px] font-medium text-[#12100E]"
                          >
                            Description
                          </label>
                          <textarea
                            id={`reel-desc-${reel.id}`}
                            rows={3}
                            maxLength={300}
                            value={draft.description}
                            onChange={(e) => updateReelDraft(reel.id, { description: e.target.value })}
                            className="mt-1 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3 py-2 text-[13px] focus:border-[#B98A3E] focus:outline-none"
                          />
                        </div>

                        {errMsg && (
                          <p role="alert" className="text-[12px] text-[#9A3A2E]">
                            {errMsg}
                          </p>
                        )}

                        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[#12100E]/10 pt-3">
                          {reel.isCustom ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleResetReel(reel.id)}
                              className="h-9 border border-[#12100E]/20 px-3 text-[12px] font-medium text-[#575046] hover:border-[#12100E] hover:text-[#12100E] disabled:opacity-50"
                            >
                              Restore Default
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#575046]">Using default</span>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveReel(reel.id)}
                            className="h-9 bg-[#B98A3E] px-4 text-[12px] font-medium text-[#12100E] hover:bg-[#DFC38D] disabled:opacity-50"
                          >
                            {isBusy ? "Saving..." : `Save Reel 0${reel.id + 1}`}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* INTEGRATIONS */}
          {tab === "integrations" && (
            <div className="space-y-8">
              {/* Firebase Card */}
              <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#8A6220]">
                      Primary Database &amp; Auth
                    </p>
                    <h2 className="mt-1 font-serif-display text-[25px] font-medium text-[#12100E]">
                      Google Firebase Firestore
                    </h2>
                  </div>
                  <span className="inline-flex items-center gap-1.5 bg-[#1B2A22] px-3 py-1.5 text-[12px] font-medium text-[#F6F1E7]">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#DFC38D]" aria-hidden="true" />
                    Connected
                  </span>
                </div>
                <p className="mt-2 text-[13px] text-[#575046]">
                  Project: <strong className="text-[#12100E]">{firebaseMeta.projectId}</strong> ·
                  Database: <strong className="text-[#12100E]">{firebaseMeta.firestoreDatabaseId}</strong>
                </p>
                <p className="mt-1 text-[13px] text-[#575046]">
                  No Supabase or Render server required. Deploy the built site directly on Netlify.
                </p>
              </div>

              {/* Google Apps Script Settings Card */}
              <form onSubmit={handleSaveSettings} className="space-y-4 border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                <div>
                  <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#8A6220]">
                    Google Sheets Sync &amp; Optional WhatsApp Relay
                  </p>
                  <h2 className="mt-1 font-serif-display text-[25px] font-medium text-[#12100E]">
                    Google Apps Script Web App
                  </h2>
                  <p className="mt-1 text-[13px] text-[#575046]">
                    Paste your deployed Apps Script Web App URL (ending in <code>/exec</code>) from{" "}
                    <code>backend/sheets/apps-script/KyorpFirebaseSync.gs</code>. No secrets are stored
                    in this browser app — Apps Script verifies your Google sign-in token.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="md:col-span-2">
                    <label htmlFor="gas-url" className="block text-[13px] font-medium text-[#12100E]">
                      Apps Script Web App URL (/exec)
                    </label>
                    <input
                      id="gas-url"
                      type="url"
                      value={settings.appsScriptWebhookUrl}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, appsScriptWebhookUrl: e.target.value }))
                      }
                      placeholder="https://script.google.com/macros/s/.../exec"
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] focus:border-[#B98A3E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="sheet-label" className="block text-[13px] font-medium text-[#12100E]">
                      Workbook Label
                    </label>
                    <input
                      id="sheet-label"
                      type="text"
                      value={settings.workbookLabel}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, workbookLabel: e.target.value }))
                      }
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] focus:border-[#B98A3E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="drive-url" className="block text-[13px] font-medium text-[#12100E]">
                      Google Drive Media Folder Link (Optional)
                    </label>
                    <input
                      id="drive-url"
                      type="url"
                      value={settings.driveFolderUrl}
                      onChange={(e) =>
                        setSettings((prev) => ({ ...prev, driveFolderUrl: e.target.value }))
                      }
                      placeholder="https://drive.google.com/drive/folders/..."
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] focus:border-[#B98A3E] focus:outline-none"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2.5 text-[13px] text-[#12100E]">
                  <input
                    type="checkbox"
                    checked={settings.whatsappAlertsEnabled}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, whatsappAlertsEnabled: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#12100E]"
                  />
                  <span>Enable WhatsApp alerts relay (configured via Apps Script Script Properties)</span>
                </label>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="h-10 bg-[#12100E] px-5 text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22] disabled:opacity-60"
                  >
                    {savingSettings ? "Saving..." : "Save Settings"}
                  </button>
                  <button
                    type="button"
                    disabled={!settings.appsScriptWebhookUrl || verifyingSheets}
                    onClick={() => void handleVerifySheets()}
                    className="h-10 border border-[#12100E]/25 px-5 text-[13px] font-medium text-[#12100E] hover:border-[#12100E] disabled:opacity-50"
                  >
                    {verifyingSheets ? "Verifying..." : "Verify Sheet"}
                  </button>
                  <button
                    type="button"
                    disabled={!settings.appsScriptWebhookUrl || syncingSheets || outboxCounts.pending + outboxCounts.failed === 0}
                    onClick={() => void handleSyncSheets()}
                    className="h-10 bg-[#B98A3E] px-5 text-[13px] font-medium text-[#12100E] hover:bg-[#DFC38D] disabled:opacity-50"
                  >
                    {syncingSheets
                      ? "Syncing..."
                      : outboxCounts.pending === 0 && outboxCounts.failed > 0
                        ? `Retry Failed (${outboxCounts.failed})`
                        : `Sync Pending (${outboxCounts.pending + outboxCounts.failed})`}
                  </button>
                  {settings.whatsappAlertsEnabled && (
                    <button
                      type="button"
                      disabled={!settings.appsScriptWebhookUrl || testingWhatsApp}
                      onClick={() => void handleWhatsAppTest()}
                      className="h-10 border border-[#1B2A22]/30 px-5 text-[13px] font-medium text-[#1B2A22] hover:bg-[#1B2A22]/8 disabled:opacity-50"
                    >
                      {testingWhatsApp ? "Sending..." : "Send WhatsApp Test"}
                    </button>
                  )}
                </div>

                {sheetsReport && (
                  <div className="mt-4 border border-[#1B2A22]/25 bg-[#EDE5D4] p-4 text-[13px]">
                    <p className="font-medium text-[#12100E]">
                      Verified at {new Date(sheetsReport.checkedAt).toLocaleString("en-IN")} ·{" "}
                      {sheetsReport.allTabsPresent ? "All 6 tabs ready" : "Some tabs missing"}
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {Object.entries(sheetsReport.tabs).map(([tabName, rowCount]) => (
                        <div key={tabName} className="bg-[#FBF8F2] px-3 py-2 text-[12px]">
                          <span className="font-medium text-[#12100E]">{tabName}</span>:{" "}
                          <span className="tabular-nums text-[#575046]">
                            {rowCount < 0 ? "missing" : `${rowCount} rows`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </form>

              {/* Outbox Table */}
              <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                <h3 className="font-serif-display text-[22px] font-medium text-[#12100E]">
                  Sheets Sync Outbox ({outboxEvents.length})
                </h3>
                {outboxEvents.length === 0 ? (
                  <p className="mt-3 text-[13px] text-[#575046]">
                    No events queued yet. New orders, enquiries, and newsletter signups appear here automatically.
                  </p>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-[12px]">
                      <thead className="border-b border-[#12100E]/12 text-[#575046]">
                        <tr>
                          <th className="py-2 pr-3 font-medium">Type</th>
                          <th className="py-2 pr-3 font-medium">Reference</th>
                          <th className="py-2 pr-3 font-medium">Status</th>
                          <th className="py-2 pr-3 font-medium">Attempts</th>
                          <th className="py-2 pr-3 font-medium">Details</th>
                          <th className="py-2 font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#12100E]/10">
                        {outboxEvents.map((evt) => (
                          <tr key={evt.eventId}>
                            <td className="py-2.5 pr-3 text-[#12100E]">{evt.entityType}</td>
                            <td className="py-2.5 pr-3 tabular-nums text-[#12100E]">{evt.referenceId}</td>
                            <td className="py-2.5 pr-3 font-medium capitalize text-[#12100E]">{evt.status}</td>
                            <td className="py-2.5 pr-3 tabular-nums text-[#575046]">{evt.attempts}</td>
                            <td className="py-2.5 pr-3 text-[#9A3A2E]">{evt.lastError || evt.outcome || "—"}</td>
                            <td className="py-2.5">
                              {evt.status !== "synced" && (
                                <button
                                  type="button"
                                  disabled={!settings.appsScriptWebhookUrl || replayingEventId === evt.eventId}
                                  onClick={() => void handleReplayEvent(evt)}
                                  className="underline underline-offset-2 text-[#12100E] disabled:opacity-50"
                                >
                                  {replayingEventId === evt.eventId ? "Syncing..." : "Sync now"}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Printable Order Invoice / Packing Slip Modal */}
      {invoiceOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="invoice-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInvoiceOrder(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0B0A]/65 p-4 print:static print:inset-auto print:block print:bg-white print:p-0"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto border border-[#12100E]/20 bg-white p-6 text-[#12100E] shadow-2xl sm:p-8 print:max-h-none print:max-w-none print:border-0 print:p-6 print:shadow-none">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#12100E]/20 pb-5">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#8A6220]">
                  KYORP India Private Limited
                </p>
                <h2
                  id="invoice-modal-title"
                  className="mt-1 font-serif-display text-[28px] font-medium leading-none text-[#12100E]"
                >
                  Order Packing Slip
                </h2>
                <p className="mt-1.5 text-[12px] text-[#575046] tabular-nums">
                  Ref: <strong className="text-[#12100E]">{invoiceOrder.referenceId}</strong> ·{" "}
                  {new Date(invoiceOrder.createdAt).toLocaleString("en-IN")}
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex h-9 items-center gap-1.5 bg-[#12100E] px-4 text-[12px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22]"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Print / Save PDF</span>
                </button>
                <button
                  type="button"
                  aria-label="Close packing slip"
                  onClick={() => setInvoiceOrder(null)}
                  className="flex h-9 w-9 items-center justify-center border border-[#12100E]/20 text-[#575046] hover:text-[#12100E]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 text-[13px] sm:grid-cols-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#575046]">
                  Deliver To
                </p>
                <p className="mt-1 font-medium text-[#12100E]">{invoiceOrder.customer.name}</p>
                <p className="text-[#575046]">{invoiceOrder.customer.phone}</p>
                <p className="text-[#575046]">{invoiceOrder.customer.email}</p>
                <p className="mt-1 text-[#12100E]">{invoiceOrder.customer.address}</p>
              </div>
              <div className="sm:text-right">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#575046]">
                  Order Status
                </p>
                <p className="mt-1 font-semibold capitalize text-[#1B2A22]">
                  {invoiceOrder.status ?? "pending"}
                </p>
                {(invoiceOrder.courierName || invoiceOrder.trackingNumber) && (
                  <p className="mt-2 text-[12px] text-[#12100E]">
                    <strong>Courier:</strong>{" "}
                    {[invoiceOrder.courierName, invoiceOrder.trackingNumber]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                {invoiceOrder.customer.notes && (
                  <p className="mt-2 text-[12px] text-[#575046]">
                    Note: {invoiceOrder.customer.notes}
                  </p>
                )}
              </div>
            </div>

            <table className="mt-6 w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-y border-[#12100E]/20 text-[11px] uppercase tracking-[0.06em] text-[#575046]">
                  <th className="py-2.5 pr-3 font-medium">SKU</th>
                  <th className="py-2.5 pr-3 font-medium">Product</th>
                  <th className="py-2.5 pr-3 text-right font-medium">Qty</th>
                  <th className="py-2.5 pr-3 text-right font-medium">Unit (INR)</th>
                  <th className="py-2.5 text-right font-medium">Amount (INR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#12100E]/12">
                {invoiceOrder.items.map((item) => (
                  <tr key={item.sku}>
                    <td className="py-2.5 pr-3 tabular-nums text-[#575046]">{item.sku}</td>
                    <td className="py-2.5 pr-3 font-medium text-[#12100E]">{item.name}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{item.quantity}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {formatPriceINR(item.unitPriceINR)}
                    </td>
                    <td className="py-2.5 text-right font-medium tabular-nums">
                      {formatPriceINR(item.lineTotalINR)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-5 flex justify-end border-t border-[#12100E]/20 pt-4">
              <dl className="w-full max-w-xs space-y-1.5 text-[13px]">
                <div className="flex justify-between text-[#575046]">
                  <dt>Subtotal</dt>
                  <dd className="tabular-nums text-[#12100E]">
                    {formatPriceINR(invoiceOrder.subtotalINR)}
                  </dd>
                </div>
                <div className="flex justify-between text-[#575046]">
                  <dt>Standard Delivery</dt>
                  <dd className="tabular-nums text-[#12100E]">
                    {invoiceOrder.shippingINR === 0
                      ? "Complimentary"
                      : formatPriceINR(invoiceOrder.shippingINR)}
                  </dd>
                </div>
                <div className="flex justify-between border-t border-[#12100E]/20 pt-2 text-[15px] font-semibold text-[#12100E]">
                  <dt>Total (INR)</dt>
                  <dd className="tabular-nums">{formatPriceINR(invoiceOrder.totalINR)}</dd>
                </div>
              </dl>
            </div>

            <p className="mt-6 border-t border-[#12100E]/12 pt-3 text-center text-[11px] text-[#575046]">
              KYORP — Key to Original Purity · Payment &amp; dispatch confirmed separately by concierge.
            </p>
          </div>
        </div>
      )}

      {/* Courier & Tracking Edit Modal */}
      {trackingOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tracking-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingTracking) setTrackingOrder(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0B0A]/65 p-4 print:hidden"
        >
          <form
            onSubmit={handleSaveTracking}
            noValidate
            className="w-full max-w-md space-y-4 border border-[#12100E]/20 bg-[#FBF8F2] p-6 text-[#12100E] shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#12100E]/12 pb-3">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#8A6220] tabular-nums">
                  {trackingOrder.referenceId}
                </p>
                <h2
                  id="tracking-modal-title"
                  className="mt-0.5 font-serif-display text-[24px] font-medium text-[#12100E]"
                >
                  Courier &amp; Tracking
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close tracking modal"
                disabled={savingTracking}
                onClick={() => setTrackingOrder(null)}
                className="flex h-8 w-8 items-center justify-center border border-[#12100E]/20 text-[#575046] hover:text-[#12100E]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div>
              <label htmlFor="modal-courier-name" className="block text-[13px] font-medium text-[#12100E]">
                Courier Name
              </label>
              <input
                id="modal-courier-name"
                type="text"
                maxLength={80}
                value={trackingCourier}
                onChange={(e) => setTrackingCourier(e.target.value)}
                placeholder="e.g. Blue Dart, Delhivery, DTDC"
                className="mt-1 h-10 w-full border border-[#12100E]/20 bg-white px-3 text-[13px] focus:border-[#B98A3E] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="modal-tracking-number" className="block text-[13px] font-medium text-[#12100E]">
                AWB / Tracking Number
              </label>
              <input
                id="modal-tracking-number"
                type="text"
                maxLength={80}
                value={trackingNumber}
                onChange={(e) => setTrackingNumber(e.target.value)}
                placeholder="e.g. 74582910432"
                className="mt-1 h-10 w-full border border-[#12100E]/20 bg-white px-3 text-[13px] tabular-nums focus:border-[#B98A3E] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="modal-tracking-url" className="block text-[13px] font-medium text-[#12100E]">
                Tracking Link (optional https:// URL)
              </label>
              <input
                id="modal-tracking-url"
                type="url"
                maxLength={300}
                value={trackingUrl}
                onChange={(e) => {
                  setTrackingUrl(e.target.value);
                  if (trackingError) setTrackingError(null);
                }}
                placeholder="https://..."
                className="mt-1 h-10 w-full border border-[#12100E]/20 bg-white px-3 text-[13px] focus:border-[#B98A3E] focus:outline-none"
              />
            </div>

            {trackingError && (
              <p role="alert" className="border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 p-2.5 text-[12px] text-[#9A3A2E]">
                {trackingError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={savingTracking}
                onClick={() => setTrackingOrder(null)}
                className="h-10 border border-[#12100E]/20 px-4 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingTracking}
                className="h-10 bg-[#12100E] px-5 text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22] disabled:opacity-60"
              >
                {savingTracking ? "Saving..." : "Save Tracking"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
