import crypto from "node:crypto";
import { WHATSAPP_API_VERSION } from "./templates.js";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function constantTimeStringEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8");
  const bufB = Buffer.from(String(b ?? ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies Meta webhook GET handshake (`hub.mode`, `hub.verify_token`, `hub.challenge`).
 */
export function verifyWebhookSubscription(query = {}, expectedVerifyToken) {
  if (!expectedVerifyToken || String(expectedVerifyToken).length < 12) {
    throw new Error("WHATSAPP_WEBHOOK_VERIFY_TOKEN must be at least 12 characters.");
  }
  const mode = String(query["hub.mode"] ?? "");
  const token = String(query["hub.verify_token"] ?? "");
  const challenge = String(query["hub.challenge"] ?? "");

  if (mode === "subscribe" && constantTimeStringEqual(token, expectedVerifyToken)) {
    return { verified: true, challenge };
  }
  return { verified: false, challenge: null };
}

/**
 * Verifies Meta incoming webhook POST signature (`X-Hub-Signature-256: sha256=<hex>`).
 */
export function verifyMetaSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret || !signatureHeader || !String(signatureHeader).startsWith("sha256=")) {
    return false;
  }
  const expectedHex = crypto
    .createHmac("sha256", String(appSecret))
    .update(rawBody, "utf8")
    .digest("hex");
  const receivedHex = String(signatureHeader).slice("sha256=".length).toLowerCase();
  const a = Buffer.from(expectedHex, "hex");
  const b = Buffer.from(receivedHex, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Safely extracts delivery status updates from Meta webhook payloads.
 */
export function extractStatusUpdates(webhookBody) {
  const updates = [];
  const entries = Array.isArray(webhookBody?.entry) ? webhookBody.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const statuses = Array.isArray(change?.value?.statuses) ? change.value.statuses : [];
      for (const st of statuses) {
        if (!st?.id || !st?.status) continue;
        const allowed = new Set(["sent", "delivered", "read", "failed"]);
        if (!allowed.has(st.status)) continue;
        updates.push({
          providerMessageId: String(st.id),
          status: st.status,
          recipient: st.recipient_id ? String(st.recipient_id) : null,
          errorMessage: Array.isArray(st.errors) && st.errors[0]
            ? `${st.errors[0].code ?? ""} ${st.errors[0].title ?? st.errors[0].message ?? ""}`.trim()
            : null,
          timestamp: st.timestamp ? new Date(Number(st.timestamp) * 1000).toISOString() : new Date().toISOString(),
        });
      }
    }
  }
  return updates;
}

/**
 * Lightweight Meta WhatsApp Business Cloud API client (zero external dependencies).
 * Requires runtime-injected credentials from server environment variables only.
 */
export function createWhatsAppClient({
  accessToken,
  phoneNumberId,
  apiVersion = WHATSAPP_API_VERSION,
  fetchImpl = globalThis.fetch,
  maxRetryAttempts = 3,
  baseBackoffMs = 500,
  timeoutMs = 15_000,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required.");
  }

  const configured = Boolean(accessToken && phoneNumberId);

  async function fetchWithTimeout(url, init) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function sendPayload(payload) {
    if (!configured) {
      return {
        ok: false,
        mode: "unconfigured",
        error: "WhatsApp Cloud API credentials are not configured on the server.",
      };
    }

    const url = `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;

    for (let attempt = 1; attempt <= maxRetryAttempts; attempt++) {
      let res;
      try {
        res = await fetchWithTimeout(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        const isAbort = err?.name === "AbortError";
        if (attempt < maxRetryAttempts) {
          const jitter = Math.floor(Math.random() * 150);
          await sleep(baseBackoffMs * 2 ** (attempt - 1) + jitter);
          continue;
        }
        return {
          ok: false,
          mode: "failed",
          error: isAbort
            ? `WhatsApp API request timed out after ${timeoutMs}ms.`
            : String(err?.message || "Network error calling WhatsApp API.").slice(0, 300),
        };
      }

      const bodyText = await res.text().catch(() => "");
      let parsed = null;
      try {
        parsed = bodyText ? JSON.parse(bodyText) : null;
      } catch {
        parsed = null;
      }

      if (res.ok) {
        const msgId = parsed?.messages?.[0]?.id ?? null;
        return { ok: true, mode: "sent", providerMessageId: msgId, raw: parsed };
      }

      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < maxRetryAttempts) {
        const jitter = Math.floor(Math.random() * 150);
        await sleep(baseBackoffMs * 2 ** (attempt - 1) + jitter);
        continue;
      }

      const errMsg = parsed?.error?.message || bodyText || `HTTP ${res.status}`;
      return { ok: false, mode: "failed", status: res.status, error: String(errMsg).slice(0, 300) };
    }

    return { ok: false, mode: "failed", error: "Exhausted retry attempts." };
  }

  /**
   * Performs a read-only Graph API lookup on the configured Phone Number ID
   * to verify credentials without sending a paid template message.
   */
  async function verifyConnection() {
    if (!configured) {
      return {
        ok: false,
        mode: "unconfigured",
        error: "WhatsApp Cloud API credentials are not configured on the server.",
      };
    }

    const url = `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}?fields=id,display_phone_number,verified_name,quality_rating`;
    let res;
    try {
      res = await fetchWithTimeout(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
    } catch (err) {
      const isAbort = err?.name === "AbortError";
      return {
        ok: false,
        mode: "failed",
        error: isAbort
          ? `WhatsApp API verification timed out after ${timeoutMs}ms.`
          : String(err?.message || "Network error verifying WhatsApp API.").slice(0, 300),
      };
    }

    const bodyText = await res.text().catch(() => "");
    let parsed = null;
    try {
      parsed = bodyText ? JSON.parse(bodyText) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const errMsg = parsed?.error?.message || bodyText || `HTTP ${res.status}`;
      return {
        ok: false,
        mode: "failed",
        status: res.status,
        error: String(errMsg).slice(0, 300),
      };
    }

    return {
      ok: true,
      verified: true,
      checkedAt: new Date().toISOString(),
      apiVersion,
      phoneNumberId: String(parsed?.id ?? phoneNumberId),
      displayPhoneNumber: parsed?.display_phone_number ? String(parsed.display_phone_number) : null,
      verifiedName: parsed?.verified_name ? String(parsed.verified_name) : null,
      qualityRating: parsed?.quality_rating ? String(parsed.quality_rating) : null,
    };
  }

  return { configured, sendPayload, verifyConnection };
}
