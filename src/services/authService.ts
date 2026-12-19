import type {
  AdminCapabilityContract,
  AuthSession,
  AuthUser,
  ContactEnquiryPayload,
  InstitutionalEnquiryPayload,
  OrderRequestPayload,
  ProductStatus,
} from "../types";
import { apiRequest } from "./apiClient";

// In-memory Bearer token only (never persisted to localStorage/sessionStorage).
let memoryToken: string | null = null;
let memoryUser: AuthUser | null = null;
let memoryExpiresAt: number | undefined;

export interface AuthStatusResponse {
  readonly ok: true;
  readonly adminConfigured: boolean;
  readonly claimAllowed: boolean;
  readonly authMode: "env" | "claimed" | "unclaimed";
}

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
}

function requireToken(): string {
  const token = authService.getToken();
  if (!token) {
    throw new Error("Admin sign-in required.");
  }
  return token;
}

export const authService = {
  getSession(): AuthSession {
    const active = Boolean(memoryToken && memoryExpiresAt && memoryExpiresAt > Date.now());
    return {
      authenticated: active,
      user: active ? memoryUser : null,
      expiresAt: active ? memoryExpiresAt : undefined,
      phaseNote: "Backend Bearer authentication is active.",
    };
  },

  getToken(): string | null {
    if (memoryToken && memoryExpiresAt && memoryExpiresAt > Date.now()) {
      return memoryToken;
    }
    return null;
  },

  async getStatus(): Promise<AuthStatusResponse> {
    return apiRequest<AuthStatusResponse>("/api/auth/status");
  },

  async claimAdmin(email: string, password: string): Promise<AuthSession> {
    const res = await apiRequest<{ ok: true; token: string; expiresAt: number; user: AuthUser }>(
      "/api/auth/admin/claim",
      {
        method: "POST",
        body: JSON.stringify({ email, password }),
      },
    );
    memoryToken = res.token;
    memoryUser = res.user;
    memoryExpiresAt = res.expiresAt;
    return this.getSession();
  },

  async login(email: string, password: string): Promise<AuthSession> {
    const res = await apiRequest<{ ok: true; token: string; expiresAt: number; user: AuthUser }>(
      "/api/auth/login",
      {
        method: "POST",
        body: JSON.stringify({ email, password }),
      },
    );
    memoryToken = res.token;
    memoryUser = res.user;
    memoryExpiresAt = res.expiresAt;
    return this.getSession();
  },

  async logout(): Promise<void> {
    const token = this.getToken();
    memoryToken = null;
    memoryUser = null;
    memoryExpiresAt = undefined;
    if (token) {
      await apiRequest("/api/auth/logout", { method: "POST", token }).catch(() => {});
    }
  },
};

export const adminService = {
  getContract(): AdminCapabilityContract {
    return {
      enabled: true,
      plannedPhase: 3,
    };
  },

  async getOverview(): Promise<AdminOverviewMetrics> {
    const res = await apiRequest<{ ok: true; metrics: AdminOverviewMetrics }>("/api/admin/overview", {
      token: requireToken(),
    });
    return res.metrics;
  },

  async getOrders(limit = 100): Promise<OrderRequestPayload[]> {
    const res = await apiRequest<{ ok: true; orders: OrderRequestPayload[] }>(
      `/api/admin/orders?limit=${Math.min(100, Math.max(1, limit))}`,
      { token: requireToken() },
    );
    return res.orders;
  },

  async updateOrderStatus(
    referenceId: string,
    status: NonNullable<OrderRequestPayload["status"]>,
  ): Promise<void> {
    await apiRequest(`/api/admin/orders/${encodeURIComponent(referenceId)}/status`, {
      method: "PATCH",
      token: requireToken(),
      body: JSON.stringify({ status }),
    });
  },

  async getInstitutionalEnquiries(): Promise<InstitutionalEnquiryPayload[]> {
    const res = await apiRequest<{ ok: true; enquiries: InstitutionalEnquiryPayload[] }>(
      "/api/admin/enquiries/institutional",
      { token: requireToken() },
    );
    return res.enquiries;
  },

  async updateInstitutionalStatus(
    referenceId: string,
    status: NonNullable<InstitutionalEnquiryPayload["status"]>,
  ): Promise<void> {
    await apiRequest(`/api/admin/enquiries/institutional/${encodeURIComponent(referenceId)}/status`, {
      method: "PATCH",
      token: requireToken(),
      body: JSON.stringify({ status }),
    });
  },

  async getContactEnquiries(): Promise<ContactEnquiryPayload[]> {
    const res = await apiRequest<{ ok: true; enquiries: ContactEnquiryPayload[] }>(
      "/api/admin/enquiries/contact",
      { token: requireToken() },
    );
    return res.enquiries;
  },

  async updateContactStatus(
    referenceId: string,
    status: NonNullable<ContactEnquiryPayload["status"]>,
  ): Promise<void> {
    await apiRequest(`/api/admin/enquiries/contact/${encodeURIComponent(referenceId)}/status`, {
      method: "PATCH",
      token: requireToken(),
      body: JSON.stringify({ status }),
    });
  },

  async getSubscribers(): Promise<AdminSubscriber[]> {
    const res = await apiRequest<{ ok: true; subscribers: AdminSubscriber[] }>(
      "/api/admin/newsletter",
      { token: requireToken() },
    );
    return res.subscribers;
  },

  async getProducts(params: { q?: string; division?: string; limit?: number; offset?: number }): Promise<{
    total: number;
    products: AdminProductRow[];
  }> {
    const sp = new URLSearchParams();
    if (params.q) sp.set("q", params.q);
    if (params.division && params.division !== "all") sp.set("division", params.division);
    sp.set("limit", String(params.limit ?? 25));
    sp.set("offset", String(params.offset ?? 0));
    const res = await apiRequest<{ ok: true; total: number; products: AdminProductRow[] }>(
      `/api/admin/products?${sp.toString()}`,
      { token: requireToken() },
    );
    return { total: res.total, products: res.products };
  },

  async updateProduct(
    sku: string,
    patch: { priceINR?: number; status?: ProductStatus },
  ): Promise<AdminProductRow> {
    const res = await apiRequest<{ ok: true; product: AdminProductRow }>(
      `/api/admin/products/${encodeURIComponent(sku)}`,
      {
        method: "PATCH",
        token: requireToken(),
        body: JSON.stringify(patch),
      },
    );
    return res.product;
  },

  async getIntegrationsStatus(): Promise<IntegrationsStatus> {
    const res = await apiRequest<{ ok: true; integrations: IntegrationsStatus }>(
      "/api/admin/integrations/status",
      { token: requireToken() },
    );
    return res.integrations;
  },

  async verifySupabaseConnection(): Promise<SupabaseVerifyReport> {
    return apiRequest<SupabaseVerifyReport>("/api/admin/integrations/supabase/verify", {
      method: "POST",
      token: requireToken(),
    });
  },

  async getDriveUnmappedReview(params: {
    category?: "all" | "named" | "whatsapp" | "unknown" | "unmatched";
    limit?: number;
    offset?: number;
  } = {}): Promise<DriveUnmappedReview> {
    const sp = new URLSearchParams();
    if (params.category) sp.set("category", params.category);
    sp.set("limit", String(params.limit ?? 50));
    sp.set("offset", String(params.offset ?? 0));
    return apiRequest<DriveUnmappedReview>(
      `/api/admin/integrations/drive/unmapped?${sp.toString()}`,
      { token: requireToken() },
    );
  },

  async getDriveSeedPreview(): Promise<DriveSeedPreview> {
    return apiRequest<DriveSeedPreview>("/api/admin/integrations/drive/seed-preview", {
      token: requireToken(),
    });
  },

  async verifyDriveConnection(): Promise<DriveVerifyReport> {
    return apiRequest<DriveVerifyReport>("/api/admin/integrations/drive/verify", {
      method: "POST",
      token: requireToken(),
    });
  },

  async getSheetsOutbox(limit = 20): Promise<SheetsOutboxEvent[]> {
    const res = await apiRequest<{ ok: true; events: SheetsOutboxEvent[] }>(
      `/api/admin/integrations/sheets/outbox?limit=${Math.min(100, Math.max(1, limit))}`,
      { token: requireToken() },
    );
    return res.events;
  },

  async verifySheetsWebhook(): Promise<SheetsVerifyReport> {
    return apiRequest<SheetsVerifyReport>("/api/admin/integrations/sheets/verify", {
      method: "POST",
      token: requireToken(),
    });
  },

  async syncSheetsOutbox(): Promise<{
    processed: number;
    synced: number;
    retryScheduled: number;
    deadLetter: number;
  }> {
    const res = await apiRequest<{
      ok: true;
      result: {
        processed: number;
        synced: number;
        retryScheduled: number;
        deadLetter: number;
      };
    }>("/api/admin/integrations/sheets/sync", {
      method: "POST",
      token: requireToken(),
    });
    return res.result;
  },

  async replaySheetsEvent(eventId: string): Promise<{
    eventId: string;
    referenceId: string;
    status: string;
    outcome?: string;
    error?: string;
  }> {
    const res = await apiRequest<{
      ok: true;
      result: {
        eventId: string;
        referenceId: string;
        status: string;
        outcome?: string;
        error?: string;
      };
    }>(`/api/admin/integrations/sheets/replay/${encodeURIComponent(eventId)}`, {
      method: "POST",
      token: requireToken(),
    });
    return res.result;
  },

  async getNotifications(limit = 30): Promise<WhatsAppNotificationEntry[]> {
    const res = await apiRequest<{ ok: true; notifications: WhatsAppNotificationEntry[] }>(
      `/api/admin/integrations/notifications?limit=${Math.min(100, Math.max(1, limit))}`,
      { token: requireToken() },
    );
    return res.notifications;
  },

  async getWhatsAppTemplates(): Promise<WhatsAppTemplateInfo[]> {
    const res = await apiRequest<{ ok: true; templates: WhatsAppTemplateInfo[] }>(
      "/api/admin/integrations/whatsapp/templates",
      { token: requireToken() },
    );
    return res.templates;
  },

  async verifyWhatsAppConnection(): Promise<WhatsAppVerifyReport> {
    return apiRequest<WhatsAppVerifyReport>("/api/admin/integrations/whatsapp/verify", {
      method: "POST",
      token: requireToken(),
    });
  },

  async sendWhatsAppTest(payload?: {
    recipient?: string;
    referenceId?: string;
    reminderText?: string;
  }): Promise<{
    ok: true;
    result: {
      ok: boolean;
      mode: string;
      logId?: number;
      providerMessageId?: string | null;
      template?: string;
    };
  }> {
    return apiRequest("/api/admin/integrations/whatsapp/test", {
      method: "POST",
      token: requireToken(),
      body: JSON.stringify(payload ?? {}),
    });
  },
};

export interface DriveUnmappedItem {
  readonly fileName: string;
  readonly relPath: string;
  readonly sizeBytes: number;
  readonly mimeType: string;
  readonly category: "named" | "whatsapp" | "unknown" | "unmatched";
  readonly targetFolder: string;
  readonly suggestedSku: string | null;
  readonly suggestedName: string | null;
  readonly suggestedDivisionId: string | null;
  readonly suggestionConfidence: "exact" | null;
}

export interface DriveUnmappedReview {
  readonly ok: true;
  readonly generatedAt: string | null;
  readonly counts: {
    readonly total: number;
    readonly named: number;
    readonly whatsapp: number;
    readonly unknown: number;
    readonly unmatched: number;
  };
  readonly category: "all" | "named" | "whatsapp" | "unknown" | "unmatched";
  readonly total: number;
  readonly suggestions: readonly {
    readonly fileName: string;
    readonly relPath: string;
    readonly sku: string;
    readonly productName: string;
    readonly divisionId: string;
    readonly confidence: "exact";
  }[];
  readonly items: readonly DriveUnmappedItem[];
}

export interface DriveSeedPreview {
  readonly ok: true;
  readonly generatedAt: string | null;
  readonly uploadedCount: number;
  readonly pendingCount: number;
  readonly pendingSizeMB: number;
  readonly totalInScope: number;
  readonly readyToImport: boolean;
  readonly sql: string;
}

export interface DriveVerifyReport {
  readonly ok: true;
  readonly verified: boolean;
  readonly checkedAt: string;
  readonly rootFolderId: string;
  readonly folderName: string;
  readonly subfolders: readonly string[];
  readonly directChildrenCount: number;
}

export interface SheetsOutboxEvent {
  readonly eventId: string;
  readonly entityType: "order" | "order_status" | "institutional" | "contact" | "newsletter";
  readonly referenceId: string;
  readonly status: "pending" | "processing" | "synced" | "failed";
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly lastError: string | null;
  readonly nextRetryAt: string | null;
  readonly syncedAt: string | null;
  readonly outcome: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SheetsVerifyReport {
  readonly ok: true;
  readonly verified: boolean;
  readonly checkedAt: string;
  readonly status: string;
  readonly allTabsPresent: boolean;
  readonly tabs: Record<string, number>;
}

export interface SupabaseVerifyReport {
  readonly ok: true;
  readonly activeStorageBackend: "sqlite" | "supabase";
  readonly verified: boolean;
  readonly matchesExpectedCatalog: boolean;
  readonly checkedAt: string;
  readonly checks: {
    readonly divisionsCount: number;
    readonly productsTotal: number;
    readonly productsLive: number;
    readonly productsDev: number;
    readonly liveMissingPrice: number;
    readonly divisionSummaryViewRows: number;
  };
}

export interface IntegrationsStatus {
  readonly activeStorageBackend: "sqlite" | "supabase";
  readonly supabase: {
    readonly configured: boolean;
    readonly requestedBackend?: "sqlite" | "supabase";
    readonly dbUrlConfigured?: boolean;
    readonly fallbackReason?: string | null;
    readonly migrationsReady: boolean;
    readonly requiredEnvVars: readonly string[];
  };
  readonly googleDrive: {
    readonly configured: boolean;
    readonly rootFolderConfigured?: boolean;
    readonly tokenConfigured?: boolean;
    readonly uploadedCount?: number;
    readonly requiredEnvVars: readonly string[];
    readonly manifest: {
      readonly mappedImagesCount: number;
      readonly unmappedImagesCount: number;
      readonly videosCount: number;
      readonly duplicateFilesCount: number;
      readonly skippedNonMediaCount: number;
      readonly totalUniqueMediaFiles: number;
      readonly totalUniqueSizeMB: number;
    } | null;
  };
  readonly googleSheets: {
    readonly configured: boolean;
    readonly configError?: string | null;
    readonly requiredEnvVars: readonly string[];
    readonly outbox: {
      readonly pending: number;
      readonly processing: number;
      readonly synced: number;
      readonly failed: number;
    };
  };
  readonly whatsapp: {
    readonly configured: boolean;
    readonly accessTokenConfigured?: boolean;
    readonly phoneNumberIdConfigured?: boolean;
    readonly businessAccountConfigured?: boolean;
    readonly adminNotifyConfigured: boolean;
    readonly webhookVerifyConfigured?: boolean;
    readonly webhookSecretConfigured?: boolean;
    readonly webhookConfigured: boolean;
    readonly apiVersion?: string;
    readonly templateCount?: number;
    readonly requiredEnvVars: readonly string[];
    readonly notifications: {
      readonly queued: number;
      readonly sent: number;
      readonly delivered: number;
      readonly read: number;
      readonly failed: number;
    };
  };
}

export interface WhatsAppTemplateInfo {
  readonly eventType: string;
  readonly name: string;
  readonly category: string;
  readonly languageCode: string;
  readonly recipientRole: string;
  readonly paramLabels: readonly string[];
  readonly submissionBody: string;
}

export interface WhatsAppVerifyReport {
  readonly ok: true;
  readonly verified: boolean;
  readonly checkedAt: string;
  readonly apiVersion: string;
  readonly phoneNumberId: string;
  readonly displayPhoneNumber: string | null;
  readonly verifiedName: string | null;
  readonly qualityRating: string | null;
}

export interface WhatsAppNotificationEntry {
  readonly id: number;
  readonly channel: string;
  readonly eventType: string;
  readonly referenceId: string | null;
  readonly recipient: string;
  readonly templateName: string;
  readonly providerMessageId: string | null;
  readonly status: "queued" | "sent" | "delivered" | "read" | "failed";
  readonly attempts: number;
  readonly lastError: string | null;
  readonly sentAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

