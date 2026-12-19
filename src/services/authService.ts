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
};

export interface IntegrationsStatus {
  readonly activeStorageBackend: "sqlite" | "supabase";
  readonly supabase: {
    readonly configured: boolean;
    readonly migrationsReady: boolean;
    readonly requiredEnvVars: readonly string[];
  };
  readonly googleDrive: {
    readonly configured: boolean;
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
    readonly adminNotifyConfigured: boolean;
    readonly webhookConfigured: boolean;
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

