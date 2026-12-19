import type {
  ContactEnquiryPayload,
  InstitutionalEnquiryPayload,
  NewsletterSubscriptionPayload,
} from "../types";
import { apiRequest, type ServiceResult } from "./apiClient";

export const enquiryService = {
  async submitInstitutional(
    input: Omit<InstitutionalEnquiryPayload, "referenceId" | "createdAt" | "updatedAt" | "status" | "submissionMode">,
  ): Promise<ServiceResult<InstitutionalEnquiryPayload>> {
    const res = await apiRequest<{
      ok: true;
      mode: "server_saved";
      notice: string;
      data: InstitutionalEnquiryPayload;
    }>("/api/enquiries/institutional", {
      method: "POST",
      body: JSON.stringify(input),
    });

    return {
      ok: true,
      mode: res.mode,
      data: res.data,
      notice: res.notice,
    };
  },

  async submitContact(
    input: Omit<ContactEnquiryPayload, "referenceId" | "createdAt" | "updatedAt" | "status" | "submissionMode">,
  ): Promise<ServiceResult<ContactEnquiryPayload>> {
    const res = await apiRequest<{
      ok: true;
      mode: "server_saved";
      notice: string;
      data: ContactEnquiryPayload;
    }>("/api/enquiries/contact", {
      method: "POST",
      body: JSON.stringify(input),
    });

    return {
      ok: true,
      mode: res.mode,
      data: res.data,
      notice: res.notice,
    };
  },

  async subscribeNewsletter(email: string): Promise<ServiceResult<NewsletterSubscriptionPayload>> {
    const res = await apiRequest<{
      ok: true;
      mode: "server_saved";
      notice: string;
      data: NewsletterSubscriptionPayload;
    }>("/api/newsletter", {
      method: "POST",
      body: JSON.stringify({ email: email.trim() }),
    });

    return {
      ok: true,
      mode: res.mode,
      data: res.data,
      notice: res.notice,
    };
  },
};
