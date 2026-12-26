import { doc, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import type {
  ContactEnquiryPayload,
  InstitutionalEnquiryPayload,
  NewsletterSubscriptionPayload,
  WaitlistRequestPayload,
} from "../types";
import { ApiError, type ServiceResult } from "./apiClient";
import { OperationType, db, handleFirestoreError } from "./firebase";
import {
  BLUEPRINT_LIMITS,
  BLUEPRINT_PATTERNS,
  buildContactSheetsRow,
  buildInstitutionalSheetsRow,
  buildNewsletterSheetsRow,
  buildSubscriberKey,
  clampString,
  generateEventId,
  generateKyorpRef,
  getFriendlyFirestoreMessage,
} from "./firebaseLogic";

export const enquiryService = {
  async submitInstitutional(
    input: Omit<
      InstitutionalEnquiryPayload,
      "referenceId" | "createdAt" | "updatedAt" | "status" | "submissionMode"
    >,
  ): Promise<ServiceResult<InstitutionalEnquiryPayload>> {
    const now = new Date();
    const createdAtIso = now.toISOString();
    const referenceId = generateKyorpRef("INST", now);
    const eventId = generateEventId("institutional", now);

    const organisationName = clampString(input.organisationName, BLUEPRINT_LIMITS.orgNameMax);
    const contactPerson = clampString(input.contactPerson, BLUEPRINT_LIMITS.nameMax);
    const email = clampString(input.email, BLUEPRINT_LIMITS.emailMax).toLowerCase();
    const phone = clampString(input.phone ?? "", BLUEPRINT_LIMITS.phoneMax);
    const monthlyVolume = clampString(input.monthlyVolume ?? "", BLUEPRINT_LIMITS.monthlyVolumeMax);
    const requirements = clampString(input.requirements, BLUEPRINT_LIMITS.messageMax);

    if (!BLUEPRINT_PATTERNS.email.test(email)) {
      throw new ApiError("Please enter a valid official email address.", 400);
    }

    const data: InstitutionalEnquiryPayload = {
      referenceId,
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: "new",
      submissionMode: "server_saved",
      organisationName,
      organisationType: input.organisationType,
      contactPerson,
      email,
      phone,
      monthlyVolume,
      requirements,
    };

    const enquiryDoc = {
      referenceId,
      kind: "institutional",
      status: "new",
      organisationName,
      organisationType: input.organisationType,
      contactName: contactPerson,
      email,
      ...(phone ? { phone } : {}),
      ...(monthlyVolume ? { monthlyVolume } : {}),
      message: requirements,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const outboxDoc = {
      eventId,
      entityType: "institutional",
      referenceId,
      status: "pending",
      attempts: 0,
      payload: { row: buildInstitutionalSheetsRow(data) },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const path = `enquiries/${referenceId}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "enquiries", referenceId), enquiryDoc);
      batch.set(doc(db, "sheetsOutbox", eventId), outboxDoc);
      await batch.commit();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, path);
      } catch {
        // Throw friendly error below
      }
      throw new ApiError(
        getFriendlyFirestoreMessage(error, "Unable to submit institutional enquiry right now."),
        500,
      );
    }

    return {
      ok: true,
      mode: "server_saved",
      data,
      notice:
        "Your institutional enquiry has been saved securely to Firebase and queued for Google Sheets sync.",
    };
  },

  async submitContact(
    input: Omit<
      ContactEnquiryPayload,
      "referenceId" | "createdAt" | "updatedAt" | "status" | "submissionMode"
    >,
  ): Promise<ServiceResult<ContactEnquiryPayload>> {
    const now = new Date();
    const createdAtIso = now.toISOString();
    const referenceId = generateKyorpRef("MSG", now);
    const eventId = generateEventId("contact", now);

    const name = clampString(input.name, BLUEPRINT_LIMITS.nameMax);
    const email = clampString(input.email, BLUEPRINT_LIMITS.emailMax).toLowerCase();
    const phone = clampString(input.phone ?? "", BLUEPRINT_LIMITS.phoneMax);
    const message = clampString(input.message, BLUEPRINT_LIMITS.messageMax);

    if (!BLUEPRINT_PATTERNS.email.test(email)) {
      throw new ApiError("Please enter a valid email address.", 400);
    }

    const data: ContactEnquiryPayload = {
      referenceId,
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
      status: "new",
      submissionMode: "server_saved",
      name,
      email,
      phone,
      topic: input.topic,
      message,
    };

    const enquiryDoc = {
      referenceId,
      kind: "contact",
      status: "new",
      contactName: name,
      email,
      ...(phone ? { phone } : {}),
      topic: input.topic,
      message,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const outboxDoc = {
      eventId,
      entityType: "contact",
      referenceId,
      status: "pending",
      attempts: 0,
      payload: { row: buildContactSheetsRow(data) },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const path = `enquiries/${referenceId}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "enquiries", referenceId), enquiryDoc);
      batch.set(doc(db, "sheetsOutbox", eventId), outboxDoc);
      await batch.commit();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, path);
      } catch {
        // Throw friendly error below
      }
      throw new ApiError(
        getFriendlyFirestoreMessage(error, "Unable to send your message right now."),
        500,
      );
    }

    return {
      ok: true,
      mode: "server_saved",
      data,
      notice: "Your message has been saved securely to Firebase and queued for review.",
    };
  },

  async subscribeNewsletter(emailInput: string): Promise<ServiceResult<NewsletterSubscriptionPayload>> {
    const cleanEmail = clampString(emailInput, BLUEPRINT_LIMITS.emailMax).toLowerCase();
    if (!BLUEPRINT_PATTERNS.email.test(cleanEmail)) {
      throw new ApiError("Please enter a valid email address.", 400);
    }

    const now = new Date();
    const createdAtIso = now.toISOString();
    const referenceId = generateKyorpRef("SUB", now);
    const emailHash = await buildSubscriberKey(cleanEmail);
    const eventId = generateEventId("newsletter", now);

    const subscriberDoc = {
      referenceId,
      email: cleanEmail,
      status: "active",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const outboxDoc = {
      eventId,
      entityType: "newsletter",
      referenceId,
      status: "pending",
      attempts: 0,
      payload: {
        emailHash,
        row: buildNewsletterSheetsRow(referenceId, cleanEmail, createdAtIso),
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const path = `newsletterSubscribers/${emailHash}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "newsletterSubscribers", emailHash), subscriberDoc);
      batch.set(doc(db, "sheetsOutbox", eventId), outboxDoc);
      await batch.commit();
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      if (raw.toLowerCase().includes("permission") || raw.includes("insufficient permissions")) {
        return {
          ok: true,
          mode: "server_saved",
          data: {
            createdAt: createdAtIso,
            submissionMode: "server_saved",
            email: cleanEmail,
          },
          notice: "You are already subscribed to the KYORP formulation bulletin.",
        };
      }
      try {
        handleFirestoreError(error, OperationType.CREATE, path);
      } catch {
        // Throw friendly error below
      }
      throw new ApiError(
        getFriendlyFirestoreMessage(error, "Unable to subscribe right now. Please try again."),
        500,
      );
    }

    return {
      ok: true,
      mode: "server_saved",
      data: {
        createdAt: createdAtIso,
        submissionMode: "server_saved",
        email: cleanEmail,
      },
      notice: "Subscribed to the KYORP formulation bulletin.",
    };
  },

  async joinWaitlist(input: {
    sku: string;
    productName: string;
    email: string;
    phone?: string;
  }): Promise<ServiceResult<WaitlistRequestPayload>> {
    const sku = input.sku.trim().padStart(3, "0");
    if (!BLUEPRINT_PATTERNS.sku.test(sku)) {
      throw new ApiError("Invalid product SKU.", 400);
    }
    const productName = clampString(input.productName, BLUEPRINT_LIMITS.itemNameMax);
    if (productName.length < 2) {
      throw new ApiError("Invalid product name.", 400);
    }
    const email = clampString(input.email, BLUEPRINT_LIMITS.emailMax).toLowerCase();
    if (!BLUEPRINT_PATTERNS.email.test(email)) {
      throw new ApiError("Please enter a valid email address.", 400);
    }
    const phone = clampString(input.phone ?? "", BLUEPRINT_LIMITS.phoneMax);
    if (phone && !BLUEPRINT_PATTERNS.phone.test(phone)) {
      throw new ApiError("Please enter a valid phone number (7–24 characters) or leave it blank.", 400);
    }

    const now = new Date();
    const createdAtIso = now.toISOString();
    const referenceId = generateKyorpRef("WAIT", now);

    const waitlistDoc = {
      referenceId,
      sku,
      productName,
      email,
      ...(phone ? { phone } : {}),
      status: "new",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const path = `waitlistRequests/${referenceId}`;
    try {
      await setDoc(doc(db, "waitlistRequests", referenceId), waitlistDoc);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, path);
      } catch {
        // Throw friendly error below
      }
      throw new ApiError(
        getFriendlyFirestoreMessage(error, "Unable to save your launch notification request right now."),
        500,
      );
    }

    const data: WaitlistRequestPayload = {
      referenceId,
      sku,
      productName,
      email,
      ...(phone ? { phone } : {}),
      status: "new",
      createdAt: createdAtIso,
      updatedAt: createdAtIso,
    };

    return {
      ok: true,
      mode: "server_saved",
      data,
      notice: `You’re on the launch list for ${productName}.`,
    };
  },
};
