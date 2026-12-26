export type LanguageCode = "en" | "hi" | "fr" | "es" | "it" | "de";
export type CurrencyCode = "INR" | "USD" | "GBP";
export type ProductStatus = "live" | "development";

export type RouteView =
  | "home"
  | "about"
  | "collections"
  | "category"
  | "product"
  | "institutional"
  | "contact"
  | "cart"
  | "wishlist"
  | "track"
  | "admin"
  | "shipping"
  | "returns"
  | "privacy"
  | "terms";

export interface RouteState {
  readonly view: RouteView;
  readonly params: Record<string, string>;
}

export interface Division {
  readonly id: string;
  readonly num: string;
  readonly name: string;
  readonly range: string;
  readonly count: number;
  readonly status: ProductStatus;
  readonly desc: string;
  readonly minPrice: number;
  readonly maxPrice: number;
  readonly tone: string;
  readonly previewSku: string;
}

export interface Product {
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
  readonly tone: string;
  readonly images: readonly string[];
  readonly primaryImage: string | null;
}

export interface CartItem {
  readonly sku: string;
  readonly qty: number;
}

export interface OrderCustomerDetails {
  readonly name: string;
  readonly phone: string;
  readonly email: string;
  readonly address: string;
  readonly notes?: string;
}

export interface OrderItemPayload {
  readonly productId: string;
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitPriceINR: number;
  readonly lineTotalINR: number;
}

export type SubmissionMode = "local_demo" | "server_saved";

export interface OrderRequestPayload {
  readonly referenceId: string;
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly status?: "pending" | "confirmed" | "packed" | "dispatched" | "delivered" | "cancelled";
  readonly submissionMode: SubmissionMode;
  readonly currencyPreference: CurrencyCode;
  readonly billingCurrency: "INR";
  readonly customer: OrderCustomerDetails;
  readonly items: readonly OrderItemPayload[];
  readonly subtotalINR: number;
  readonly shippingINR: number;
  readonly totalINR: number;
  readonly courierName?: string;
  readonly trackingNumber?: string;
  readonly trackingUrl?: string;
}

export interface InstitutionalEnquiryPayload {
  readonly referenceId: string;
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly status?: "new" | "reviewing" | "quoted" | "closed";
  readonly submissionMode: SubmissionMode;
  readonly organisationName: string;
  readonly organisationType: "hospitality" | "healthcare" | "corporate" | "export" | "distributor" | "private_label";
  readonly contactPerson: string;
  readonly email: string;
  readonly phone: string;
  readonly monthlyVolume: string;
  readonly requirements: string;
}

export interface ContactEnquiryPayload {
  readonly referenceId: string;
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly status?: "new" | "in_progress" | "resolved";
  readonly submissionMode: SubmissionMode;
  readonly name: string;
  readonly email: string;
  readonly phone: string;
  readonly topic: "general" | "order" | "clinical" | "press";
  readonly message: string;
}

export interface NewsletterSubscriptionPayload {
  readonly createdAt: string;
  readonly submissionMode: SubmissionMode;
  readonly email: string;
}

export interface WaitlistRequestPayload {
  readonly referenceId: string;
  readonly sku: string;
  readonly productName: string;
  readonly email: string;
  readonly phone?: string;
  readonly status: "new" | "notified";
  readonly createdAt: string;
  readonly updatedAt?: string;
}

export interface AuthUser {
  readonly email: string;
  readonly role: "admin";
}

export interface AuthSession {
  readonly authenticated: boolean;
  readonly user: AuthUser | null;
  readonly expiresAt?: number;
  readonly phaseNote: string;
}

export interface AdminCapabilityContract {
  readonly enabled: boolean;
  readonly plannedPhase: 3;
}

export interface ReelItem {
  readonly id: number;
  readonly badge: string;
  readonly tagline: string;
  readonly title: string;
  readonly description: string;
  readonly defaultPosterSku: string;
  readonly defaultVideoUrl?: string;
}

export type SortOption = "sku" | "name" | "price-asc" | "price-desc";
