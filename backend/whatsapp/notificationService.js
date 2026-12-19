import { WHATSAPP_TEMPLATES, buildTemplateMessage, normalizeWhatsAppPhone } from "./templates.js";
import { extractStatusUpdates } from "./whatsappClient.js";

/**
 * Business-layer notification dispatcher wired to `public.notification_logs`.
 *
 * Honest mode separation:
 *   - If Meta credentials are absent, entries stay in `queued` status with a clear
 *     reason (`unconfigured`) instead of simulating fake delivery.
 */
export function createNotificationService({
  whatsAppClient,
  repository,
  adminNotifyNumber = null,
} = {}) {
  if (!whatsAppClient) throw new Error("createNotificationService requires whatsAppClient.");
  if (!repository) throw new Error("createNotificationService requires repository.");

  async function dispatch({ eventType, referenceId, recipient, params }) {
    const template = WHATSAPP_TEMPLATES[eventType];
    if (!template) throw new Error(`Unknown notification eventType "${eventType}".`);

    if (!recipient || String(recipient).trim().length === 0) {
      return {
        ok: false,
        mode: "skipped_no_recipient",
        template: template.name,
        error: "Recipient WhatsApp number is not configured.",
      };
    }

    let normalizedRecipient;
    try {
      normalizedRecipient = normalizeWhatsAppPhone(recipient);
    } catch (err) {
      return {
        ok: false,
        mode: "invalid_recipient",
        template: template.name,
        error: err?.message || "Invalid WhatsApp phone number.",
      };
    }

    const payload = buildTemplateMessage({ to: normalizedRecipient, eventType, params });

    const logEntry = await repository.insertLog({
      channel: "whatsapp",
      event_type: eventType,
      reference_id: referenceId ?? null,
      recipient: normalizedRecipient,
      template_name: template.name,
      status: "queued",
      attempts: 0,
    });

    if (!whatsAppClient.configured) {
      await repository.updateLog(logEntry.id, {
        status: "queued",
        last_error: "WhatsApp Cloud API credentials not configured (dry-run queued).",
      });
      return { ok: false, mode: "queued_unconfigured", logId: logEntry.id, template: template.name };
    }

    const result = await whatsAppClient.sendPayload(payload);
    if (result.ok) {
      await repository.updateLog(logEntry.id, {
        status: "sent",
        provider_message_id: result.providerMessageId,
        attempts: 1,
        sent_at: new Date().toISOString(),
        last_error: null,
      });
      return {
        ok: true,
        mode: "sent",
        logId: logEntry.id,
        providerMessageId: result.providerMessageId,
        template: template.name,
      };
    }

    await repository.updateLog(logEntry.id, {
      status: "failed",
      attempts: 1,
      last_error: result.error,
    });
    return { ok: false, mode: "failed", logId: logEntry.id, error: result.error, template: template.name };
  }

  async function notifyNewOrder(order) {
    if (!adminNotifyNumber) {
      return {
        ok: false,
        mode: "skipped_no_recipient",
        template: WHATSAPP_TEMPLATES.new_order.name,
        error: "WHATSAPP_ADMIN_NOTIFY_NUMBER is not configured.",
      };
    }
    const itemCount = Array.isArray(order.items)
      ? order.items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0)
      : 0;
    return dispatch({
      eventType: "new_order",
      referenceId: order.referenceId,
      recipient: adminNotifyNumber,
      params: [
        order.referenceId,
        order.customerName ?? order.customer?.name ?? "Customer",
        String(itemCount),
        String(order.totalINR ?? 0),
      ],
    });
  }

  async function notifyNewEnquiry(enquiry) {
    if (!adminNotifyNumber) {
      return {
        ok: false,
        mode: "skipped_no_recipient",
        template: WHATSAPP_TEMPLATES.new_enquiry.name,
        error: "WHATSAPP_ADMIN_NOTIFY_NUMBER is not configured.",
      };
    }
    const summary = enquiry.organisationName || enquiry.topic || "General enquiry";
    return dispatch({
      eventType: "new_enquiry",
      referenceId: enquiry.referenceId,
      recipient: adminNotifyNumber,
      params: [
        enquiry.referenceId,
        enquiry.kind ?? "institutional",
        enquiry.contactName ?? enquiry.contactPerson ?? enquiry.name ?? "Enquirer",
        summary,
      ],
    });
  }

  async function notifyOrderConfirmed(order) {
    return dispatch({
      eventType: "order_confirmed",
      referenceId: order.referenceId,
      recipient: order.customerPhone ?? order.customer?.phone,
      params: [
        order.customerName ?? order.customer?.name ?? "Customer",
        order.referenceId,
        String(order.totalINR ?? 0),
      ],
    });
  }

  async function notifyOrderStatusChanged(order) {
    return dispatch({
      eventType: "order_status_changed",
      referenceId: order.referenceId,
      recipient: order.customerPhone ?? order.customer?.phone,
      params: [
        order.customerName ?? order.customer?.name ?? "Customer",
        order.referenceId,
        String(order.status ?? "updated").toUpperCase(),
      ],
    });
  }

  async function notifyReminder({ recipient, referenceId, reminderText }) {
    return dispatch({
      eventType: "reminder",
      referenceId,
      recipient,
      params: [referenceId, reminderText],
    });
  }

  async function processDeliveryWebhook(webhookBody) {
    const updates = extractStatusUpdates(webhookBody);
    for (const u of updates) {
      await repository.updateLogByProviderMessageId(u.providerMessageId, {
        status: u.status,
        ...(u.errorMessage ? { last_error: u.errorMessage } : {}),
      });
    }
    return { processedCount: updates.length, updates };
  }

  return {
    notifyNewOrder,
    notifyNewEnquiry,
    notifyOrderConfirmed,
    notifyOrderStatusChanged,
    notifyReminder,
    processDeliveryWebhook,
  };
}
