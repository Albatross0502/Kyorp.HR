import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import type {
  AuthSession,
  ContactEnquiryPayload,
  InstitutionalEnquiryPayload,
  OrderItemPayload,
  OrderRequestPayload,
  ProductStatus,
  WaitlistRequestPayload,
} from "../types";
import { appsScriptClient, type AppsScriptPingResult } from "./appsScriptClient";
import { catalogService } from "./catalogService";
import {
  FIREBASE_META,
  OperationType,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isBootstrapAdminEmail,
} from "./firebase";
import {
  BLUEPRINT_LIMITS,
  MAX_PRODUCT_IMAGES,
  buildOrderSheetsPayload,
  buildOrderTrackingKey,
  clampString,
  extractDispatchHint,
  generateEventId,
  getFriendlyFirestoreMessage,
  isValidAppsScriptUrl,
  normalizeProductImageUrl,
  normalizeReelVideoUrl,
  normalizeTrackingUrl,
  type ComputedOrderDraft,
} from "./firebaseLogic";

export interface AdminOverviewMetrics {
  readonly orders: number;
  readonly pendingOrders: number;
  readonly orderVolumeINR: number;
  readonly institutionalEnquiries: number;
  readonly contactEnquiries: number;
  readonly newsletterSubscribers: number;
  readonly catalogTotal: number;
  readonly liveSkus: number;
}

export interface AdminSubscriber {
  readonly id: string;
  readonly referenceId: string;
  readonly email: string;
  readonly createdAt: string;
  readonly status: "active" | "unsubscribed";
}

export interface AdminProductRow {
  readonly id: string;
  readonly sku: string;
  readonly skuNum: number;
  readonly name: string;
  readonly formulation: string;
  readonly divisionId: string;
  readonly divisionName: string;
  readonly type: string;
  readonly status: ProductStatus;
  readonly priceINR: number;
  readonly images: readonly string[];
  readonly hasCustomImages: boolean;
}

export interface SheetsOutboxEvent {
  readonly eventId: string;
  readonly entityType: "order" | "order_status" | "institutional" | "contact" | "newsletter";
  readonly referenceId: string;
  readonly status: "pending" | "synced" | "failed";
  readonly attempts: number;
  readonly outcome: string | null;
  readonly lastError: string | null;
  readonly payload: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface IntegrationSettings {
  readonly appsScriptWebhookUrl: string;
  readonly workbookLabel: string;
  readonly driveFolderUrl: string;
  readonly whatsappAlertsEnabled: boolean;
  readonly lastVerifiedAt?: string;
}

export interface ActivityLogEntry {
  readonly id: string;
  readonly actorEmail: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly summary: string;
  readonly createdAt: string;
}

function tsToIso(value: unknown): string {
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as { toDate: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

function requireSignedInAdmin(): User {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error("Please sign in with your verified admin Google account.");
  }
  return user;
}

async function checkIsAdminUser(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (isBootstrapAdminEmail(user.email)) return true;
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, "admins", user.uid));
    return snap.exists();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.GET, path);
    } catch {
      return false;
    }
    return false;
  }
}

export const authService = {
  getFirebaseMeta() {
    return FIREBASE_META;
  },

  subscribe(callback: (state: { ready: boolean; session: AuthSession; authorized: boolean }) => void): () => void {
    return onAuthStateChanged(auth, async (user) => {
      if (!user) {
        callback({
          ready: true,
          authorized: false,
          session: {
            authenticated: false,
            user: null,
            phaseNote: "Firebase Google Auth",
          },
        });
        return;
      }
      const authorized = await checkIsAdminUser(user);
      callback({
        ready: true,
        authorized,
        session: {
          authenticated: authorized,
          user: authorized && user.email ? { email: user.email, role: "admin" } : null,
          phaseNote: authorized
            ? "Signed in with Firebase Google Auth."
            : "Account not authorized for admin access.",
        },
      });
    });
  },

  async signInWithGoogle(): Promise<{ authorized: boolean; email: string | null }> {
    const result = await signInWithPopup(auth, googleProvider);
    const user = result.user;
    const authorized = await checkIsAdminUser(user);
    if (!authorized) {
      await signOut(auth);
      throw new Error(
        `The Google account ${user.email ?? "(unknown)"} is not authorized for KYORP Admin access.`,
      );
    }
    return { authorized: true, email: user.email };
  },

  async logout(): Promise<void> {
    await signOut(auth);
  },
};

export const adminService = {
  async writeAuditLog(action: string, entityType: string, entityId: string, summary: string): Promise<void> {
    const user = requireSignedInAdmin();
    const logId = generateEventId("log");
    const path = `activityLogs/${logId}`;
    try {
      await setDoc(doc(db, "activityLogs", logId), {
        actorUid: user.uid,
        actorEmail: user.email ?? "admin@kyorp.in",
        action: action.slice(0, 80),
        entityType: entityType.slice(0, 40),
        entityId: entityId.slice(0, 128),
        summary: summary.slice(0, 240),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, path);
      } catch {
        // Non-blocking audit log error
      }
    }
  },

  computeOverview(
    orders: readonly OrderRequestPayload[],
    instEnquiries: readonly InstitutionalEnquiryPayload[],
    contactEnquiries: readonly ContactEnquiryPayload[],
    subscribers: readonly AdminSubscriber[],
  ): AdminOverviewMetrics {
    const products = catalogService.getAllProducts();
    return {
      orders: orders.length,
      pendingOrders: orders.filter((o) => o.status === "pending").length,
      orderVolumeINR: orders
        .filter((o) => o.status !== "cancelled")
        .reduce((sum, o) => sum + o.totalINR, 0),
      institutionalEnquiries: instEnquiries.length,
      contactEnquiries: contactEnquiries.length,
      newsletterSubscribers: subscribers.filter((s) => s.status === "active").length,
      catalogTotal: products.length,
      liveSkus: products.filter((p) => p.status === "live").length,
    };
  },

  async getOrders(limitCount = 100): Promise<OrderRequestPayload[]> {
    requireSignedInAdmin();
    const path = "orders";
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy("createdAt", "desc"), limit(Math.min(100, limitCount))),
      );
      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          referenceId: String(d.referenceId),
          createdAt: tsToIso(d.createdAt),
          updatedAt: tsToIso(d.updatedAt),
          status: (d.status as OrderRequestPayload["status"]) ?? "pending",
          submissionMode: "server_saved",
          currencyPreference: (d.currencyPreference as OrderRequestPayload["currencyPreference"]) ?? "INR",
          billingCurrency: "INR",
          customer: {
            name: String(d.customerName ?? ""),
            email: String(d.customerEmail ?? ""),
            phone: String(d.customerPhone ?? ""),
            address: String(d.shippingAddress ?? ""),
            ...(typeof d.customerNotes === "string" ? { notes: d.customerNotes } : {}),
          },
          items: Array.isArray(d.items) ? (d.items as OrderItemPayload[]) : [],
          subtotalINR: Number(d.subtotalINR ?? 0),
          shippingINR: Number(d.shippingINR ?? 0),
          totalINR: Number(d.totalINR ?? 0),
          ...(typeof d.courierName === "string" && d.courierName ? { courierName: d.courierName } : {}),
          ...(typeof d.trackingNumber === "string" && d.trackingNumber
            ? { trackingNumber: d.trackingNumber }
            : {}),
          ...(typeof d.trackingUrl === "string" && d.trackingUrl ? { trackingUrl: d.trackingUrl } : {}),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async updateOrderStatus(
    order: OrderRequestPayload,
    status: NonNullable<OrderRequestPayload["status"]>,
  ): Promise<void> {
    requireSignedInAdmin();
    const lookupKey = await buildOrderTrackingKey(order.referenceId, order.customer.email);
    const eventId = generateEventId("order_status");
    const path = `orders/${order.referenceId}`;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "orders", order.referenceId), {
        status,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, "orderTracking", lookupKey), {
        status,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, "sheetsOutbox", eventId), {
        eventId,
        entityType: "order_status",
        referenceId: order.referenceId,
        status: "pending",
        attempts: 0,
        payload: { status },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      void this.writeAuditLog(
        "order_status_updated",
        "order",
        order.referenceId,
        `Updated status to ${status}`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async updateOrderTracking(
    order: OrderRequestPayload,
    input: { courierName: string; trackingNumber: string; trackingUrl: string },
  ): Promise<{ courierName: string; trackingNumber: string; trackingUrl: string }> {
    requireSignedInAdmin();
    const courierName = clampString(input.courierName, BLUEPRINT_LIMITS.courierMax);
    const trackingNumber = clampString(input.trackingNumber, BLUEPRINT_LIMITS.trackingNumberMax);
    const trackingUrl = normalizeTrackingUrl(input.trackingUrl);
    const lookupKey = await buildOrderTrackingKey(order.referenceId, order.customer.email);
    const path = `orders/${order.referenceId}`;
    const patch = {
      courierName,
      trackingNumber,
      trackingUrl,
      updatedAt: serverTimestamp(),
    };
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "orders", order.referenceId), patch);
      batch.update(doc(db, "orderTracking", lookupKey), patch);
      await batch.commit();
      void this.writeAuditLog(
        "order_tracking_updated",
        "order",
        order.referenceId,
        courierName || trackingNumber
          ? `Tracking: ${[courierName, trackingNumber].filter(Boolean).join(" · ")}`
          : "Cleared courier tracking details",
      );
      return { courierName, trackingNumber, trackingUrl };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async getWaitlistRequests(): Promise<WaitlistRequestPayload[]> {
    requireSignedInAdmin();
    const path = "waitlistRequests";
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy("createdAt", "desc"), limit(200)),
      );
      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          referenceId: String(d.referenceId ?? docSnap.id),
          sku: String(d.sku ?? ""),
          productName: String(d.productName ?? ""),
          email: String(d.email ?? ""),
          ...(typeof d.phone === "string" && d.phone ? { phone: d.phone } : {}),
          status: (d.status as "new" | "notified") ?? "new",
          createdAt: tsToIso(d.createdAt),
          updatedAt: tsToIso(d.updatedAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async updateWaitlistStatus(
    referenceId: string,
    status: "new" | "notified",
  ): Promise<void> {
    requireSignedInAdmin();
    const path = `waitlistRequests/${referenceId}`;
    try {
      await updateDoc(doc(db, "waitlistRequests", referenceId), {
        status,
        updatedAt: serverTimestamp(),
      });
      void this.writeAuditLog(
        "waitlist_status_updated",
        "waitlist",
        referenceId,
        `Updated waitlist status to ${status}`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async getInstitutionalEnquiries(): Promise<InstitutionalEnquiryPayload[]> {
    requireSignedInAdmin();
    const path = "enquiries";
    try {
      const snap = await getDocs(
        query(
          collection(db, path),
          where("kind", "==", "institutional"),
          orderBy("createdAt", "desc"),
          limit(100),
        ),
      );
      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          referenceId: String(d.referenceId),
          createdAt: tsToIso(d.createdAt),
          updatedAt: tsToIso(d.updatedAt),
          status: (d.status as InstitutionalEnquiryPayload["status"]) ?? "new",
          submissionMode: "server_saved",
          organisationName: String(d.organisationName ?? ""),
          organisationType:
            (d.organisationType as InstitutionalEnquiryPayload["organisationType"]) ?? "hospitality",
          contactPerson: String(d.contactName ?? ""),
          email: String(d.email ?? ""),
          phone: String(d.phone ?? ""),
          monthlyVolume: String(d.monthlyVolume ?? ""),
          requirements: String(d.message ?? ""),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async updateInstitutionalStatus(
    referenceId: string,
    status: NonNullable<InstitutionalEnquiryPayload["status"]>,
  ): Promise<void> {
    requireSignedInAdmin();
    const path = `enquiries/${referenceId}`;
    try {
      await updateDoc(doc(db, "enquiries", referenceId), {
        status,
        updatedAt: serverTimestamp(),
      });
      void this.writeAuditLog(
        "institutional_status_updated",
        "enquiry",
        referenceId,
        `Updated institutional status to ${status}`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async getContactEnquiries(): Promise<ContactEnquiryPayload[]> {
    requireSignedInAdmin();
    const path = "enquiries";
    try {
      const snap = await getDocs(
        query(
          collection(db, path),
          where("kind", "==", "contact"),
          orderBy("createdAt", "desc"),
          limit(100),
        ),
      );
      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          referenceId: String(d.referenceId),
          createdAt: tsToIso(d.createdAt),
          updatedAt: tsToIso(d.updatedAt),
          status: (d.status as ContactEnquiryPayload["status"]) ?? "new",
          submissionMode: "server_saved",
          name: String(d.contactName ?? ""),
          email: String(d.email ?? ""),
          phone: String(d.phone ?? ""),
          topic: (d.topic as ContactEnquiryPayload["topic"]) ?? "general",
          message: String(d.message ?? ""),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async updateContactStatus(
    referenceId: string,
    status: NonNullable<ContactEnquiryPayload["status"]>,
  ): Promise<void> {
    requireSignedInAdmin();
    const path = `enquiries/${referenceId}`;
    try {
      await updateDoc(doc(db, "enquiries", referenceId), {
        status,
        updatedAt: serverTimestamp(),
      });
      void this.writeAuditLog(
        "contact_status_updated",
        "enquiry",
        referenceId,
        `Updated contact status to ${status}`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  },

  async getSubscribers(): Promise<AdminSubscriber[]> {
    requireSignedInAdmin();
    const path = "newsletterSubscribers";
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy("createdAt", "desc"), limit(150)),
      );
      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          referenceId: String(d.referenceId ?? ""),
          email: String(d.email ?? ""),
          createdAt: tsToIso(d.createdAt),
          status: (d.status as "active" | "unsubscribed") ?? "active",
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  getProducts(params: {
    q?: string;
    division?: string;
    photoFilter?: "all" | "missing" | "custom";
    limit?: number;
    offset?: number;
  }): {
    total: number;
    products: AdminProductRow[];
  } {
    const qLower = (params.q ?? "").trim().toLowerCase();
    const division = params.division ?? "all";
    const photoFilter = params.photoFilter ?? "all";
    const filtered = catalogService
      .getAllProducts()
      .filter((p) => (division === "all" ? true : p.divisionId === division))
      .filter((p) => {
        if (photoFilter === "missing") return p.images.length === 0;
        if (photoFilter === "custom") return catalogService.hasCustomImages(p.sku);
        return true;
      })
      .filter((p) => {
        if (!qLower) return true;
        return (
          p.sku.toLowerCase().includes(qLower) ||
          p.name.toLowerCase().includes(qLower) ||
          p.divisionName.toLowerCase().includes(qLower) ||
          p.type.toLowerCase().includes(qLower)
        );
      });
    const offset = params.offset ?? 0;
    const lim = params.limit ?? 30;
    return {
      total: filtered.length,
      products: filtered.slice(offset, offset + lim).map((p) => ({
        id: p.id,
        sku: p.sku,
        skuNum: p.skuNum,
        name: p.name,
        formulation: p.formulation,
        divisionId: p.divisionId,
        divisionName: p.divisionName,
        type: p.type,
        status: p.status,
        priceINR: p.priceINR,
        images: p.images,
        hasCustomImages: catalogService.hasCustomImages(p.sku),
      })),
    };
  },

  async updateProduct(
    sku: string,
    patch: { priceINR: number; status: ProductStatus },
  ): Promise<void> {
    const user = requireSignedInAdmin();
    const padded = sku.padStart(3, "0");
    const priceINR = Math.round(patch.priceINR);
    if (!Number.isInteger(priceINR) || priceINR < 0 || priceINR > 1000000) {
      throw new Error("Price must be a whole number between 0 and 1,000,000 INR.");
    }
    if (patch.status === "live" && priceINR <= 0) {
      throw new Error("Live SKUs must have a price greater than ₹0.");
    }
    const path = `catalogOverrides/${padded}`;
    try {
      await setDoc(
        doc(db, "catalogOverrides", padded),
        {
          sku: padded,
          priceINR,
          status: patch.status,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      catalogService.applySingleOverride(padded, patch.status, priceINR);
      void this.writeAuditLog(
        "product_updated",
        "catalog",
        padded,
        `Set SKU ${padded} to ${patch.status} at ₹${priceINR}`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async updateProductImages(
    sku: string,
    imageUrls: readonly string[] | null,
    currentState: { priceINR: number; status: ProductStatus },
  ): Promise<string[] | null> {
    const user = requireSignedInAdmin();
    const padded = sku.padStart(3, "0");
    const priceINR = Math.round(currentState.priceINR);
    if (!Number.isInteger(priceINR) || priceINR < 0 || priceINR > 1000000) {
      throw new Error("Price must be a whole number between 0 and 1,000,000 INR.");
    }
    if (currentState.status === "live" && priceINR <= 0) {
      throw new Error("Live SKUs must have a price greater than ₹0 before saving photos.");
    }

    const path = `catalogOverrides/${padded}`;
    const docRef = doc(db, "catalogOverrides", padded);

    try {
      if (imageUrls === null) {
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          await updateDoc(docRef, {
            priceINR,
            status: currentState.status,
            imageUrls: deleteField(),
            updatedBy: user.uid,
            updatedAt: serverTimestamp(),
          });
        }
        catalogService.applySingleOverride(padded, currentState.status, priceINR, null);
        void this.writeAuditLog(
          "product_images_reset",
          "catalog",
          padded,
          `Reset photos for SKU ${padded} to defaults`,
        );
        return null;
      }

      if (imageUrls.length > MAX_PRODUCT_IMAGES) {
        throw new Error(`Each product supports up to ${MAX_PRODUCT_IMAGES} photos.`);
      }
      const cleaned = imageUrls.map((u) => normalizeProductImageUrl(u));

      await setDoc(
        docRef,
        {
          sku: padded,
          priceINR,
          status: currentState.status,
          imageUrls: cleaned,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      catalogService.applySingleOverride(padded, currentState.status, priceINR, cleaned);
      void this.writeAuditLog(
        "product_images_updated",
        "catalog",
        padded,
        `Saved ${cleaned.length} photo(s) for SKU ${padded}`,
      );
      return cleaned;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async getIntegrationSettings(): Promise<IntegrationSettings> {
    requireSignedInAdmin();
    const path = "settings/integrations";
    try {
      const snap = await getDoc(doc(db, "settings", "integrations"));
      const defaultDriveUrl =
        "https://drive.google.com/drive/folders/1ijnRILWst3_sOYrZ30Ezxm4CdL1InBIg?usp=drive_link";
      if (!snap.exists()) {
        return {
          appsScriptWebhookUrl:
            "https://script.google.com/macros/s/AKfycbx0SRc26MpOJJHE6YFAmj0CUqJtvWPbxoCTc91R0ltN5_X4RBZRAepGB9GJjyJn7qBF/exec",
          workbookLabel: "KYORP Operations Sheet",
          driveFolderUrl: defaultDriveUrl,
          whatsappAlertsEnabled: false,
        };
      }
      const d = snap.data();
      return {
        appsScriptWebhookUrl: String(d.appsScriptWebhookUrl ?? ""),
        workbookLabel: String(d.workbookLabel ?? "KYORP Operations Sheet"),
        driveFolderUrl: String(d.driveFolderUrl || defaultDriveUrl),
        whatsappAlertsEnabled: Boolean(d.whatsappAlertsEnabled),
        lastVerifiedAt: typeof d.lastVerifiedAt === "string" ? d.lastVerifiedAt : undefined,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  },

  async saveIntegrationSettings(settings: IntegrationSettings): Promise<void> {
    const user = requireSignedInAdmin();
    const url = settings.appsScriptWebhookUrl.trim();
    if (url && !isValidAppsScriptUrl(url)) {
      throw new Error("Google Apps Script URL must start with https://script.google.com/ and end in /exec.");
    }
    const driveUrl = settings.driveFolderUrl.trim();
    if (driveUrl && !driveUrl.startsWith("https://")) {
      throw new Error("Google Drive folder link must start with https://.");
    }
    const path = "settings/integrations";
    try {
      await setDoc(doc(db, "settings", "integrations"), {
        appsScriptWebhookUrl: url.slice(0, 300),
        workbookLabel: settings.workbookLabel.trim().slice(0, 120),
        driveFolderUrl: driveUrl.slice(0, 300),
        whatsappAlertsEnabled: Boolean(settings.whatsappAlertsEnabled),
        ...(settings.lastVerifiedAt ? { lastVerifiedAt: settings.lastVerifiedAt.slice(0, 64) } : {}),
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      void this.writeAuditLog(
        "integrations_saved",
        "settings",
        "integrations",
        "Updated Apps Script / Drive settings",
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async getSheetsOutbox(limitCount = 50): Promise<SheetsOutboxEvent[]> {
    requireSignedInAdmin();
    const path = "sheetsOutbox";
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy("createdAt", "desc"), limit(Math.min(100, limitCount))),
      );
      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          eventId: String(d.eventId ?? docSnap.id),
          entityType: d.entityType as SheetsOutboxEvent["entityType"],
          referenceId: String(d.referenceId ?? ""),
          status: (d.status as SheetsOutboxEvent["status"]) ?? "pending",
          attempts: Number(d.attempts ?? 0),
          outcome: typeof d.outcome === "string" ? d.outcome : null,
          lastError: typeof d.lastError === "string" ? d.lastError : null,
          payload: (d.payload as Record<string, unknown>) ?? {},
          createdAt: tsToIso(d.createdAt),
          updatedAt: tsToIso(d.updatedAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async verifySheetsWebhook(settings: IntegrationSettings): Promise<AppsScriptPingResult> {
    const report = await appsScriptClient.ping(settings.appsScriptWebhookUrl);
    await this.saveIntegrationSettings({
      ...settings,
      lastVerifiedAt: report.checkedAt,
    });
    return report;
  },

  async ensureOrderRowInSheet(webhookUrl: string, referenceId: string): Promise<void> {
    const snap = await getDoc(doc(db, "orders", referenceId));
    if (!snap.exists()) {
      throw new Error(`Order ${referenceId} is no longer in Firestore.`);
    }
    const d = snap.data();
    const shippingAddress = String(d.shippingAddress ?? "");
    const draft: ComputedOrderDraft = {
      referenceId: String(d.referenceId ?? referenceId),
      currencyPreference: (d.currencyPreference as OrderRequestPayload["currencyPreference"]) ?? "INR",
      billingCurrency: "INR",
      customerName: String(d.customerName ?? ""),
      customerEmail: String(d.customerEmail ?? ""),
      customerPhone: String(d.customerPhone ?? ""),
      shippingAddress,
      ...(typeof d.customerNotes === "string" && d.customerNotes ? { customerNotes: d.customerNotes } : {}),
      dispatchHint: extractDispatchHint(shippingAddress),
      items: Array.isArray(d.items) ? (d.items as OrderItemPayload[]) : [],
      subtotalINR: Number(d.subtotalINR ?? 0),
      shippingINR: Number(d.shippingINR ?? 0),
      totalINR: Number(d.totalINR ?? 0),
    };
    const sheetsPayload = buildOrderSheetsPayload(draft, tsToIso(d.createdAt));
    await appsScriptClient.pushOutboxEvent(webhookUrl, {
      eventId: generateEventId("order_heal"),
      entityType: "order",
      referenceId: draft.referenceId,
      payload: sheetsPayload,
    });
  },

  async pushWithOrderSelfHeal(webhookUrl: string, evt: SheetsOutboxEvent) {
    try {
      return await appsScriptClient.pushOutboxEvent(webhookUrl, {
        eventId: evt.eventId,
        entityType: evt.entityType,
        referenceId: evt.referenceId,
        payload: evt.payload,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (evt.entityType === "order_status" && msg.includes("Order reference not found")) {
        await this.ensureOrderRowInSheet(webhookUrl, evt.referenceId);
        return appsScriptClient.pushOutboxEvent(webhookUrl, {
          eventId: evt.eventId,
          entityType: evt.entityType,
          referenceId: evt.referenceId,
          payload: evt.payload,
        });
      }
      throw err;
    }
  },

  async syncPendingOutbox(
    webhookUrl: string,
    events: readonly SheetsOutboxEvent[],
    options: { includeFailed?: boolean } = {},
  ): Promise<{ processed: number; synced: number; failed: number }> {
    requireSignedInAdmin();
    const includeFailed = options.includeFailed ?? true;
    const pending = events
      .filter((e) => (includeFailed ? e.status === "pending" || e.status === "failed" : e.status === "pending"))
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    let synced = 0;
    let failed = 0;

    for (const evt of pending) {
      try {
        const res = await this.pushWithOrderSelfHeal(webhookUrl, evt);
        await updateDoc(doc(db, "sheetsOutbox", evt.eventId), {
          status: "synced",
          attempts: Math.min(50, evt.attempts + 1),
          outcome: String(res.outcome ?? res.status ?? "synced").slice(0, 64),
          lastError: "",
          updatedAt: serverTimestamp(),
        });
        synced += 1;
      } catch (err) {
        const msg = getFriendlyFirestoreMessage(err, "Sync failed").slice(0, 400);
        await updateDoc(doc(db, "sheetsOutbox", evt.eventId), {
          status: "failed",
          attempts: Math.min(50, evt.attempts + 1),
          lastError: msg,
          updatedAt: serverTimestamp(),
        });
        failed += 1;
      }
    }

    return { processed: pending.length, synced, failed };
  },

  async replaySheetsEvent(webhookUrl: string, evt: SheetsOutboxEvent): Promise<{ ok: boolean; message: string }> {
    requireSignedInAdmin();
    try {
      const res = await this.pushWithOrderSelfHeal(webhookUrl, evt);
      await updateDoc(doc(db, "sheetsOutbox", evt.eventId), {
        status: "synced",
        attempts: Math.min(50, evt.attempts + 1),
        outcome: String(res.outcome ?? res.status ?? "synced").slice(0, 64),
        lastError: "",
        updatedAt: serverTimestamp(),
      });
      return { ok: true, message: `Synced ${evt.referenceId} (${res.outcome ?? "ok"}).` };
    } catch (err) {
      const msg = getFriendlyFirestoreMessage(err, "Replay failed").slice(0, 400);
      await updateDoc(doc(db, "sheetsOutbox", evt.eventId), {
        status: "failed",
        attempts: Math.min(50, evt.attempts + 1),
        lastError: msg,
        updatedAt: serverTimestamp(),
      });
      return { ok: false, message: msg };
    }
  },

  async sendWhatsAppTest(webhookUrl: string): Promise<string> {
    requireSignedInAdmin();
    const res = await appsScriptClient.sendWhatsAppTest(webhookUrl);
    return res.outcome ?? res.status ?? "sent";
  },

  async getActivityLogs(limitCount = 20): Promise<ActivityLogEntry[]> {
    requireSignedInAdmin();
    const path = "activityLogs";
    try {
      const snap = await getDocs(
        query(collection(db, path), orderBy("createdAt", "desc"), limit(limitCount)),
      );
      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          actorEmail: String(d.actorEmail ?? ""),
          action: String(d.action ?? ""),
          entityType: String(d.entityType ?? ""),
          entityId: String(d.entityId ?? ""),
          summary: String(d.summary ?? ""),
          createdAt: tsToIso(d.createdAt),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  },

  async saveReelConfig(input: {
    id: number;
    badge: string;
    tagline: string;
    title: string;
    description: string;
    videoUrl: string;
  }): Promise<{
    id: number;
    badge: string;
    tagline: string;
    title: string;
    description: string;
    videoUrl: string;
  }> {
    const user = requireSignedInAdmin();
    if (input.id !== 0 && input.id !== 1 && input.id !== 2) {
      throw new Error("Invalid reel slot ID.");
    }
    const reelId = String(input.id);
    const badge = clampString(input.badge, BLUEPRINT_LIMITS.reelBadgeMax);
    const tagline = clampString(input.tagline, BLUEPRINT_LIMITS.reelTaglineMax);
    const title = clampString(input.title, BLUEPRINT_LIMITS.reelTitleMax);
    const description = clampString(input.description, BLUEPRINT_LIMITS.reelDescriptionMax);
    if (!badge) throw new Error("Badge text is required.");
    if (!tagline) throw new Error("Tagline is required.");
    if (!title) throw new Error("Title is required.");
    if (!description) throw new Error("Description is required.");
    const videoUrl = normalizeReelVideoUrl(input.videoUrl);

    const path = `reelConfigs/${reelId}`;
    try {
      await setDoc(doc(db, "reelConfigs", reelId), {
        reelId,
        badge,
        tagline,
        title,
        description,
        videoUrl,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      void this.writeAuditLog(
        "reel_updated",
        "reel",
        reelId,
        `Updated Ritual Reel 0${input.id + 1}: ${title}`,
      );
      return { id: input.id, badge, tagline, title, description, videoUrl };
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  },

  async resetReelConfig(id: number): Promise<void> {
    requireSignedInAdmin();
    if (id !== 0 && id !== 1 && id !== 2) {
      throw new Error("Invalid reel slot ID.");
    }
    const reelId = String(id);
    const path = `reelConfigs/${reelId}`;
    try {
      await deleteDoc(doc(db, "reelConfigs", reelId));
      void this.writeAuditLog(
        "reel_reset",
        "reel",
        reelId,
        `Restored Ritual Reel 0${id + 1} to defaults`,
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  },
};
