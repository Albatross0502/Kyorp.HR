import { doc, getDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import type {
  CartItem,
  CurrencyCode,
  OrderCustomerDetails,
  OrderItemPayload,
  OrderRequestPayload,
} from "../types";
import { ApiError, type ServiceResult } from "./apiClient";
import { catalogService } from "./catalogService";
import { OperationType, db, handleFirestoreError } from "./firebase";
import {
  BLUEPRINT_PATTERNS,
  buildOrderSheetsPayload,
  buildOrderTrackingKey,
  computeAuthoritativeOrderDraft,
  generateEventId,
  getFriendlyFirestoreMessage,
} from "./firebaseLogic";

function tsToIso(value: unknown): string {
  if (value && typeof value === "object" && "toDate" in value && typeof (value as { toDate: () => Date }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

export const orderService = {
  async submitOrderRequest(
    cart: readonly CartItem[],
    customer: OrderCustomerDetails,
    currencyPreference: CurrencyCode,
  ): Promise<ServiceResult<OrderRequestPayload>> {
    const now = new Date();
    const createdAtIso = now.toISOString();

    let draft;
    try {
      draft = computeAuthoritativeOrderDraft(
        cart,
        catalogService.getAllProducts(),
        customer,
        currencyPreference,
        now,
      );
    } catch (err) {
      throw new ApiError(err instanceof Error ? err.message : "Invalid order request.", 400);
    }

    const lookupKey = await buildOrderTrackingKey(draft.referenceId, draft.customerEmail);
    const eventId = generateEventId("order", now);
    const sheetsPayload = buildOrderSheetsPayload(draft, createdAtIso);

    const orderDoc = {
      referenceId: draft.referenceId,
      lookupKey,
      status: "pending",
      currencyPreference: draft.currencyPreference,
      billingCurrency: "INR",
      customerName: draft.customerName,
      customerEmail: draft.customerEmail,
      customerPhone: draft.customerPhone,
      shippingAddress: draft.shippingAddress,
      ...(draft.customerNotes ? { customerNotes: draft.customerNotes } : {}),
      items: draft.items,
      subtotalINR: draft.subtotalINR,
      shippingINR: draft.shippingINR,
      totalINR: draft.totalINR,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const trackingDoc = {
      referenceId: draft.referenceId,
      status: "pending",
      currencyPreference: draft.currencyPreference,
      billingCurrency: "INR",
      dispatchHint: draft.dispatchHint,
      items: draft.items,
      subtotalINR: draft.subtotalINR,
      shippingINR: draft.shippingINR,
      totalINR: draft.totalINR,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const outboxDoc = {
      eventId,
      entityType: "order",
      referenceId: draft.referenceId,
      status: "pending",
      attempts: 0,
      payload: sheetsPayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const path = `orders/${draft.referenceId}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "orders", draft.referenceId), orderDoc);
      batch.set(doc(db, "orderTracking", lookupKey), trackingDoc);
      batch.set(doc(db, "sheetsOutbox", eventId), outboxDoc);
      await batch.commit();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, path);
      } catch {
        // Throw user-friendly ApiError below
      }
      throw new ApiError(
        getFriendlyFirestoreMessage(error, "Unable to save your order request right now."),
        500,
      );
    }

    const resultPayload: OrderRequestPayload = {
      referenceId: draft.referenceId,
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: "pending",
      submissionMode: "server_saved",
      currencyPreference: draft.currencyPreference,
      billingCurrency: "INR",
      customer: {
        name: draft.customerName,
        phone: draft.customerPhone,
        email: draft.customerEmail,
        address: draft.shippingAddress,
        ...(draft.customerNotes ? { notes: draft.customerNotes } : {}),
      },
      items: draft.items,
      subtotalINR: draft.subtotalINR,
      shippingINR: draft.shippingINR,
      totalINR: draft.totalINR,
    };

    return {
      ok: true,
      mode: "server_saved",
      data: resultPayload,
      notice:
        "Your order request has been saved securely to Firebase Firestore and queued for Google Sheets sync. Payment and courier dispatch are arranged separately.",
    };
  },

  async lookupOrder(referenceId: string, email: string): Promise<OrderRequestPayload> {
    const cleanRef = referenceId.trim().toUpperCase();
    const cleanEmail = email.trim().toLowerCase();
    if (!BLUEPRINT_PATTERNS.orderRef.test(cleanRef)) {
      throw new ApiError("Please enter a valid KYORP order reference (for example, KY-ORD-20261225-ABC123).", 400);
    }
    if (!BLUEPRINT_PATTERNS.email.test(cleanEmail)) {
      throw new ApiError("Please enter a valid email address.", 400);
    }

    const lookupKey = await buildOrderTrackingKey(cleanRef, cleanEmail);
    const path = `orderTracking/${lookupKey}`;

    try {
      const snap = await getDoc(doc(db, "orderTracking", lookupKey));
      if (!snap.exists()) {
        throw new ApiError(
          "No matching order found. Please check both the order reference ID and email address.",
          404,
        );
      }
      const d = snap.data();
      return {
        referenceId: String(d.referenceId),
        createdAt: tsToIso(d.createdAt),
        updatedAt: tsToIso(d.updatedAt),
        status: d.status as OrderRequestPayload["status"],
        submissionMode: "server_saved",
        currencyPreference: (d.currencyPreference as CurrencyCode) ?? "INR",
        billingCurrency: "INR",
        customer: {
          name: "",
          phone: "",
          email: "",
          address: typeof d.dispatchHint === "string" && d.dispatchHint ? d.dispatchHint : "India Dispatch Hub",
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
    } catch (error) {
      if (error instanceof ApiError) throw error;
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch {
        // Throw friendly error below
      }
      throw new ApiError(getFriendlyFirestoreMessage(error, "Unable to look up order right now."), 500);
    }
  },
};
