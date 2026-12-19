export const WHATSAPP_API_VERSION = "v21.0";

export const WHATSAPP_TEMPLATES = Object.freeze({
  new_order: Object.freeze({
    name: "kyorp_admin_new_order",
    category: "UTILITY",
    languageCode: "en_US",
    recipientRole: "admin",
    paramLabels: ["reference_id", "customer_name", "item_count", "total_inr"],
    submissionBody:
      "New KYORP order request {{1}} from {{2}} ({{3}} item(s), total INR {{4}}). Review and confirm in the KYORP Operations Console.",
  }),
  new_enquiry: Object.freeze({
    name: "kyorp_admin_new_enquiry",
    category: "UTILITY",
    languageCode: "en_US",
    recipientRole: "admin",
    paramLabels: ["reference_id", "enquiry_kind", "sender_name", "summary"],
    submissionBody:
      "New KYORP {{2}} enquiry {{1}} from {{3}}. Summary: {{4}}. Please follow up via the KYORP Operations Console.",
  }),
  order_confirmed: Object.freeze({
    name: "kyorp_order_confirmed",
    category: "UTILITY",
    languageCode: "en_US",
    recipientRole: "customer",
    paramLabels: ["customer_name", "reference_id", "total_inr"],
    submissionBody:
      "Hello {{1}}, your KYORP order request {{2}} (INR {{3}}) has been confirmed. Our dispatch team will notify you once it is packed.",
  }),
  order_status_changed: Object.freeze({
    name: "kyorp_order_status_update",
    category: "UTILITY",
    languageCode: "en_US",
    recipientRole: "customer",
    paramLabels: ["customer_name", "reference_id", "new_status"],
    submissionBody:
      "Hello {{1}}, the status of your KYORP order {{2}} has changed to: {{3}}.",
  }),
  reminder: Object.freeze({
    name: "kyorp_order_reminder",
    category: "UTILITY",
    languageCode: "en_US",
    recipientRole: "admin_or_customer",
    paramLabels: ["reference_id", "reminder_text"],
    submissionBody:
      "Reminder for KYORP reference {{1}}: {{2}}",
  }),
});

/**
 * Normalizes phone numbers to Meta Cloud API digits-only E.164 format (no leading `+`).
 * Assumes India (+91) for bare 10-digit Indian mobile numbers starting with 6–9.
 */
export function normalizeWhatsAppPhone(rawPhone, defaultCountryCode = "91") {
  const digits = String(rawPhone ?? "").replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]/.test(digits) && defaultCountryCode === "91") {
    return `91${digits}`;
  }
  if (digits.length >= 11 && digits.length <= 15) {
    return digits;
  }
  throw new Error(`Invalid WhatsApp phone number "${rawPhone}". Provide E.164 digits (11–15 digits or 10-digit Indian mobile).`);
}

function sanitizeParam(value) {
  // Meta template body parameters reject newlines, tabs, and >4 consecutive spaces.
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 200);
}

/**
 * Builds the exact JSON payload required by Meta WhatsApp Business Cloud API
 * `POST /{phoneNumberId}/messages` for an approved template message.
 */
export function buildTemplateMessage({ to, eventType, params = [], languageCode } = {}) {
  const template = WHATSAPP_TEMPLATES[eventType];
  if (!template) {
    throw new Error(`Unknown WhatsApp notification eventType "${eventType}".`);
  }

  const normalizedTo = normalizeWhatsAppPhone(to);
  if (params.length !== template.paramLabels.length) {
    throw new Error(
      `Template "${template.name}" expects ${template.paramLabels.length} parameter(s), received ${params.length}.`,
    );
  }

  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: normalizedTo,
    type: "template",
    template: {
      name: template.name,
      language: { code: languageCode || template.languageCode },
      components: [
        {
          type: "body",
          parameters: params.map((val) => ({
            type: "text",
            text: sanitizeParam(val),
          })),
        },
      ],
    },
  };
}
