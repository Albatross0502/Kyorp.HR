import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSheetsSyncWorker } from "../backend/sheets/sheetsSyncWorker.js";
import { createWhatsAppClient } from "../backend/whatsapp/whatsappClient.js";
import { createNotificationService } from "../backend/whatsapp/notificationService.js";
import { WHATSAPP_API_VERSION, WHATSAPP_TEMPLATES } from "../backend/whatsapp/templates.js";
import { createDriveClient } from "../backend/drive/driveClient.js";
import {
  categorizeUnmappedImages,
  computeUploadPlan,
  generateDriveMediaSeedSql,
  loadUploadState,
} from "../backend/drive/uploadPlan.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MANIFEST_PATH = path.resolve(__dirname, "../backend/drive/manifest.json");
const UPLOAD_STATE_PATH = path.resolve(__dirname, "../backend/drive/upload-state.json");
const CATALOG_DATA_PATH = path.resolve(__dirname, "./catalogData.json");

function isSet(env, envName) {
  return Boolean(env[envName] && env[envName].trim().length > 0);
}

export function getWhatsAppTemplatesList() {
  return Object.entries(WHATSAPP_TEMPLATES).map(([eventType, tpl]) => ({
    eventType,
    name: tpl.name,
    category: tpl.category,
    languageCode: tpl.languageCode,
    recipientRole: tpl.recipientRole,
    paramLabels: [...tpl.paramLabels],
    submissionBody: tpl.submissionBody,
  }));
}

function loadDriveManifestRaw() {
  try {
    if (!fs.existsSync(MANIFEST_PATH)) return null;
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  } catch {
    return null;
  }
}

export function loadDriveManifestSummary() {
  const raw = loadDriveManifestRaw();
  if (!raw) return null;
  return {
    generatedAt: raw.generatedAt ?? null,
    summary: raw.summary ?? null,
    skippedNonMedia: Array.isArray(raw.skippedNonMedia) ? raw.skippedNonMedia : [],
  };
}

export function loadDriveUnmappedReview({ category = "all", limit = 50, offset = 0 } = {}) {
  const raw = loadDriveManifestRaw();
  if (!raw) return null;
  const catalog = JSON.parse(fs.readFileSync(CATALOG_DATA_PATH, "utf8"));
  const categorized = categorizeUnmappedImages(raw.unmappedImages || [], catalog.products || []);
  const normCategory = ["named", "whatsapp", "unknown", "unmatched"].includes(category) ? category : "all";
  const filtered =
    normCategory === "all"
      ? categorized.items
      : categorized.items.filter((item) => item.category === normCategory);
  const safeLimit = Math.min(200, Math.max(1, Number.parseInt(String(limit), 10) || 50));
  const safeOffset = Math.max(0, Number.parseInt(String(offset), 10) || 0);
  return {
    generatedAt: raw.generatedAt ?? null,
    counts: categorized.counts,
    category: normCategory,
    total: filtered.length,
    suggestions: categorized.suggestions,
    items: filtered.slice(safeOffset, safeOffset + safeLimit),
  };
}

export function getDriveSeedPreview() {
  const raw = loadDriveManifestRaw();
  if (!raw) return null;
  const state = loadUploadState(UPLOAD_STATE_PATH);
  const plan = computeUploadPlan(raw, state.uploaded);
  const sql = generateDriveMediaSeedSql(raw, state.uploaded);
  return {
    generatedAt: raw.generatedAt ?? null,
    uploadedCount: plan.alreadyUploadedCount,
    pendingCount: plan.pendingQueueCount,
    pendingSizeMB: plan.pendingSizeMB,
    totalInScope: plan.totalInScope,
    readyToImport: plan.alreadyUploadedCount > 0,
    sql,
  };
}

export function createSqliteOutboxRepository(db) {
  return {
    async fetchPendingEvents(nowIso, limit) {
      const rows = db
        .prepare(
          `SELECT * FROM integration_outbox
           WHERE status IN ('pending', 'failed') AND (next_retry_at IS NULL OR next_retry_at <= ?)
             AND attempts < max_attempts
           ORDER BY id ASC LIMIT ?`,
        )
        .all(nowIso, limit);
      return rows.map((r) => ({ ...r, payload_json: JSON.parse(r.payload_json) }));
    },
    async markProcessing(id, attempts) {
      const nowIso = new Date().toISOString();
      db.prepare("UPDATE integration_outbox SET status = 'processing', attempts = ?, updated_at = ? WHERE id = ?").run(
        attempts,
        nowIso,
        id,
      );
    },
    async markSynced(id, syncedAt, outcome) {
      db.prepare(
        "UPDATE integration_outbox SET status = 'synced', synced_at = ?, outcome = ?, last_error = NULL, updated_at = ? WHERE id = ?",
      ).run(syncedAt, outcome, syncedAt, id);
    },
    async markFailed(id, message, nextRetryAt, attempts) {
      const nowIso = new Date().toISOString();
      db.prepare(
        "UPDATE integration_outbox SET status = 'failed', attempts = ?, last_error = ?, next_retry_at = ?, updated_at = ? WHERE id = ?",
      ).run(attempts, String(message).slice(0, 300), nextRetryAt ?? nowIso, nowIso, id);
    },
    async resetForReplay(eventId, nowIso) {
      db.prepare(
        "UPDATE integration_outbox SET status = 'pending', attempts = 0, next_retry_at = ?, last_error = NULL, updated_at = ? WHERE event_id = ?",
      ).run(nowIso, nowIso, eventId);
      const row = db.prepare("SELECT * FROM integration_outbox WHERE event_id = ?").get(eventId);
      return row ? { ...row, payload_json: JSON.parse(row.payload_json) } : null;
    },
  };
}

export function createSupabaseOutboxRepository(supabase) {
  async function hydrateOrderEventIfIncomplete(row) {
    if (!row || row.entity_type !== "order") return row;
    const payload = row.payload_json && typeof row.payload_json === "object" ? row.payload_json : {};
    const hasItems = Array.isArray(payload.items) && payload.items.length > 0;
    const hasAddress = Boolean(payload.shippingAddress || payload.customer?.address);
    if (hasItems && hasAddress) return row;

    const [orderRes, itemsRes] = await Promise.all([
      supabase.select("orders", {
        select: "*",
        reference_id: `eq.${row.reference_id}`,
        limit: 1,
      }),
      supabase.select("order_items", {
        select: "product_id,sku,product_name,quantity,unit_price_inr,line_total_inr",
        order_reference_id: `eq.${row.reference_id}`,
        order: "sku.asc",
      }),
    ]);
    const order = Array.isArray(orderRes.data) ? orderRes.data[0] : null;
    const items = Array.isArray(itemsRes.data) ? itemsRes.data : [];
    if (!order && items.length === 0) return row;

    return {
      ...row,
      payload_json: {
        ...payload,
        referenceId: order?.reference_id ?? payload.referenceId ?? row.reference_id,
        createdAt: order?.created_at ?? payload.createdAt,
        status: order?.status ?? payload.status ?? "pending",
        customerName: order?.customer_name ?? payload.customerName ?? "",
        customerEmail: order?.customer_email ?? payload.customerEmail ?? "",
        customerPhone: order?.customer_phone ?? payload.customerPhone ?? "",
        shippingAddress: order?.shipping_address ?? payload.shippingAddress ?? "",
        currencyPreference: order?.currency_preference ?? payload.currencyPreference ?? "INR",
        customerNotes: order?.customer_notes ?? payload.customerNotes ?? "",
        subtotalINR: order?.subtotal_inr ?? payload.subtotalINR ?? 0,
        shippingINR: order?.shipping_inr ?? payload.shippingINR ?? 0,
        totalINR: order?.total_inr ?? payload.totalINR ?? 0,
        items:
          items.length > 0
            ? items.map((i) => ({
                productId: i.product_id,
                sku: i.sku,
                productName: i.product_name,
                quantity: i.quantity,
                unitPriceINR: i.unit_price_inr,
                lineTotalINR: i.line_total_inr,
              }))
            : Array.isArray(payload.items)
              ? payload.items
              : [],
      },
    };
  }

  return {
    async fetchPendingEvents(nowIso, limit) {
      const params = new URLSearchParams();
      params.set("select", "*");
      params.set("status", "in.(pending,failed)");
      params.set("next_retry_at", `lte.${nowIso}`);
      params.set("order", "id.asc");
      params.set("limit", String(limit));
      const res = await supabase.select("sheets_sync_outbox", params);
      const rows = Array.isArray(res.data) ? res.data : [];
      const eligible = rows.filter((r) => Number(r.attempts || 0) < Number(r.max_attempts || 5));
      return Promise.all(eligible.map(hydrateOrderEventIfIncomplete));
    },
    async markProcessing(id, attempts) {
      const nowIso = new Date().toISOString();
      await supabase.update(
        "sheets_sync_outbox",
        { id: `eq.${id}` },
        { status: "processing", attempts, updated_at: nowIso },
        { returnRepresentation: false },
      );
    },
    async markSynced(id, syncedAt) {
      await supabase.update(
        "sheets_sync_outbox",
        { id: `eq.${id}` },
        { status: "synced", synced_at: syncedAt, last_error: null, updated_at: syncedAt },
        { returnRepresentation: false },
      );
    },
    async markFailed(id, message, nextRetryAt, attempts) {
      const nowIso = new Date().toISOString();
      await supabase.update(
        "sheets_sync_outbox",
        { id: `eq.${id}` },
        {
          status: "failed",
          attempts,
          last_error: String(message).slice(0, 300),
          next_retry_at: nextRetryAt ?? nowIso,
          updated_at: nowIso,
        },
        { returnRepresentation: false },
      );
    },
    async resetForReplay(eventId, nowIso) {
      const res = await supabase.update(
        "sheets_sync_outbox",
        { event_id: `eq.${eventId}` },
        { status: "pending", attempts: 0, next_retry_at: nowIso, last_error: null, updated_at: nowIso },
      );
      const row = Array.isArray(res.data) ? res.data[0] || null : null;
      return row ? hydrateOrderEventIfIncomplete(row) : null;
    },
  };
}

export function createSqliteNotificationRepository(db) {
  return {
    async insertLog(entry) {
      const nowIso = new Date().toISOString();
      const info = db
        .prepare(
          `INSERT INTO notification_log_entries
             (channel, event_type, reference_id, recipient, template_name, status, attempts, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          entry.channel || "whatsapp",
          entry.event_type,
          entry.reference_id ?? null,
          entry.recipient,
          entry.template_name,
          entry.status || "queued",
          entry.attempts ?? 0,
          nowIso,
          nowIso,
        );
      return { id: Number(info.lastInsertRowid), ...entry };
    },
    async updateLog(id, patch) {
      const nowIso = new Date().toISOString();
      const current = db.prepare("SELECT * FROM notification_log_entries WHERE id = ?").get(id);
      if (!current) return;
      db.prepare(
        `UPDATE notification_log_entries
         SET status = ?, provider_message_id = ?, attempts = ?, last_error = ?, sent_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        patch.status ?? current.status,
        patch.provider_message_id !== undefined ? patch.provider_message_id : current.provider_message_id,
        patch.attempts !== undefined ? patch.attempts : current.attempts,
        patch.last_error !== undefined ? patch.last_error : current.last_error,
        patch.sent_at !== undefined ? patch.sent_at : current.sent_at,
        nowIso,
        id,
      );
    },
    async updateLogByProviderMessageId(msgId, patch) {
      const nowIso = new Date().toISOString();
      const current = db
        .prepare("SELECT * FROM notification_log_entries WHERE provider_message_id = ?")
        .get(msgId);
      if (!current) return;
      db.prepare(
        "UPDATE notification_log_entries SET status = ?, last_error = ?, updated_at = ? WHERE id = ?",
      ).run(
        patch.status ?? current.status,
        patch.last_error !== undefined ? patch.last_error : current.last_error,
        nowIso,
        current.id,
      );
    },
  };
}

export function createSupabaseNotificationRepository(supabase) {
  return {
    async insertLog(entry) {
      const nowIso = new Date().toISOString();
      const res = await supabase.insert("notification_logs", {
        channel: entry.channel || "whatsapp",
        event_type: entry.event_type,
        reference_id: entry.reference_id ?? null,
        recipient: entry.recipient,
        template_name: entry.template_name,
        status: entry.status || "queued",
        attempts: entry.attempts ?? 0,
        created_at: nowIso,
        updated_at: nowIso,
      });
      const inserted = Array.isArray(res.data) ? res.data[0] : res.data;
      return inserted || entry;
    },
    async updateLog(id, patch) {
      const nowIso = new Date().toISOString();
      await supabase.update(
        "notification_logs",
        { id: `eq.${id}` },
        {
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.provider_message_id !== undefined
            ? { provider_message_id: patch.provider_message_id }
            : {}),
          ...(patch.attempts !== undefined ? { attempts: patch.attempts } : {}),
          ...(patch.last_error !== undefined ? { last_error: patch.last_error } : {}),
          ...(patch.sent_at !== undefined ? { sent_at: patch.sent_at } : {}),
          updated_at: nowIso,
        },
        { returnRepresentation: false },
      );
    },
    async updateLogByProviderMessageId(msgId, patch) {
      const nowIso = new Date().toISOString();
      await supabase.update(
        "notification_logs",
        { provider_message_id: `eq.${msgId}` },
        {
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.last_error !== undefined ? { last_error: patch.last_error } : {}),
          updated_at: nowIso,
        },
        { returnRepresentation: false },
      );
    },
  };
}

export function enqueueOutboxEvent(db, { entityType, referenceId, payload }) {
  const nowIso = new Date().toISOString();
  const eventId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO integration_outbox (event_id, entity_type, reference_id, payload_json, status, next_retry_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
  ).run(eventId, entityType, referenceId, JSON.stringify(payload), nowIso, nowIso, nowIso);
  return eventId;
}

export function createIntegrationRuntime(
  db,
  { storageAdapter, env = process.env, fetchImpl, whatsAppFetchImpl, allowInsecureHttp = false } = {},
) {
  const meta = storageAdapter?.meta ?? {
    activeStorageBackend: "sqlite",
    requestedBackend: "sqlite",
    supabaseConfigured: isSet(env, "SUPABASE_URL") && isSet(env, "SUPABASE_SERVICE_ROLE_KEY"),
    dbUrlConfigured: isSet(env, "SUPABASE_DB_URL"),
    fallbackReason: null,
  };
  const useSupabase = meta.activeStorageBackend === "supabase" && Boolean(storageAdapter?.supabaseClient);

  const outboxRepo = useSupabase
    ? createSupabaseOutboxRepository(storageAdapter.supabaseClient)
    : createSqliteOutboxRepository(db);
  const notificationRepo = useSupabase
    ? createSupabaseNotificationRepository(storageAdapter.supabaseClient)
    : createSqliteNotificationRepository(db);

  const driveRootFolderConfigured = isSet(env, "GOOGLE_DRIVE_ROOT_FOLDER_ID");
  const driveTokenConfigured = isSet(env, "GOOGLE_DRIVE_ACCESS_TOKEN");
  const driveConfigured = driveRootFolderConfigured && driveTokenConfigured;
  const driveRootFolderId = driveRootFolderConfigured ? env.GOOGLE_DRIVE_ROOT_FOLDER_ID.trim() : null;
  const driveClient = driveConfigured
    ? createDriveClient({
        getAccessToken: () => env.GOOGLE_DRIVE_ACCESS_TOKEN.trim(),
        ...(fetchImpl ? { fetchImpl } : {}),
      })
    : null;

  const sheetsEnvPresent =
    isSet(env, "GOOGLE_APPS_SCRIPT_WEBHOOK_URL") &&
    isSet(env, "GOOGLE_APPS_SCRIPT_SHARED_SECRET") &&
    env.GOOGLE_APPS_SCRIPT_SHARED_SECRET.trim().length >= 16;

  let sheetsWorker = null;
  let sheetsConfigError = null;
  if (sheetsEnvPresent) {
    try {
      sheetsWorker = createSheetsSyncWorker({
        webhookUrl: env.GOOGLE_APPS_SCRIPT_WEBHOOK_URL.trim(),
        sharedSecret: env.GOOGLE_APPS_SCRIPT_SHARED_SECRET.trim(),
        repository: outboxRepo,
        ...(fetchImpl ? { fetchImpl } : {}),
        allowInsecureHttp,
      });
    } catch (err) {
      sheetsConfigError = err?.message || "Invalid Google Sheets webhook URL.";
    }
  }
  const sheetsConfigured = Boolean(sheetsWorker);

  const waAccessTokenConfigured = isSet(env, "WHATSAPP_ACCESS_TOKEN");
  const waPhoneNumberIdConfigured = isSet(env, "WHATSAPP_PHONE_NUMBER_ID");
  const waBusinessAccountConfigured = isSet(env, "WHATSAPP_BUSINESS_ACCOUNT_ID");
  const waAdminNotifyNumber = env.WHATSAPP_ADMIN_NOTIFY_NUMBER?.trim() || null;
  const waWebhookVerifyConfigured = isSet(env, "WHATSAPP_WEBHOOK_VERIFY_TOKEN");
  const waWebhookSecretConfigured = isSet(env, "WHATSAPP_APP_SECRET");
  const waFetch = whatsAppFetchImpl ?? fetchImpl;

  const whatsAppClient = createWhatsAppClient({
    accessToken: env.WHATSAPP_ACCESS_TOKEN?.trim(),
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID?.trim(),
    ...(waFetch ? { fetchImpl: waFetch } : {}),
  });

  const notificationService = createNotificationService({
    whatsAppClient,
    repository: notificationRepo,
    adminNotifyNumber: waAdminNotifyNumber,
  });

  async function safeNotify(label, fn) {
    try {
      return await fn();
    } catch (err) {
      console.error(`WhatsApp notification error (${label}):`, err?.message || err);
      return { ok: false, mode: "failed", error: err?.message || "Notification dispatch failed." };
    }
  }

  async function notifyOrderCreated(order) {
    if (!waAdminNotifyNumber) return { ok: false, mode: "skipped_no_recipient" };
    return safeNotify("new_order", () => notificationService.notifyNewOrder(order));
  }

  async function notifyEnquiryCreated(kind, enquiry) {
    if (!waAdminNotifyNumber) return { ok: false, mode: "skipped_no_recipient" };
    return safeNotify("new_enquiry", () =>
      notificationService.notifyNewEnquiry({ ...enquiry, kind }),
    );
  }

  async function notifyOrderStatusUpdated(order) {
    if (!order || !order.status || order.status === "pending") {
      return { ok: false, mode: "skipped_status" };
    }
    if (!order.customer?.phone && !order.customerPhone) {
      return { ok: false, mode: "skipped_no_recipient" };
    }
    if (order.status === "confirmed") {
      return safeNotify("order_confirmed", () => notificationService.notifyOrderConfirmed(order));
    }
    return safeNotify("order_status_changed", () =>
      notificationService.notifyOrderStatusChanged(order),
    );
  }

  async function getStatus() {
    let outbox = { pending: 0, processing: 0, synced: 0, failed: 0 };
    let notifications = { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 };

    if (storageAdapter?.storage) {
      try {
        [outbox, notifications] = await Promise.all([
          storageAdapter.storage.getOutboxCounts(),
          storageAdapter.storage.getNotificationCounts(),
        ]);
      } catch (err) {
        console.error("Failed to fetch integration queue counts:", err?.message || err);
      }
    } else {
      const outboxCounts = db
        .prepare("SELECT status, COUNT(*) AS count FROM integration_outbox GROUP BY status")
        .all();
      for (const row of outboxCounts) {
        if (row.status in outbox) outbox[row.status] = Number(row.count);
      }

      const notifCounts = db
        .prepare("SELECT status, COUNT(*) AS count FROM notification_log_entries GROUP BY status")
        .all();
      for (const row of notifCounts) {
        if (row.status in notifications) notifications[row.status] = Number(row.count);
      }
    }

    const driveManifest = loadDriveManifestSummary();

    return {
      activeStorageBackend: meta.activeStorageBackend,
      supabase: {
        configured: meta.supabaseConfigured,
        requestedBackend: meta.requestedBackend,
        dbUrlConfigured: meta.dbUrlConfigured,
        fallbackReason: meta.fallbackReason,
        migrationsReady: true,
        requiredEnvVars: [
          "STORAGE_BACKEND",
          "SUPABASE_URL",
          "SUPABASE_SERVICE_ROLE_KEY",
          "SUPABASE_DB_URL",
        ],
      },
      googleDrive: {
        configured: driveConfigured,
        rootFolderConfigured: driveRootFolderConfigured,
        tokenConfigured: driveTokenConfigured,
        uploadedCount: Object.keys(loadUploadState(UPLOAD_STATE_PATH).uploaded || {}).length,
        requiredEnvVars: ["GOOGLE_DRIVE_ROOT_FOLDER_ID", "GOOGLE_DRIVE_ACCESS_TOKEN"],
        manifest: driveManifest?.summary ?? null,
      },
      googleSheets: {
        configured: sheetsConfigured,
        configError: sheetsConfigError,
        requiredEnvVars: ["GOOGLE_APPS_SCRIPT_WEBHOOK_URL", "GOOGLE_APPS_SCRIPT_SHARED_SECRET"],
        outbox,
      },
      whatsapp: {
        configured: whatsAppClient.configured,
        accessTokenConfigured: waAccessTokenConfigured,
        phoneNumberIdConfigured: waPhoneNumberIdConfigured,
        businessAccountConfigured: waBusinessAccountConfigured,
        adminNotifyConfigured: Boolean(waAdminNotifyNumber),
        webhookVerifyConfigured: waWebhookVerifyConfigured,
        webhookSecretConfigured: waWebhookSecretConfigured,
        webhookConfigured: waWebhookVerifyConfigured && waWebhookSecretConfigured,
        apiVersion: WHATSAPP_API_VERSION,
        templateCount: Object.keys(WHATSAPP_TEMPLATES).length,
        requiredEnvVars: [
          "WHATSAPP_ACCESS_TOKEN",
          "WHATSAPP_PHONE_NUMBER_ID",
          "WHATSAPP_BUSINESS_ACCOUNT_ID",
          "WHATSAPP_APP_SECRET",
          "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
          "WHATSAPP_ADMIN_NOTIFY_NUMBER",
        ],
        notifications,
      },
    };
  }

  return {
    driveConfigured,
    driveRootFolderId,
    driveClient,
    sheetsConfigured,
    sheetsWorker,
    whatsAppClient,
    waAdminNotifyNumber,
    notificationService,
    notifyOrderCreated,
    notifyEnquiryCreated,
    notifyOrderStatusUpdated,
    getWhatsAppTemplatesList,
    getStatus,
    loadDriveManifestSummary,
    loadDriveUnmappedReview,
    getDriveSeedPreview,
  };
}
