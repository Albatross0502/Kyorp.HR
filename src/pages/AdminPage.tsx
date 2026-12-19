import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { useApp } from "../context/AppContext";
import { ApiError } from "../services/apiClient";
import {
  adminService,
  authService,
  type AdminOverviewMetrics,
  type AdminProductRow,
  type AdminSubscriber,
  type AuthStatusResponse,
  type DriveSeedPreview,
  type DriveUnmappedReview,
  type DriveVerifyReport,
  type IntegrationsStatus,
  type SheetsOutboxEvent,
  type SheetsVerifyReport,
  type SupabaseVerifyReport,
  type WhatsAppNotificationEntry,
  type WhatsAppTemplateInfo,
  type WhatsAppVerifyReport,
} from "../services/authService";
import { catalogService } from "../services/catalogService";
import type {
  AuthSession,
  ContactEnquiryPayload,
  InstitutionalEnquiryPayload,
  OrderRequestPayload,
  ProductStatus,
} from "../types";
import { formatPriceINR } from "../utils/formatters";

type AdminTab = "overview" | "orders" | "institutional" | "messages" | "catalog" | "integrations";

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
  URL.revokeObjectURL(url);
}

export const AdminPage: React.FC = () => {
  const { showToast, notifyCatalogUpdated, navigate } = useApp();

  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [session, setSession] = useState<AuthSession>(() => authService.getSession());
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  // Auth form fields
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Dashboard state
  const [tab, setTab] = useState<AdminTab>("overview");
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<AdminOverviewMetrics | null>(null);
  const [orders, setOrders] = useState<OrderRequestPayload[]>([]);
  const [instEnquiries, setInstEnquiries] = useState<InstitutionalEnquiryPayload[]>([]);
  const [contactEnquiries, setContactEnquiries] = useState<ContactEnquiryPayload[]>([]);
  const [subscribers, setSubscribers] = useState<AdminSubscriber[]>([]);
  const [orderSearch, setOrderSearch] = useState("");

  // Catalog manager state
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogDivision, setCatalogDivision] = useState("all");
  const [catalogRows, setCatalogRows] = useState<AdminProductRow[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [statusDrafts, setStatusDrafts] = useState<Record<string, ProductStatus>>({});
  const [savingSku, setSavingSku] = useState<string | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationsStatus | null>(null);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [verifyingSheets, setVerifyingSheets] = useState(false);
  const [sheetsReport, setSheetsReport] = useState<SheetsVerifyReport | null>(null);
  const [sheetsOutbox, setSheetsOutbox] = useState<SheetsOutboxEvent[]>([]);
  const [showOutboxEvents, setShowOutboxEvents] = useState(false);
  const [replayingEventId, setReplayingEventId] = useState<string | null>(null);
  const [verifyingSupabase, setVerifyingSupabase] = useState(false);
  const [supabaseReport, setSupabaseReport] = useState<SupabaseVerifyReport | null>(null);
  const [verifyingDrive, setVerifyingDrive] = useState(false);
  const [driveReport, setDriveReport] = useState<DriveVerifyReport | null>(null);
  const [driveReview, setDriveReview] = useState<DriveUnmappedReview | null>(null);
  const [driveCategory, setDriveCategory] = useState<"all" | "named" | "whatsapp" | "unknown" | "unmatched">("all");
  const [showDriveUnmapped, setShowDriveUnmapped] = useState(false);
  const [loadingDriveReview, setLoadingDriveReview] = useState(false);
  const [driveSeedPreview, setDriveSeedPreview] = useState<DriveSeedPreview | null>(null);
  const [showDriveSeed, setShowDriveSeed] = useState(false);
  const [verifyingWhatsApp, setVerifyingWhatsApp] = useState(false);
  const [whatsAppReport, setWhatsAppReport] = useState<WhatsAppVerifyReport | null>(null);
  const [sendingWhatsAppTest, setSendingWhatsAppTest] = useState(false);
  const [whatsAppTemplates, setWhatsAppTemplates] = useState<WhatsAppTemplateInfo[]>([]);
  const [showWhatsAppTemplates, setShowWhatsAppTemplates] = useState(false);
  const [notificationsList, setNotificationsList] = useState<WhatsAppNotificationEntry[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);

  const divisions = catalogService.getAllDivisions();

  const loadAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const status = await authService.getStatus();
      setAuthStatus(status);
      setSession(authService.getSession());
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : "Unable to check admin status.");
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  const loadDashboardData = useCallback(async () => {
    if (!authService.getToken()) return;
    setDataLoading(true);
    setDataError(null);
    try {
      const [ov, ord, inst, msg, sub, integ, outboxEvents, notifRows] = await Promise.all([
        adminService.getOverview(),
        adminService.getOrders(100),
        adminService.getInstitutionalEnquiries(),
        adminService.getContactEnquiries(),
        adminService.getSubscribers(),
        adminService.getIntegrationsStatus(),
        adminService.getSheetsOutbox(20),
        adminService.getNotifications(25),
      ]);
      setMetrics(ov);
      setOrders(ord);
      setInstEnquiries(inst);
      setContactEnquiries(msg);
      setSubscribers(sub);
      setIntegrations(integ);
      setSheetsOutbox(outboxEvents);
      setNotificationsList(notifRows);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await authService.logout();
        setSession(authService.getSession());
        setAuthError("Session expired. Please sign in again.");
      } else {
        setDataError(err instanceof ApiError ? err.message : "Failed to load admin records.");
      }
    } finally {
      setDataLoading(false);
    }
  }, []);

  const loadCatalogRows = useCallback(async () => {
    if (!authService.getToken()) return;
    try {
      const res = await adminService.getProducts({
        q: catalogQuery.trim(),
        division: catalogDivision,
        limit: 25,
        offset: 0,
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
    } catch (err) {
      if (err instanceof ApiError) showToast(err.message);
    }
  }, [catalogQuery, catalogDivision, showToast]);

  useEffect(() => {
    if (session.authenticated) {
      loadDashboardData();
      loadCatalogRows();
    }
  }, [session.authenticated, loadDashboardData, loadCatalogRows]);

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authSubmitting) return;
    setAuthError(null);
    if (password !== confirmPassword) {
      setAuthError("Passwords do not match.");
      return;
    }
    setAuthSubmitting(true);
    try {
      const nextSession = await authService.claimAdmin(email.trim(), password);
      setSession(nextSession);
      setPassword("");
      setConfirmPassword("");
      setAuthStatus({ ok: true, adminConfigured: true, claimAllowed: false, authMode: "claimed" });
      showToast("Admin account created and signed in.");
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : "Unable to claim admin account.");
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authSubmitting) return;
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const nextSession = await authService.login(email.trim(), password);
      setSession(nextSession);
      setPassword("");
      showToast("Signed in to KYORP Operations.");
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : "Invalid credentials.");
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await authService.logout();
    setSession(authService.getSession());
    setMetrics(null);
    setOrders([]);
    setInstEnquiries([]);
    setContactEnquiries([]);
    setSubscribers([]);
    setCatalogRows([]);
    setIntegrations(null);
    setSheetsOutbox([]);
    setSheetsReport(null);
    setShowOutboxEvents(false);
    setSupabaseReport(null);
    setDriveReport(null);
    setDriveReview(null);
    setShowDriveUnmapped(false);
    setDriveSeedPreview(null);
    setShowDriveSeed(false);
    setWhatsAppReport(null);
    setWhatsAppTemplates([]);
    setShowWhatsAppTemplates(false);
    setNotificationsList([]);
    setShowNotifications(false);
    showToast("Signed out safely.");
  };

  const handleVerifySupabase = async () => {
    setVerifyingSupabase(true);
    try {
      const report = await adminService.verifySupabaseConnection();
      setSupabaseReport(report);
      showToast(
        report.matchesExpectedCatalog
          ? "Supabase verified: 15 divisions and 429 SKUs match."
          : "Supabase connected, but catalog counts differ from expected 15/429.",
      );
    } catch (err) {
      setSupabaseReport(null);
      showToast(err instanceof ApiError ? err.message : "Supabase verification failed.");
    } finally {
      setVerifyingSupabase(false);
    }
  };

  const handleVerifyDrive = async () => {
    setVerifyingDrive(true);
    try {
      const report = await adminService.verifyDriveConnection();
      setDriveReport(report);
      showToast(`Google Drive verified: folder "${report.folderName}" is reachable.`);
    } catch (err) {
      setDriveReport(null);
      showToast(err instanceof ApiError ? err.message : "Google Drive verification failed.");
    } finally {
      setVerifyingDrive(false);
    }
  };

  const loadDriveUnmapped = async (
    category: "all" | "named" | "whatsapp" | "unknown" | "unmatched" = driveCategory,
  ) => {
    setLoadingDriveReview(true);
    try {
      const review = await adminService.getDriveUnmappedReview({ category, limit: 60, offset: 0 });
      setDriveCategory(category);
      setDriveReview(review);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Unable to load unmapped Drive assets.");
    } finally {
      setLoadingDriveReview(false);
    }
  };

  const handleToggleDriveUnmapped = async () => {
    if (showDriveUnmapped) {
      setShowDriveUnmapped(false);
      return;
    }
    setShowDriveUnmapped(true);
    await loadDriveUnmapped(driveCategory);
  };

  const handleToggleDriveSeed = async () => {
    if (showDriveSeed) {
      setShowDriveSeed(false);
      return;
    }
    try {
      const preview = await adminService.getDriveSeedPreview();
      setDriveSeedPreview(preview);
      setShowDriveSeed(true);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Unable to load Drive SQL seed preview.");
    }
  };

  const handleVerifySheets = async () => {
    setVerifyingSheets(true);
    try {
      const report = await adminService.verifySheetsWebhook();
      setSheetsReport(report);
      showToast(
        report.allTabsPresent
          ? "Google Sheets webhook verified: all 6 tabs ready."
          : "Webhook reached, but one or more workbook tabs are missing.",
      );
    } catch (err) {
      setSheetsReport(null);
      showToast(err instanceof ApiError ? err.message : "Sheets webhook verification failed.");
    } finally {
      setVerifyingSheets(false);
    }
  };

  const handleSyncSheets = async () => {
    setSyncingSheets(true);
    try {
      const result = await adminService.syncSheetsOutbox();
      showToast(`Sheets sync finished: ${result.synced} synced, ${result.retryScheduled} retrying.`);
      await loadDashboardData();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Google Sheets sync could not run.");
    } finally {
      setSyncingSheets(false);
    }
  };

  const handleReplaySheetsEvent = async (eventId: string) => {
    setReplayingEventId(eventId);
    try {
      const result = await adminService.replaySheetsEvent(eventId);
      showToast(`Replay ${result.referenceId}: ${result.status}.`);
      await loadDashboardData();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to replay outbox event.");
    } finally {
      setReplayingEventId(null);
    }
  };

  const handleVerifyWhatsApp = async () => {
    setVerifyingWhatsApp(true);
    try {
      const report = await adminService.verifyWhatsAppConnection();
      setWhatsAppReport(report);
      showToast(
        `WhatsApp verified: ${report.verifiedName || report.displayPhoneNumber || report.phoneNumberId}.`,
      );
    } catch (err) {
      setWhatsAppReport(null);
      showToast(err instanceof ApiError ? err.message : "WhatsApp API verification failed.");
    } finally {
      setVerifyingWhatsApp(false);
    }
  };

  const handleToggleWhatsAppTemplates = async () => {
    if (showWhatsAppTemplates) {
      setShowWhatsAppTemplates(false);
      return;
    }
    try {
      const list = whatsAppTemplates.length > 0 ? whatsAppTemplates : await adminService.getWhatsAppTemplates();
      setWhatsAppTemplates(list);
      setShowWhatsAppTemplates(true);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Unable to load WhatsApp templates.");
    }
  };

  const handleSendWhatsAppTest = async () => {
    setSendingWhatsAppTest(true);
    try {
      const res = await adminService.sendWhatsAppTest();
      showToast(
        res.result.providerMessageId
          ? `Test alert sent (${res.result.providerMessageId}).`
          : "Test alert dispatched to WhatsApp.",
      );
      await loadDashboardData();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "WhatsApp test alert failed.");
    } finally {
      setSendingWhatsAppTest(false);
    }
  };

  const handleOrderStatus = async (referenceId: string, status: NonNullable<OrderRequestPayload["status"]>) => {
    try {
      await adminService.updateOrderStatus(referenceId, status);
      setOrders((prev) => prev.map((o) => (o.referenceId === referenceId ? { ...o, status } : o)));
      const ov = await adminService.getOverview();
      setMetrics(ov);
      showToast(`Order ${referenceId} updated to ${status}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to update order status.");
    }
  };

  const handleInstStatus = async (
    referenceId: string,
    status: NonNullable<InstitutionalEnquiryPayload["status"]>,
  ) => {
    try {
      await adminService.updateInstitutionalStatus(referenceId, status);
      setInstEnquiries((prev) => prev.map((i) => (i.referenceId === referenceId ? { ...i, status } : i)));
      showToast(`Enquiry ${referenceId} marked ${status}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to update enquiry status.");
    }
  };

  const handleContactStatus = async (
    referenceId: string,
    status: NonNullable<ContactEnquiryPayload["status"]>,
  ) => {
    try {
      await adminService.updateContactStatus(referenceId, status);
      setContactEnquiries((prev) => prev.map((c) => (c.referenceId === referenceId ? { ...c, status } : c)));
      showToast(`Message ${referenceId} marked ${status}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to update message status.");
    }
  };

  const handleSaveProduct = async (sku: string) => {
    const rawPrice = Number(priceDrafts[sku]);
    const nextStatus = statusDrafts[sku];
    if (!Number.isInteger(rawPrice) || rawPrice < 0 || rawPrice > 100000) {
      showToast("Price must be a whole number between 0 and 100,000 INR.");
      return;
    }
    setSavingSku(sku);
    try {
      const updated = await adminService.updateProduct(sku, {
        priceINR: rawPrice,
        status: nextStatus,
      });
      setCatalogRows((prev) => prev.map((r) => (r.sku === sku ? updated : r)));
      catalogService.applySingleOverride(updated.sku, updated.status, updated.priceINR);
      notifyCatalogUpdated();
      const ov = await adminService.getOverview();
      setMetrics(ov);
      showToast(`SKU ${sku} updated on storefront (${updated.status}, ${formatPriceINR(updated.priceINR)}).`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : "Failed to update SKU.");
    } finally {
      setSavingSku(null);
    }
  };

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.referenceId.toLowerCase().includes(q) ||
        o.customer.name.toLowerCase().includes(q) ||
        o.customer.email.toLowerCase().includes(q) ||
        (o.status ?? "").toLowerCase().includes(q),
    );
  }, [orders, orderSearch]);

  // ---------------- AUTH GATE ----------------
  if (!session.authenticated) {
    const isClaimMode = authStatus?.authMode === "unclaimed" && authStatus.claimAllowed;

    return (
      <div>
        <section className="border-b border-[#12100E]/12 bg-[#121D17] py-14 text-[#F6F1E7]">
          <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
            <p className="text-[12px] font-medium tracking-[0.1em] text-[#DFC38D]">
              KYORP Operations · Protected Portal
            </p>
            <h1 className="mt-2 font-serif-display text-[clamp(2.1rem,4vw,3.1rem)] font-normal text-[#F6F1E7]">
              {isClaimMode ? "First-Run Admin Setup" : "Admin Sign-In"}
            </h1>
            <p className="mt-2 max-w-xl text-[15px] text-[#F6F1E7]/80">
              {isClaimMode
                ? "No admin account has been claimed yet. Set up your administrator credentials once to unlock order, enquiry, and catalog operations."
                : "Sign in with your administrator credentials to manage KYORP orders, B2B enquiries, concierge messages, and live catalog pricing."}
            </p>
          </div>
        </section>

        <section className="py-14 lg:py-20">
          <div className="mx-auto max-w-md px-4 sm:px-6">
            <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6 sm:p-8">
              <div className="mb-5 flex items-center gap-2.5 text-[13px] font-medium text-[#1B2A22]">
                <ShieldCheck className="h-4 w-4 text-[#8A6220]" aria-hidden="true" />
                <span>In-memory Bearer session (not stored in browser storage)</span>
              </div>

              {authLoading ? (
                <p className="text-[14px] text-[#575046]">Checking administrator setup status...</p>
              ) : isClaimMode ? (
                <form onSubmit={handleClaim} className="space-y-4">
                  <div>
                    <label htmlFor="admin-claim-email" className="block text-[13px] font-medium text-[#12100E]">
                      Administrator Email *
                    </label>
                    <input
                      id="admin-claim-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@kyorp.com"
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="admin-claim-password" className="block text-[13px] font-medium text-[#12100E]">
                      Password (min. 10 characters) *
                    </label>
                    <input
                      id="admin-claim-password"
                      type="password"
                      required
                      minLength={10}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="admin-claim-confirm" className="block text-[13px] font-medium text-[#12100E]">
                      Confirm Password *
                    </label>
                    <input
                      id="admin-claim-confirm"
                      type="password"
                      required
                      minLength={10}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                    />
                  </div>
                  {authError && (
                    <p role="alert" className="border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 p-3 text-[13px] text-[#9A3A2E]">
                      {authError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={authSubmitting}
                    className="h-11 w-full bg-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#F6F1E7] hover:bg-[#1B2A22] disabled:opacity-60"
                  >
                    {authSubmitting ? "Setting Up Admin..." : "Claim Admin Account"}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="space-y-4">
                  {authStatus?.authMode === "env" && (
                    <p className="border border-[#B98A3E]/40 bg-[#EDE5D4] p-3 text-[12px] text-[#12100E]">
                      Server environment passcode (<code>ADMIN_PASSCODE</code>) is active.
                    </p>
                  )}
                  <div>
                    <label htmlFor="admin-login-email" className="block text-[13px] font-medium text-[#12100E]">
                      Administrator Email
                    </label>
                    <input
                      id="admin-login-email"
                      type="email"
                      required={authStatus?.authMode !== "env"}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@kyorp.com"
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="admin-login-password" className="block text-[13px] font-medium text-[#12100E]">
                      {authStatus?.authMode === "env" ? "Admin Passcode *" : "Password *"}
                    </label>
                    <input
                      id="admin-login-password"
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="mt-1.5 h-11 w-full border border-[#12100E]/20 bg-[#F6F1E7]/60 px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                    />
                  </div>
                  {authError && (
                    <p role="alert" className="border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 p-3 text-[13px] text-[#9A3A2E]">
                      {authError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={authSubmitting}
                    className="h-11 w-full bg-[#12100E] px-6 text-[13px] font-medium tracking-[0.04em] text-[#F6F1E7] hover:bg-[#1B2A22] disabled:opacity-60"
                  >
                    {authSubmitting ? "Signing In..." : "Sign In"}
                  </button>
                </form>
              )}
            </div>
          </div>
        </section>
      </div>
    );
  }

  // ---------------- AUTHENTICATED DASHBOARD ----------------
  return (
    <div>
      <section className="border-b border-[#12100E]/12 bg-[#121D17] py-10 text-[#F6F1E7]">
        <div className="mx-auto flex max-w-[1320px] flex-col justify-between gap-4 px-4 sm:flex-row sm:items-end sm:px-6 lg:px-10">
          <div>
            <p className="text-[12px] font-medium tracking-[0.1em] text-[#DFC38D]">
              KYORP Operations · Signed in as {session.user?.email}
            </p>
            <h1 className="mt-1.5 font-serif-display text-[clamp(2rem,3.6vw,2.9rem)] font-normal text-[#F6F1E7]">
              Admin Management Console
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                loadDashboardData();
                loadCatalogRows();
              }}
              className="inline-flex h-10 items-center gap-2 border border-[#F6F1E7]/30 px-4 text-[13px] font-medium text-[#F6F1E7] hover:border-[#DFC38D]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${dataLoading ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex h-10 items-center gap-2 bg-[#B98A3E] px-4 text-[13px] font-medium text-[#12100E] hover:bg-[#DFC38D]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </section>

      {/* Tabs */}
      <div className="border-b border-[#12100E]/12 bg-[#EDE5D4]">
        <div className="no-scrollbar mx-auto flex max-w-[1320px] gap-6 overflow-x-auto px-4 sm:px-6 lg:px-10">
          {(
            [
              { id: "overview", label: "Overview" },
              { id: "orders", label: `Orders (${orders.length})` },
              { id: "institutional", label: `B2B Enquiries (${instEnquiries.length})` },
              { id: "messages", label: `Messages (${contactEnquiries.length})` },
              { id: "catalog", label: "Catalog & Bulletin" },
              { id: "integrations", label: "Integrations" },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`whitespace-nowrap border-b-2 py-3.5 text-[13px] font-medium transition-colors ${
                  active
                    ? "border-[#12100E] text-[#12100E]"
                    : "border-transparent text-[#575046] hover:text-[#12100E]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <section className="py-10 lg:py-14">
        <div className="mx-auto max-w-[1320px] px-4 sm:px-6 lg:px-10">
          {dataError && (
            <p role="alert" className="mb-6 border border-[#9A3A2E]/30 bg-[#9A3A2E]/8 p-4 text-[14px] text-[#9A3A2E]">
              {dataError}
            </p>
          )}

          {/* OVERVIEW */}
          {tab === "overview" && metrics && (
            <div className="space-y-10">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: "Total Orders", value: String(metrics.orders) },
                  { label: "Pending Orders", value: String(metrics.pendingOrders) },
                  { label: "Order Value (INR)", value: formatPriceINR(metrics.orderVolumeINR) },
                  { label: "B2B Enquiries", value: String(metrics.institutionalEnquiries) },
                  { label: "Concierge Messages", value: String(metrics.contactEnquiries) },
                  { label: "Active Subscribers", value: String(metrics.newsletterSubscribers) },
                ].map((stat) => (
                  <div key={stat.label} className="border border-[#12100E]/12 bg-[#FBF8F2] p-5">
                    <div className="text-[11px] font-medium tracking-[0.04em] text-[#8A6220]">
                      {stat.label}
                    </div>
                    <div className="mt-2 font-serif-display text-[28px] font-medium leading-none text-[#12100E] tabular-nums">
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6 lg:col-span-8">
                  <div className="flex items-center justify-between border-b border-[#12100E]/10 pb-3">
                    <h2 className="font-serif-display text-[24px] font-medium text-[#12100E]">
                      Recent Order Requests
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab("orders")}
                      className="text-[12px] font-medium text-[#8A6220] hover:underline"
                    >
                      Manage all →
                    </button>
                  </div>
                  {orders.length === 0 ? (
                    <p className="py-8 text-[14px] text-[#575046]">No order requests recorded yet.</p>
                  ) : (
                    <div className="divide-y divide-[#12100E]/10">
                      {orders.slice(0, 5).map((o) => (
                        <div key={o.referenceId} className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-[14px]">
                          <div>
                            <div className="font-medium text-[#12100E] tabular-nums">{o.referenceId}</div>
                            <div className="text-[12px] text-[#575046]">
                              {o.customer.name} · {o.items.length} line item{o.items.length === 1 ? "" : "s"}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="font-serif-display text-[18px] font-medium text-[#12100E] tabular-nums">
                              {formatPriceINR(o.totalINR)}
                            </div>
                            <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#8A6220]">
                              {o.status ?? "pending"}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border border-[#12100E]/12 bg-[#EDE5D4] p-6 lg:col-span-4">
                  <h2 className="font-serif-display text-[24px] font-medium text-[#12100E]">
                    Catalog Health
                  </h2>
                  <p className="mt-2 text-[14px] leading-[1.6] text-[#575046]">
                    <strong className="text-[#12100E] tabular-nums">{metrics.liveSkus}</strong> of{" "}
                    <strong className="text-[#12100E] tabular-nums">{metrics.catalogTotal}</strong>{" "}
                    core SKUs are currently active for storefront order requests.
                  </p>
                  <div className="mt-5 flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={() => setTab("catalog")}
                      className="h-10 bg-[#12100E] px-4 text-[13px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22]"
                    >
                      Manage Pricing &amp; Status
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate("#collections")}
                      className="h-10 border border-[#12100E]/25 px-4 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
                    >
                      Open Live Storefront
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ORDERS */}
          {tab === "orders" && (
            <div className="space-y-5">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <input
                  type="search"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Filter by reference, customer, email, or status..."
                  aria-label="Filter orders"
                  className="h-10 w-full max-w-md border border-[#12100E]/20 bg-[#FBF8F2] px-3.5 text-[14px] text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                />
                {orders.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadCsv(
                        "kyorp-orders.csv",
                        ["Reference", "Date", "Status", "Customer", "Email", "Phone", "TotalINR"],
                        orders.map((o) => [
                          o.referenceId,
                          o.createdAt,
                          o.status ?? "pending",
                          o.customer.name,
                          o.customer.email,
                          o.customer.phone,
                          o.totalINR,
                        ]),
                      )
                    }
                    className="inline-flex h-10 items-center gap-2 border border-[#12100E]/25 px-4 text-[13px] font-medium text-[#12100E] hover:border-[#12100E]"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Export CSV</span>
                  </button>
                )}
              </div>

              {filteredOrders.length === 0 ? (
                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-10 text-center text-[14px] text-[#575046]">
                  No matching order requests found.
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#12100E]/12 bg-[#FBF8F2]">
                  <table className="w-full min-w-[780px] border-collapse text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-[#12100E]/12 bg-[#EDE5D4] text-[12px] font-medium text-[#12100E]">
                        <th className="px-4 py-3">Reference</th>
                        <th className="px-4 py-3">Customer</th>
                        <th className="px-4 py-3">Items</th>
                        <th className="px-4 py-3">Total (INR)</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#12100E]/10">
                      {filteredOrders.map((o) => (
                        <tr key={o.referenceId} className="align-top">
                          <td className="px-4 py-3.5 tabular-nums">
                            <div className="font-medium text-[#12100E]">{o.referenceId}</div>
                            <div className="mt-0.5 text-[11px] text-[#575046]">
                              {new Date(o.createdAt).toLocaleDateString("en-IN")}
                            </div>
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="font-medium text-[#12100E]">{o.customer.name}</div>
                            <div className="text-[12px] text-[#575046]">{o.customer.email}</div>
                            <div className="text-[12px] text-[#575046]">{o.customer.phone}</div>
                          </td>
                          <td className="px-4 py-3.5 text-[#575046]">
                            {o.items.map((item) => (
                              <div key={item.sku}>
                                {item.quantity}× {item.name}{" "}
                                <span className="text-[11px] tabular-nums">({item.sku})</span>
                              </div>
                            ))}
                          </td>
                          <td className="px-4 py-3.5 font-serif-display text-[17px] font-medium text-[#12100E] tabular-nums">
                            {formatPriceINR(o.totalINR)}
                          </td>
                          <td className="px-4 py-3.5">
                            <select
                              aria-label={`Status for order ${o.referenceId}`}
                              value={o.status ?? "pending"}
                              onChange={(e) =>
                                handleOrderStatus(
                                  o.referenceId,
                                  e.target.value as NonNullable<OrderRequestPayload["status"]>,
                                )
                              }
                              className="h-9 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[12px] font-medium text-[#12100E] focus:border-[#B98A3E] focus:outline-none"
                            >
                              {ORDER_STATUS_OPTIONS.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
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
            <div className="overflow-x-auto border border-[#12100E]/12 bg-[#FBF8F2]">
              {instEnquiries.length === 0 ? (
                <p className="p-10 text-center text-[14px] text-[#575046]">
                  No institutional B2B enquiries yet.
                </p>
              ) : (
                <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#12100E]/12 bg-[#EDE5D4] text-[12px] font-medium text-[#12100E]">
                      <th className="px-4 py-3">Reference</th>
                      <th className="px-4 py-3">Organisation</th>
                      <th className="px-4 py-3">Contact</th>
                      <th className="px-4 py-3">Requirements</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#12100E]/10">
                    {instEnquiries.map((item) => (
                      <tr key={item.referenceId} className="align-top">
                        <td className="px-4 py-3.5 tabular-nums font-medium text-[#12100E]">
                          {item.referenceId}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="font-medium text-[#12100E]">{item.organisationName}</div>
                          <div className="text-[12px] capitalize text-[#8A6220]">
                            {item.organisationType.replace("_", " ")}
                          </div>
                          {item.monthlyVolume && (
                            <div className="text-[12px] text-[#575046]">Vol: {item.monthlyVolume}</div>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-[#575046]">
                          <div className="text-[#12100E]">{item.contactPerson}</div>
                          <div>{item.email}</div>
                          {item.phone && <div>{item.phone}</div>}
                        </td>
                        <td className="max-w-xs px-4 py-3.5 text-[#575046]">{item.requirements}</td>
                        <td className="px-4 py-3.5">
                          <select
                            aria-label={`Status for enquiry ${item.referenceId}`}
                            value={item.status ?? "new"}
                            onChange={(e) =>
                              handleInstStatus(
                                item.referenceId,
                                e.target.value as NonNullable<InstitutionalEnquiryPayload["status"]>,
                              )
                            }
                            className="h-9 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[12px] font-medium text-[#12100E]"
                          >
                            {INST_STATUS_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* CONTACT MESSAGES */}
          {tab === "messages" && (
            <div className="overflow-x-auto border border-[#12100E]/12 bg-[#FBF8F2]">
              {contactEnquiries.length === 0 ? (
                <p className="p-10 text-center text-[14px] text-[#575046]">
                  No concierge messages recorded yet.
                </p>
              ) : (
                <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-[#12100E]/12 bg-[#EDE5D4] text-[12px] font-medium text-[#12100E]">
                      <th className="px-4 py-3">Reference</th>
                      <th className="px-4 py-3">Sender</th>
                      <th className="px-4 py-3">Topic</th>
                      <th className="px-4 py-3">Message</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#12100E]/10">
                    {contactEnquiries.map((m) => (
                      <tr key={m.referenceId} className="align-top">
                        <td className="px-4 py-3.5 tabular-nums font-medium text-[#12100E]">
                          {m.referenceId}
                        </td>
                        <td className="px-4 py-3.5 text-[#575046]">
                          <div className="font-medium text-[#12100E]">{m.name}</div>
                          <div>{m.email}</div>
                          {m.phone && <div>{m.phone}</div>}
                        </td>
                        <td className="px-4 py-3.5 capitalize text-[#8A6220]">{m.topic}</td>
                        <td className="max-w-sm px-4 py-3.5 text-[#575046]">{m.message}</td>
                        <td className="px-4 py-3.5">
                          <select
                            aria-label={`Status for message ${m.referenceId}`}
                            value={m.status ?? "new"}
                            onChange={(e) =>
                              handleContactStatus(
                                m.referenceId,
                                e.target.value as NonNullable<ContactEnquiryPayload["status"]>,
                              )
                            }
                            className="h-9 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[12px] font-medium text-[#12100E]"
                          >
                            {CONTACT_STATUS_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* CATALOG & NEWSLETTER */}
          {tab === "catalog" && (
            <div className="space-y-10">
              {/* Product Pricing & Status Manager */}
              <div className="space-y-4">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
                  <div>
                    <h2 className="font-serif-display text-[26px] font-medium text-[#12100E]">
                      Live Catalog Pricing &amp; Status
                    </h2>
                    <p className="text-[13px] text-[#575046]">
                      Updates persist to{" "}
                      {integrations?.activeStorageBackend === "supabase" ? "Supabase PostgreSQL" : "SQLite"}{" "}
                      and immediately reflect on the storefront ({catalogTotal} matching SKUs).
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="search"
                      value={catalogQuery}
                      onChange={(e) => setCatalogQuery(e.target.value)}
                      placeholder="Search SKU or name..."
                      aria-label="Search catalog SKUs"
                      className="h-10 border border-[#12100E]/20 bg-[#FBF8F2] px-3 text-[13px] text-[#12100E]"
                    />
                    <select
                      aria-label="Filter catalog division"
                      value={catalogDivision}
                      onChange={(e) => setCatalogDivision(e.target.value)}
                      className="h-10 border border-[#12100E]/20 bg-[#FBF8F2] px-3 text-[13px] text-[#12100E]"
                    >
                      <option value="all">All 15 Divisions</option>
                      {divisions.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.num}. {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="overflow-x-auto border border-[#12100E]/12 bg-[#FBF8F2]">
                  <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-[#12100E]/12 bg-[#EDE5D4] text-[12px] font-medium text-[#12100E]">
                        <th className="px-4 py-3">SKU</th>
                        <th className="px-4 py-3">Formulation</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Price (INR)</th>
                        <th className="px-4 py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#12100E]/10">
                      {catalogRows.map((row) => (
                        <tr key={row.sku}>
                          <td className="px-4 py-3 font-medium tabular-nums text-[#12100E]">
                            {row.sku}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#12100E]">{row.name}</div>
                            <div className="text-[11px] text-[#575046]">{row.divisionName}</div>
                          </td>
                          <td className="px-4 py-3">
                            <select
                              aria-label={`Status for SKU ${row.sku}`}
                              value={statusDrafts[row.sku] ?? row.status}
                              onChange={(e) =>
                                setStatusDrafts((prev) => ({
                                  ...prev,
                                  [row.sku]: e.target.value as ProductStatus,
                                }))
                              }
                              className="h-9 border border-[#12100E]/20 bg-[#F6F1E7] px-2 text-[12px] text-[#12100E]"
                            >
                              <option value="live">live</option>
                              <option value="development">development</option>
                            </select>
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="number"
                              min={0}
                              max={100000}
                              step={1}
                              aria-label={`Price in INR for SKU ${row.sku}`}
                              value={priceDrafts[row.sku] ?? String(row.priceINR)}
                              onChange={(e) =>
                                setPriceDrafts((prev) => ({ ...prev, [row.sku]: e.target.value }))
                              }
                              className="h-9 w-28 border border-[#12100E]/20 bg-[#F6F1E7] px-2.5 text-[13px] tabular-nums text-[#12100E]"
                            />
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              disabled={savingSku === row.sku}
                              onClick={() => handleSaveProduct(row.sku)}
                              className="h-9 bg-[#12100E] px-4 text-[12px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22] disabled:opacity-60"
                            >
                              {savingSku === row.sku ? "Saving..." : "Save"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Newsletter Subscribers */}
              <div className="border-t border-[#12100E]/12 pt-8">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-serif-display text-[26px] font-medium text-[#12100E]">
                    Bulletin Subscribers ({subscribers.length})
                  </h2>
                  {subscribers.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadCsv(
                          "kyorp-subscribers.csv",
                          ["Email", "Status", "SubscribedAt"],
                          subscribers.map((s) => [s.email, s.status, s.createdAt]),
                        )
                      }
                      className="inline-flex h-10 items-center gap-2 border border-[#12100E]/25 px-4 text-[13px] font-medium text-[#12100E]"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      <span>Export CSV</span>
                    </button>
                  )}
                </div>
                {subscribers.length === 0 ? (
                  <p className="mt-4 text-[14px] text-[#575046]">No newsletter subscribers yet.</p>
                ) : (
                  <ul className="mt-4 divide-y divide-[#12100E]/10 border border-[#12100E]/12 bg-[#FBF8F2]">
                    {subscribers.map((s) => (
                      <li key={s.email} className="flex items-center justify-between px-4 py-3 text-[13px]">
                        <span className="font-medium text-[#12100E]">{s.email}</span>
                        <span className="text-[12px] text-[#575046]">
                          {new Date(s.createdAt).toLocaleDateString("en-IN")}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* INTEGRATIONS (PART 3 READINESS & OUTBOX) */}
          {tab === "integrations" && integrations && (
            <div className="space-y-6">
              <div>
                <h2 className="font-serif-display text-[26px] font-medium text-[#12100E]">
                  External Backend Integrations
                </h2>
                <p className="mt-1 text-[13px] text-[#575046]">
                  Live server readiness only — no secret credentials are ever exposed in the browser.
                  Active storage engine: <strong className="uppercase text-[#12100E]">{integrations.activeStorageBackend}</strong>.
                </p>
              </div>

              <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
                {/* Supabase PostgreSQL */}
                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-medium tracking-[0.06em] text-[#8A6220]">
                        Primary Database Target
                      </p>
                      <h3 className="mt-1 font-serif-display text-[22px] font-medium text-[#12100E]">
                        Supabase PostgreSQL
                      </h3>
                    </div>
                    <span
                      className={`text-[12px] font-medium ${
                        integrations.activeStorageBackend === "supabase" || integrations.supabase.configured
                          ? "text-[#1B2A22]"
                          : "text-[#8A6220]"
                      }`}
                    >
                      {integrations.activeStorageBackend === "supabase"
                        ? "Active Backend"
                        : integrations.supabase.configured
                          ? "Credentials Set (SQLite Active)"
                          : "Awaiting Credentials"}
                    </span>
                  </div>
                  <p className="mt-2.5 text-[13px] leading-[1.6] text-[#575046]">
                    SQL migrations 001–005 ready under <code>/supabase/migrations/</code> (14 tables, RLS on all tables, 15 divisions, 429 SKUs).
                  </p>
                  {integrations.supabase.fallbackReason && (
                    <p className="mt-2.5 border border-[#B98A3E]/40 bg-[#F6F1E7] px-3 py-2 text-[12px] text-[#8A6220]">
                      {integrations.supabase.fallbackReason}
                    </p>
                  )}
                  {supabaseReport && (
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#12100E]/10 pt-3 text-[12px] text-[#575046] tabular-nums">
                      <span>Divisions: <strong className="text-[#12100E]">{supabaseReport.checks.divisionsCount}</strong></span>
                      <span>SKUs: <strong className="text-[#12100E]">{supabaseReport.checks.productsTotal}</strong></span>
                      <span>Live: <strong className="text-[#12100E]">{supabaseReport.checks.productsLive}</strong></span>
                      <span>Dev: <strong className="text-[#12100E]">{supabaseReport.checks.productsDev}</strong></span>
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#12100E]/10 pt-3">
                    <button
                      type="button"
                      disabled={verifyingSupabase || !integrations.supabase.configured}
                      onClick={handleVerifySupabase}
                      className="h-9 bg-[#12100E] px-4 text-[12px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {verifyingSupabase ? "Verifying..." : "Verify Schema"}
                    </button>
                    <span className="text-[12px] text-[#575046]">
                      {integrations.supabase.configured
                        ? "Set STORAGE_BACKEND=supabase to activate live cutover."
                        : `Required: ${integrations.supabase.requiredEnvVars.join(", ")}`}
                    </span>
                  </div>
                </div>

                {/* Google Drive Media */}
                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-medium tracking-[0.06em] text-[#8A6220]">
                        Media Storage
                      </p>
                      <h3 className="mt-1 font-serif-display text-[22px] font-medium text-[#12100E]">
                        Google Drive
                      </h3>
                    </div>
                    <span
                      className={`text-[12px] font-medium ${
                        integrations.googleDrive.configured ? "text-[#1B2A22]" : "text-[#8A6220]"
                      }`}
                    >
                      {integrations.googleDrive.configured
                        ? "API Ready"
                        : integrations.googleDrive.rootFolderConfigured || integrations.googleDrive.tokenConfigured
                          ? "Partial Credentials"
                          : "Awaiting OAuth / Folder ID"}
                    </span>
                  </div>
                  {integrations.googleDrive.manifest ? (
                    <div className="mt-3 space-y-2">
                      <div className="grid grid-cols-2 gap-3 text-[13px] text-[#575046]">
                        <div>
                          <div className="font-medium text-[#12100E] tabular-nums">
                            {integrations.googleDrive.manifest.totalUniqueMediaFiles} files
                          </div>
                          <div className="text-[11px]">
                            {integrations.googleDrive.manifest.totalUniqueSizeMB} MB unique
                          </div>
                        </div>
                        <div>
                          <div className="font-medium text-[#12100E] tabular-nums">
                            {integrations.googleDrive.manifest.mappedImagesCount} mapped
                          </div>
                          <div className="text-[11px]">
                            {integrations.googleDrive.manifest.unmappedImagesCount} awaiting SKU
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#575046] tabular-nums">
                        <span>Uploaded: <strong className="text-[#12100E]">{integrations.googleDrive.uploadedCount ?? 0}</strong></span>
                        <span>Videos: <strong className="text-[#12100E]">{integrations.googleDrive.manifest.videosCount}</strong></span>
                        <span>Dupes: <strong className="text-[#12100E]">{integrations.googleDrive.manifest.duplicateFilesCount}</strong></span>
                        <span>Skipped: <strong className="text-[#12100E]">{integrations.googleDrive.manifest.skippedNonMediaCount}</strong></span>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2.5 text-[13px] text-[#575046]">Manifest not generated yet.</p>
                  )}
                  {driveReport && (
                    <p className="mt-2.5 border-t border-[#12100E]/10 pt-2.5 text-[12px] text-[#1B2A22]">
                      Verified folder: <strong>{driveReport.folderName}</strong> ({driveReport.subfolders.length} subfolders).
                    </p>
                  )}
                  <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-[#12100E]/10 pt-3">
                    <button
                      type="button"
                      disabled={verifyingDrive || !integrations.googleDrive.configured}
                      onClick={handleVerifyDrive}
                      className="h-9 bg-[#12100E] px-4 text-[12px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {verifyingDrive ? "Verifying..." : "Verify Drive"}
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleDriveUnmapped}
                      className="h-9 border border-[#12100E]/25 px-3.5 text-[12px] font-medium text-[#12100E] hover:border-[#12100E]"
                    >
                      {showDriveUnmapped
                        ? "Hide Unmapped"
                        : `Review Unmapped (${integrations.googleDrive.manifest?.unmappedImagesCount ?? 0})`}
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleDriveSeed}
                      className="text-[12px] font-medium text-[#8A6220] hover:underline"
                    >
                      {showDriveSeed ? "Hide Seed SQL" : "Seed SQL"}
                    </button>
                  </div>
                  <p className="mt-2.5 text-[12px] text-[#575046]">
                    {integrations.googleDrive.configured
                      ? "Run node backend/drive/bulkUpload.js --dry-run (or --execute) to upload batches."
                      : `Required: ${integrations.googleDrive.requiredEnvVars.join(", ")}`}
                  </p>
                  {showDriveUnmapped && driveReview && (
                    <div className="mt-3 space-y-2.5 border-t border-[#12100E]/10 pt-3">
                      <div className="flex flex-wrap gap-2 text-[11px]">
                        {(
                          [
                            { id: "all", label: `All (${driveReview.counts.total})` },
                            { id: "named", label: `Named (${driveReview.counts.named})` },
                            { id: "whatsapp", label: `WhatsApp (${driveReview.counts.whatsapp})` },
                            { id: "unknown", label: `Unknown (${driveReview.counts.unknown})` },
                            { id: "unmatched", label: `Unmatched (${driveReview.counts.unmatched})` },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            disabled={loadingDriveReview}
                            onClick={() => loadDriveUnmapped(f.id)}
                            className={`border px-2 py-1 font-medium ${
                              driveCategory === f.id
                                ? "border-[#12100E] bg-[#12100E] text-[#F6F1E7]"
                                : "border-[#12100E]/20 text-[#575046] hover:border-[#12100E]"
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                      {driveReview.suggestions.length > 0 && (
                        <div className="border border-[#B98A3E]/35 bg-[#F6F1E7] px-3 py-2 text-[11px] text-[#12100E]">
                          <strong>Exact SKU match suggestion:</strong>{" "}
                          {driveReview.suggestions.map((s) => `${s.fileName} → SKU ${s.sku} (${s.productName})`).join("; ")}
                        </div>
                      )}
                      <div className="max-h-48 overflow-y-auto border border-[#12100E]/10 bg-[#F6F1E7]/50 px-3 py-2">
                        <ul className="divide-y divide-[#12100E]/10 text-[11px]">
                          {driveReview.items.map((item) => (
                            <li key={item.relPath} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                              <span className="min-w-0 truncate font-medium text-[#12100E]" title={item.fileName}>
                                {item.fileName}
                              </span>
                              <span className="shrink-0 text-[#575046] tabular-nums">
                                {item.suggestedSku ? `Match: SKU ${item.suggestedSku}` : item.category}
                                {" · "}
                                {Math.round(item.sizeBytes / 1024)} KB
                              </span>
                            </li>
                          ))}
                        </ul>
                        {driveReview.total > driveReview.items.length && (
                          <p className="mt-1.5 text-[11px] text-[#575046]">
                            Showing first {driveReview.items.length} of {driveReview.total} files in this group.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                  {showDriveSeed && driveSeedPreview && (
                    <div className="mt-3 space-y-1.5 border-t border-[#12100E]/10 pt-3">
                      <div className="flex flex-wrap justify-between gap-2 text-[11px] text-[#575046] tabular-nums">
                        <span>Uploaded: <strong className="text-[#12100E]">{driveSeedPreview.uploadedCount}</strong> / {driveSeedPreview.totalInScope}</span>
                        <span>Pending: <strong className="text-[#12100E]">{driveSeedPreview.pendingCount}</strong> ({driveSeedPreview.pendingSizeMB} MB)</span>
                      </div>
                      <pre className="max-h-40 overflow-auto border border-[#12100E]/10 bg-[#12100E] p-3 text-[11px] text-[#EDE5D4]">
                        {driveSeedPreview.sql}
                      </pre>
                    </div>
                  )}
                </div>

                {/* Google Sheets Outbox */}
                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-medium tracking-[0.06em] text-[#8A6220]">
                        Operations Mirror
                      </p>
                      <h3 className="mt-1 font-serif-display text-[22px] font-medium text-[#12100E]">
                        Google Sheets &amp; Apps Script
                      </h3>
                    </div>
                    <span
                      className={`text-[12px] font-medium ${
                        integrations.googleSheets.configured ? "text-[#1B2A22]" : "text-[#8A6220]"
                      }`}
                    >
                      {integrations.googleSheets.configured ? "Webhook Ready" : "Awaiting Webhook URL"}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-5 text-[13px] text-[#575046] tabular-nums">
                    <span>Pending: <strong className="text-[#12100E]">{integrations.googleSheets.outbox.pending}</strong></span>
                    <span>Synced: <strong className="text-[#12100E]">{integrations.googleSheets.outbox.synced}</strong></span>
                    <span>Failed: <strong className="text-[#12100E]">{integrations.googleSheets.outbox.failed}</strong></span>
                  </div>
                  {integrations.googleSheets.configError && (
                    <p className="mt-2.5 border border-[#B98A3E]/40 bg-[#F6F1E7] px-3 py-2 text-[12px] text-[#8A6220]">
                      {integrations.googleSheets.configError}
                    </p>
                  )}
                  {sheetsReport && (
                    <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-[#12100E]/10 pt-3 text-[12px] text-[#575046] tabular-nums">
                      {Object.entries(sheetsReport.tabs).map(([tabName, rowCount]) => (
                        <span key={tabName}>
                          {tabName}:{" "}
                          <strong className={rowCount >= 0 ? "text-[#12100E]" : "text-[#9A3A2E]"}>
                            {rowCount >= 0 ? `${rowCount} rows` : "Missing"}
                          </strong>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-[#12100E]/10 pt-3">
                    <button
                      type="button"
                      disabled={verifyingSheets || !integrations.googleSheets.configured}
                      onClick={handleVerifySheets}
                      className="h-9 border border-[#12100E]/25 px-3.5 text-[12px] font-medium text-[#12100E] hover:border-[#12100E] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {verifyingSheets ? "Verifying..." : "Verify Webhook"}
                    </button>
                    <button
                      type="button"
                      disabled={syncingSheets || !integrations.googleSheets.configured}
                      onClick={handleSyncSheets}
                      className="h-9 bg-[#12100E] px-4 text-[12px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {syncingSheets ? "Syncing..." : "Sync Outbox Now"}
                    </button>
                    {sheetsOutbox.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowOutboxEvents((prev) => !prev)}
                        className="text-[12px] font-medium text-[#8A6220] hover:underline"
                      >
                        {showOutboxEvents ? "Hide Outbox" : `View Outbox (${sheetsOutbox.length})`}
                      </button>
                    )}
                  </div>
                  {!integrations.googleSheets.configured && (
                    <p className="mt-2.5 text-[12px] text-[#575046]">
                      Deploy <code>SheetsSyncWebhook.gs</code> (<code>SheetsSyncWebhook.txt</code>) &amp; set <code>GOOGLE_APPS_SCRIPT_WEBHOOK_URL</code> and <code>GOOGLE_APPS_SCRIPT_SHARED_SECRET</code>.
                    </p>
                  )}
                  {showOutboxEvents && sheetsOutbox.length > 0 && (
                    <div className="mt-3 max-h-56 overflow-y-auto border-t border-[#12100E]/10 pt-3">
                      <ul className="divide-y divide-[#12100E]/10 text-[12px]">
                        {sheetsOutbox.map((ev) => (
                          <li key={ev.eventId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                            <div className="min-w-0">
                              <div className="font-medium text-[#12100E] tabular-nums">
                                {ev.referenceId}{" "}
                                <span className="font-normal text-[#575046]">· {ev.entityType}</span>
                              </div>
                              <div className="text-[11px] text-[#575046] tabular-nums">
                                Status: <strong className="text-[#12100E]">{ev.status}</strong> · Attempts: {ev.attempts}/{ev.maxAttempts}
                              </div>
                              {ev.lastError && (
                                <div className="truncate text-[11px] text-[#9A3A2E]" title={ev.lastError}>
                                  {ev.lastError}
                                </div>
                              )}
                            </div>
                            {ev.status === "failed" && (
                              <button
                                type="button"
                                disabled={!integrations.googleSheets.configured || replayingEventId === ev.eventId}
                                onClick={() => handleReplaySheetsEvent(ev.eventId)}
                                className="h-7 border border-[#12100E]/25 px-2.5 text-[11px] font-medium text-[#12100E] hover:border-[#12100E] disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {replayingEventId === ev.eventId ? "Replaying..." : "Replay"}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* WhatsApp Business Cloud API */}
                <div className="border border-[#12100E]/12 bg-[#FBF8F2] p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-medium tracking-[0.06em] text-[#8A6220]">
                        Messaging Alerts
                      </p>
                      <h3 className="mt-1 font-serif-display text-[22px] font-medium text-[#12100E]">
                        WhatsApp Business Cloud API
                      </h3>
                    </div>
                    <span
                      className={`text-[12px] font-medium ${
                        integrations.whatsapp.configured ? "text-[#1B2A22]" : "text-[#8A6220]"
                      }`}
                    >
                      {integrations.whatsapp.configured
                        ? "API Ready"
                        : integrations.whatsapp.accessTokenConfigured ||
                            integrations.whatsapp.phoneNumberIdConfigured ||
                            integrations.whatsapp.webhookVerifyConfigured ||
                            integrations.whatsapp.webhookSecretConfigured ||
                            integrations.whatsapp.adminNotifyConfigured
                          ? "Partial Credentials"
                          : "Awaiting Meta Credentials"}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-[#575046] tabular-nums">
                    <span>Queued: <strong className="text-[#12100E]">{integrations.whatsapp.notifications.queued}</strong></span>
                    <span>Sent: <strong className="text-[#12100E]">{integrations.whatsapp.notifications.sent}</strong></span>
                    <span>Delivered: <strong className="text-[#12100E]">{integrations.whatsapp.notifications.delivered}</strong></span>
                    <span>Read: <strong className="text-[#12100E]">{integrations.whatsapp.notifications.read}</strong></span>
                    <span>Failed: <strong className="text-[#12100E]">{integrations.whatsapp.notifications.failed}</strong></span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#575046]">
                    <span>
                      Admin alerts:{" "}
                      <strong className="text-[#12100E]">
                        {integrations.whatsapp.adminNotifyConfigured ? "Ready" : "Missing number"}
                      </strong>
                    </span>
                    <span>
                      Webhook:{" "}
                      <strong className="text-[#12100E]">
                        {integrations.whatsapp.webhookConfigured ? "Configured" : "Not configured"}
                      </strong>
                    </span>
                    <span>
                      Callback: <code>/api/webhooks/whatsapp</code>
                    </span>
                  </div>
                  {whatsAppReport && (
                    <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-[#12100E]/10 pt-3 text-[12px] text-[#575046] tabular-nums">
                      <span>Name: <strong className="text-[#12100E]">{whatsAppReport.verifiedName ?? "—"}</strong></span>
                      <span>Phone: <strong className="text-[#12100E]">{whatsAppReport.displayPhoneNumber ?? "—"}</strong></span>
                      <span>Quality: <strong className="text-[#12100E]">{whatsAppReport.qualityRating ?? "—"}</strong></span>
                      <span>Graph API: <strong className="text-[#12100E]">{whatsAppReport.apiVersion}</strong></span>
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-[#12100E]/10 pt-3">
                    <button
                      type="button"
                      disabled={verifyingWhatsApp || !integrations.whatsapp.configured}
                      onClick={handleVerifyWhatsApp}
                      className="h-9 bg-[#12100E] px-4 text-[12px] font-medium text-[#F6F1E7] hover:bg-[#1B2A22] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {verifyingWhatsApp ? "Verifying..." : "Verify API"}
                    </button>
                    <button
                      type="button"
                      disabled={
                        sendingWhatsAppTest ||
                        !integrations.whatsapp.configured ||
                        !integrations.whatsapp.adminNotifyConfigured
                      }
                      onClick={handleSendWhatsAppTest}
                      className="h-9 border border-[#12100E]/25 px-3.5 text-[12px] font-medium text-[#12100E] hover:border-[#12100E] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {sendingWhatsAppTest ? "Sending..." : "Send Test"}
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleWhatsAppTemplates}
                      className="text-[12px] font-medium text-[#8A6220] hover:underline"
                    >
                      {showWhatsAppTemplates
                        ? "Hide Templates"
                        : `Templates (${integrations.whatsapp.templateCount ?? 5})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNotifications((prev) => !prev)}
                      className="text-[12px] font-medium text-[#8A6220] hover:underline"
                    >
                      {showNotifications
                        ? "Hide Log"
                        : `Notifications (${notificationsList.length})`}
                    </button>
                  </div>
                  {!integrations.whatsapp.configured && (
                    <p className="mt-2.5 text-[12px] text-[#575046]">
                      Set <code>WHATSAPP_ACCESS_TOKEN</code>, <code>WHATSAPP_PHONE_NUMBER_ID</code>,{" "}
                      <code>WHATSAPP_APP_SECRET</code>, <code>WHATSAPP_WEBHOOK_VERIFY_TOKEN</code>, and{" "}
                      <code>WHATSAPP_ADMIN_NOTIFY_NUMBER</code> on the server.
                    </p>
                  )}
                  {showWhatsAppTemplates && whatsAppTemplates.length > 0 && (
                    <div className="mt-3 max-h-56 overflow-y-auto border-t border-[#12100E]/10 pt-3">
                      <p className="mb-2 text-[11px] text-[#575046]">
                        Submit all 5 <strong>UTILITY</strong> templates (<code>en_US</code>) in Meta WhatsApp Manager:
                      </p>
                      <ul className="divide-y divide-[#12100E]/10 text-[11px]">
                        {whatsAppTemplates.map((tpl) => (
                          <li key={tpl.name} className="space-y-1 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <code className="font-medium text-[#12100E]">{tpl.name}</code>
                              <span className="text-[#8A6220]">
                                {tpl.category} · {tpl.recipientRole.replaceAll("_", " ")}
                              </span>
                            </div>
                            <p className="leading-[1.5] text-[#575046]">{tpl.submissionBody}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {showNotifications && (
                    <div className="mt-3 max-h-56 overflow-y-auto border-t border-[#12100E]/10 pt-3">
                      {notificationsList.length === 0 ? (
                        <p className="text-[12px] text-[#575046]">
                          No notification attempts recorded yet. Order, enquiry, and status alerts appear here honestly as queued or sent.
                        </p>
                      ) : (
                        <ul className="divide-y divide-[#12100E]/10 text-[12px]">
                          {notificationsList.map((n) => (
                            <li key={n.id} className="space-y-0.5 py-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-[#12100E] tabular-nums">
                                  {n.referenceId ?? n.eventType}{" "}
                                  <span className="font-normal text-[#575046]">· {n.templateName}</span>
                                </span>
                                <span className="text-[11px] font-medium uppercase text-[#8A6220]">
                                  {n.status}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#575046] tabular-nums">
                                To: {n.recipient} · Attempts: {n.attempts}
                                {n.providerMessageId ? ` · ID: ${n.providerMessageId}` : ""}
                              </div>
                              {n.lastError && (
                                <div className="truncate text-[11px] text-[#9A3A2E]" title={n.lastError}>
                                  {n.lastError}
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
