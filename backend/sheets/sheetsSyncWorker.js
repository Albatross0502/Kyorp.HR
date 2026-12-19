import crypto from "node:crypto";
import { buildSyncEnvelope } from "./schema.js";

const DEFAULT_BASE_BACKOFF_MS = 30_000; // 30s -> 60s -> 120s -> 240s -> failed
const MAX_BACKOFF_MS = 30 * 60 * 1000;  // cap at 30 minutes
const DEFAULT_TIMEOUT_MS = 15_000;

export function validateWebhookUrl(webhookUrl, { allowInsecureHttp = false } = {}) {
  const raw = String(webhookUrl ?? "").trim();
  if (!raw) {
    throw new Error("createSheetsSyncWorker requires webhookUrl.");
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("GOOGLE_APPS_SCRIPT_WEBHOOK_URL must be a valid URL.");
  }
  if (parsed.protocol !== "https:" && !(allowInsecureHttp && parsed.protocol === "http:")) {
    throw new Error("GOOGLE_APPS_SCRIPT_WEBHOOK_URL must use HTTPS.");
  }
  return parsed.toString();
}

/**
 * Computes HMAC-SHA256 webhook signature over `${timestamp}.${rawBody}`.
 */
export function signWebhookPayload(rawBody, timestamp, secret) {
  if (!secret || String(secret).length < 16) {
    throw new Error("GOOGLE_APPS_SCRIPT_SHARED_SECRET must be at least 16 characters.");
  }
  return crypto
    .createHmac("sha256", String(secret))
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
}

/**
 * Constant-time verification helper (mirrors Apps Script verification logic).
 */
export function verifyWebhookSignature(rawBody, timestamp, signatureHex, secret, { maxSkewSec = 300, nowMs = Date.now() } = {}) {
  const tsMs = Number(timestamp) * 1000;
  if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > maxSkewSec * 1000) {
    return false;
  }
  const expected = signWebhookPayload(rawBody, timestamp, secret);
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(String(signatureHex ?? ""), "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Computes bounded exponential backoff with small jitter.
 */
export function computeNextRetryIso(attempts, { baseBackoffMs = DEFAULT_BASE_BACKOFF_MS, nowMs = Date.now(), jitterMs = Math.floor(Math.random() * 5_000) } = {}) {
  const delay = Math.min(MAX_BACKOFF_MS, baseBackoffMs * 2 ** Math.max(0, attempts - 1)) + jitterMs;
  return new Date(nowMs + delay).toISOString();
}

/**
 * Server-side Google Sheets outbox sync worker.
 *
 * Primary database (Supabase PostgreSQL `public.sheets_sync_outbox` or SQLite
 * `integration_outbox`) remains the source of truth. This worker drains
 * pending/retryable events idempotently to the Google Apps Script webhook URL.
 */
export function createSheetsSyncWorker({
  webhookUrl,
  sharedSecret,
  repository,
  fetchImpl = globalThis.fetch,
  baseBackoffMs = DEFAULT_BASE_BACKOFF_MS,
  batchSize = 20,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  allowInsecureHttp = false,
} = {}) {
  const validatedUrl = validateWebhookUrl(webhookUrl, { allowInsecureHttp });
  if (!sharedSecret || String(sharedSecret).length < 16) {
    throw new Error("createSheetsSyncWorker requires sharedSecret (>= 16 chars).");
  }
  if (!repository) throw new Error("createSheetsSyncWorker requires an outbox repository.");
  if (typeof fetchImpl !== "function") throw new Error("A fetch implementation is required.");

  async function postSignedEnvelope(envelope, nowMs) {
    const rawBody = JSON.stringify(envelope);
    const timestamp = String(Math.floor(nowMs / 1000));
    const signature = signWebhookPayload(rawBody, timestamp, sharedSecret);
    const wirePayload = JSON.stringify({
      _body: rawBody,
      _ts: timestamp,
      _sig: signature,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(100, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));

    try {
      const res = await fetchImpl(validatedUrl, {
        method: "POST",
        redirect: "follow",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Kyorp-Timestamp": timestamp,
          "X-Kyorp-Signature": signature,
          "X-Kyorp-Event-Id": String(envelope.eventId),
        },
        body: wirePayload,
        signal: controller.signal,
      });

      const bodyText = await res.text().catch(() => "");
      let parsed = null;
      try {
        parsed = bodyText ? JSON.parse(bodyText) : null;
      } catch {
        parsed = null;
      }
      return { res, bodyText, parsed };
    } catch (err) {
      if (err?.name === "AbortError") {
        throw new Error(`Sheets webhook request timed out after ${timeoutMs}ms.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function processEvent(event, nowMs = Date.now()) {
    const attemptNum = Number(event.attempts ?? 0) + 1;
    const maxAttempts = Number(event.max_attempts ?? 5);

    const envelope = buildSyncEnvelope({
      eventId: event.event_id,
      entityType: event.entity_type,
      referenceId: event.reference_id,
      payload: event.payload_json,
      nowIso: new Date(nowMs).toISOString(),
    });

    await repository.markProcessing(event.id, attemptNum);

    try {
      const { res, bodyText, parsed } = await postSignedEnvelope(envelope, nowMs);

      if (res.ok && parsed && parsed.ok === true) {
        // Both fresh writes and duplicate detections are idempotent success.
        const outcome = parsed.status || "synced";
        await repository.markSynced(event.id, new Date(nowMs).toISOString(), outcome);
        return { eventId: event.event_id, referenceId: event.reference_id, status: "synced", outcome };
      }

      throw new Error(`Sheets webhook HTTP ${res.status}: ${(parsed?.error || bodyText || "invalid response").slice(0, 240)}`);
    } catch (err) {
      const message = err?.message || String(err);
      const exhausted = attemptNum >= maxAttempts;
      const nextRetryAt = exhausted ? null : computeNextRetryIso(attemptNum, { baseBackoffMs, nowMs });
      await repository.markFailed(event.id, message, nextRetryAt, attemptNum);
      return {
        eventId: event.event_id,
        referenceId: event.reference_id,
        status: exhausted ? "dead_letter" : "retry_scheduled",
        attempts: attemptNum,
        error: message,
        nextRetryAt,
      };
    }
  }

  async function pingWebhook(nowMs = Date.now()) {
    const checkedAt = new Date(nowMs).toISOString();
    const envelope = {
      eventId: `ping-${crypto.randomUUID()}`,
      entityType: "ping",
      referenceId: "HEALTH",
      occurredAt: checkedAt,
    };
    const { res, bodyText, parsed } = await postSignedEnvelope(envelope, nowMs);
    if (!res.ok || !parsed || parsed.ok !== true) {
      throw new Error(
        `Sheets webhook verification failed (HTTP ${res.status}): ${(parsed?.error || bodyText || "invalid response").slice(0, 200)}`,
      );
    }
    return {
      verified: true,
      checkedAt,
      status: parsed.status || "pong",
      allTabsPresent: Boolean(parsed.allTabsPresent),
      tabs: parsed.tabs && typeof parsed.tabs === "object" ? parsed.tabs : {},
    };
  }

  async function drainOnce(nowMs = Date.now()) {
    const events = await repository.fetchPendingEvents(new Date(nowMs).toISOString(), batchSize);
    const results = [];
    for (const ev of events) {
      results.push(await processEvent(ev, nowMs));
    }
    return {
      processed: results.length,
      synced: results.filter((r) => r.status === "synced").length,
      retryScheduled: results.filter((r) => r.status === "retry_scheduled").length,
      deadLetter: results.filter((r) => r.status === "dead_letter").length,
      results,
    };
  }

  async function replayEvent(eventId, nowMs = Date.now()) {
    const event = await repository.resetForReplay(eventId, new Date(nowMs).toISOString());
    if (!event) {
      const err = new Error(`Outbox event "${eventId}" not found.`);
      err.code = "EVENT_NOT_FOUND";
      throw err;
    }
    return processEvent(event, nowMs);
  }

  return { drainOnce, processEvent, replayEvent, pingWebhook };
}
