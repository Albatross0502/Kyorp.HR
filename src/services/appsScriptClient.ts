import { auth, FIREBASE_META } from "./firebase";
import { expandOutboxPayloadForAppsScript, isValidAppsScriptUrl } from "./firebaseLogic";

export interface AppsScriptPingResult {
  readonly ok: true;
  readonly verified: true;
  readonly status: string;
  readonly allTabsPresent: boolean;
  readonly tabs: Record<string, number>;
  readonly checkedAt: string;
  readonly whatsappConfigured?: boolean;
}

export interface AppsScriptEventResponse {
  readonly ok: boolean;
  readonly status?: string;
  readonly outcome?: string;
  readonly error?: string;
}

async function getAdminIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("Please sign in with your admin Google account first.");
  }
  return user.getIdToken();
}

/**
 * Sends a CORS-simple POST (text/plain JSON) directly to the deployed
 * Google Apps Script Web App (/exec). Zero browser preflight required and
 * zero secret keys stored in frontend code — verified via Firebase ID token.
 */
async function postToAppsScript<T>(
  webhookUrl: string,
  body: Record<string, unknown>,
  timeoutMs = 15000,
): Promise<T> {
  const url = webhookUrl.trim();
  if (!isValidAppsScriptUrl(url)) {
    throw new Error("Please enter a valid Google Apps Script Web App URL ending in /exec.");
  }

  const idToken = await getAdminIdToken();
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=utf-8",
      },
      body: JSON.stringify({
        ...body,
        _idToken: idToken,
        _apiKey: FIREBASE_META.webApiKey,
      }),
      signal: controller.signal,
    });

    const text = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(
        "Apps Script returned an unexpected response (check that Web App access is set to 'Anyone' and URL ends in /exec).",
      );
    }

    if (!response.ok || parsed.ok === false) {
      throw new Error(typeof parsed.error === "string" ? parsed.error : `Apps Script error (${response.status}).`);
    }

    return parsed as T;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error("Google Apps Script request timed out after 15 seconds.");
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export const appsScriptClient = {
  async ping(webhookUrl: string): Promise<AppsScriptPingResult> {
    const res = await postToAppsScript<{
      ok: true;
      status: string;
      allTabsPresent: boolean;
      tabs: Record<string, number>;
      checkedAt: string;
      whatsappConfigured?: boolean;
    }>(webhookUrl, { entityType: "ping" });

    return {
      ok: true,
      verified: true,
      status: res.status || "pong",
      allTabsPresent: Boolean(res.allTabsPresent),
      tabs: res.tabs || {},
      checkedAt: res.checkedAt || new Date().toISOString(),
      whatsappConfigured: Boolean(res.whatsappConfigured),
    };
  },

  async pushOutboxEvent(
    webhookUrl: string,
    event: {
      eventId: string;
      entityType: "order" | "order_status" | "institutional" | "contact" | "newsletter";
      referenceId: string;
      payload: Record<string, unknown>;
    },
  ): Promise<AppsScriptEventResponse> {
    const expandedPayload = expandOutboxPayloadForAppsScript(event.payload);
    return postToAppsScript<AppsScriptEventResponse>(webhookUrl, {
      eventId: event.eventId,
      entityType: event.entityType,
      referenceId: event.referenceId,
      ...expandedPayload,
    });
  },

  async sendWhatsAppTest(webhookUrl: string): Promise<AppsScriptEventResponse> {
    return postToAppsScript<AppsScriptEventResponse>(webhookUrl, {
      entityType: "whatsapp_test",
      referenceId: "KY-ADMIN-TEST",
    });
  },

  async uploadProductPhotoToDrive(
    webhookUrl: string,
    params: {
      folderId?: string;
      fileName: string;
      mimeType: string;
      base64Data: string;
    },
  ): Promise<{ ok: true; fileId: string; fileName: string; imageUrl: string }> {
    try {
      const res = await postToAppsScript<{
        ok: true;
        fileId: string;
        fileName: string;
        imageUrl: string;
      }>(
        webhookUrl,
        {
          entityType: "drive_upload",
          ...(params.folderId ? { folderId: params.folderId } : {}),
          fileName: params.fileName,
          mimeType: params.mimeType,
          base64Data: params.base64Data,
        },
        30000,
      );
      if (!res.imageUrl || typeof res.imageUrl !== "string") {
        throw new Error("Apps Script did not return an uploaded image link.");
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes("unsupported entitytype")) {
        throw new Error(
          "Your Google Apps Script needs the updated code to upload photos directly. Paste the updated KyorpFirebaseSync.gs and deploy a New version.",
        );
      }
      throw err;
    }
  },
};
