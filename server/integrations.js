import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSheetsSyncWorker } from "../backend/sheets/sheetsSyncWorker.js";
import { createWhatsAppClient } from "../backend/whatsapp/whatsappClient.js";
import { createNotificationService } from "../backend/whatsapp/notificationService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MANIFEST_PATH = path.resolve(__dirname, "../backend/drive/manifest.json");

function isSet(envName) {
  return Boolean(process.env[envName] && process.env[envName].trim().length > 0);
}

export function loadDriveManifestSummary() {
  try {
    if (!fs.existsSync(MANIFEST_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
    return {
      generatedAt: raw.generatedAt ?? null,
      summary: raw.summary ?? null,
      skippedNonMedia: Array.isArray(raw.skippedNonMedia) ? raw.skippedNonMedia : [],
    };
  } catch {
    return null;
  }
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

export function enqueueOutboxEvent(db, { entityType, referenceId, payload }) {
  const nowIso = new Date().toISOString();
  const eventId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO integration_outbox (event_id, entity_type, reference_id, payload_json, status, next_retry_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)`,
  ).run(eventId, entityType, referenceId, JSON.stringify(payload), nowIso, nowIso, nowIso);
  return eventId;
}

export function createIntegrationRuntime(db) {
  const outboxRepo = createSqliteOutboxRepository(db);
  const notificationRepo = createSqliteNotificationRepository(db);

  const sheetsConfigured =
    isSet("GOOGLE_APPS_SCRIPT_WEBHOOK_URL") &&
    isSet("GOOGLE_APPS_SCRIPT_SHARED_SECRET") &&
    process.env.GOOGLE_APPS_SCRIPT_SHARED_SECRET.trim().length >= 16;

  const sheetsWorker = sheetsConfigured
    ? createSheetsSyncWorker({
        webhookUrl: process.env.GOOGLE_APPS_SCRIPT_WEBHOOK_URL.trim(),
        sharedSecret: process.env.GOOGLE_APPS_SCRIPT_SHARED_SECRET.trim(),
        repository: outboxRepo,
      })
    : null;

  const whatsAppClient = createWhatsAppClient({
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN?.trim(),
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID?.trim(),
  });

  const notificationService = createNotificationService({
    whatsAppClient,
    repository: notificationRepo,
    adminNotifyNumber: process.env.WHATSAPP_ADMIN_NOTIFY_NUMBER?.trim() || null,
  });

  function getStatus() {
    const outboxCounts = db
      .prepare(
        `SELECT status, COUNT(*) AS count FROM integration_outbox GROUP BY status`,
      )
      .all();
    const outbox = { pending: 0, processing: 0, synced: 0, failed: 0 };
    for (const row of outboxCounts) {
      if (row.status in outbox) outbox[row.status] = Number(row.count);
    }

    const notifCounts = db
      .prepare(
        `SELECT status, COUNT(*) AS count FROM notification_log_entries GROUP BY status`,
      )
      .all();
    const notifications = { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 };
    for (const row of notifCounts) {
      if (row.status in notifications) notifications[row.status] = Number(row.count);
    }

    const driveManifest = loadDriveManifestSummary();

    return {
      activeStorageBackend: "sqlite",
      supabase: {
        configured: isSet("SUPABASE_URL") && isSet("SUPABASE_SERVICE_ROLE_KEY"),
        migrationsReady: true,
        requiredEnvVars: ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_DB_URL"],
      },
      googleDrive: {
        configured: isSet("GOOGLE_DRIVE_ROOT_FOLDER_ID"),
        requiredEnvVars: ["GOOGLE_DRIVE_ROOT_FOLDER_ID", "GOOGLE_DRIVE_ACCESS_TOKEN"],
        manifest: driveManifest?.summary ?? null,
      },
      googleSheets: {
        configured: sheetsConfigured,
        requiredEnvVars: ["GOOGLE_APPS_SCRIPT_WEBHOOK_URL", "GOOGLE_APPS_SCRIPT_SHARED_SECRET"],
        outbox,
      },
      whatsapp: {
        configured: whatsAppClient.configured,
        adminNotifyConfigured: isSet("WHATSAPP_ADMIN_NOTIFY_NUMBER"),
        webhookConfigured: isSet("WHATSAPP_WEBHOOK_VERIFY_TOKEN") && isSet("WHATSAPP_APP_SECRET"),
        requiredEnvVars: [
          "WHATSAPP_ACCESS_TOKEN",
          "WHATSAPP_PHONE_NUMBER_ID",
          "WHATSAPP_APP_SECRET",
          "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
          "WHATSAPP_ADMIN_NOTIFY_NUMBER",
        ],
        notifications,
      },
    };
  }

  return {
    sheetsConfigured,
    sheetsWorker,
    whatsAppClient,
    notificationService,
    getStatus,
    loadDriveManifestSummary,
  };
}
