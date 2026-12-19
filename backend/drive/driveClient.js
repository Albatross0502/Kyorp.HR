import crypto from "node:crypto";
import {
  DRIVE_FOLDER_MIME,
  DRIVE_FOLDER_NAMES,
  MEDIA_LIMITS,
  assertValidDivisionId,
  assertValidSku,
  escapeDriveQueryValue,
  getDriveMediaUrls,
} from "./config.js";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const FILE_FIELDS = "id,name,mimeType,size,md5Checksum,parents,appProperties,trashed,createdTime,modifiedTime,webViewLink";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status) {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/**
 * Lightweight, zero-dependency Google Drive API v3 client.
 * Requires a caller-supplied OAuth Bearer access token (never hardcoded).
 */
export function createDriveClient({
  getAccessToken,
  fetchImpl = globalThis.fetch,
  maxRetryAttempts = MEDIA_LIMITS.maxRetryAttempts,
  baseBackoffMs = MEDIA_LIMITS.baseBackoffMs,
  timeoutMs = 30_000,
} = {}) {
  if (typeof getAccessToken !== "function") {
    throw new Error("createDriveClient requires a getAccessToken() function.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required.");
  }

  const folderCache = new Map();

  async function authorizedFetch(url, options = {}) {
    let lastError;
    for (let attempt = 1; attempt <= maxRetryAttempts; attempt++) {
      const token = await getAccessToken();
      if (!token) {
        throw new Error("Missing Google Drive OAuth access token.");
      }

      const headers = new Headers(options.headers || {});
      headers.set("Authorization", `Bearer ${token}`);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(100, Number(timeoutMs) || 30_000));
      let res;
      try {
        res = await fetchImpl(url, { ...options, headers, signal: controller.signal });
      } catch (err) {
        if (err?.name === "AbortError") {
          lastError = new Error(`Google Drive API request timed out after ${timeoutMs}ms.`);
          if (attempt < maxRetryAttempts) {
            await sleep(baseBackoffMs * 2 ** (attempt - 1));
            continue;
          }
          throw lastError;
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }

      if (res.ok) return res;

      if (isRetryableStatus(res.status) && attempt < maxRetryAttempts) {
        const jitter = Math.floor(Math.random() * 150);
        await sleep(baseBackoffMs * 2 ** (attempt - 1) + jitter);
        continue;
      }

      const text = await res.text().catch(() => "");
      lastError = new Error(`Google Drive API error (${res.status}): ${text.slice(0, 300)}`);
      lastError.status = res.status;
      throw lastError;
    }
    throw lastError;
  }

  async function findFolderByName(name, parentId = null) {
    const clauses = [
      `mimeType = '${DRIVE_FOLDER_MIME}'`,
      `name = '${escapeDriveQueryValue(name)}'`,
      "trashed = false",
    ];
    if (parentId) {
      clauses.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
    }
    const q = encodeURIComponent(clauses.join(" and "));
    const res = await authorizedFetch(`${DRIVE_API_BASE}/files?q=${q}&fields=files(id,name,parents)&pageSize=5`);
    const data = await res.json();
    return Array.isArray(data.files) && data.files.length > 0 ? data.files[0] : null;
  }

  async function ensureFolder(name, parentId = null) {
    const cacheKey = `${parentId ?? "ROOT"}::${name}`;
    if (folderCache.has(cacheKey)) {
      return folderCache.get(cacheKey);
    }

    const existing = await findFolderByName(name, parentId);
    if (existing?.id) {
      folderCache.set(cacheKey, existing.id);
      return existing.id;
    }

    const metadata = {
      name,
      mimeType: DRIVE_FOLDER_MIME,
      ...(parentId ? { parents: [parentId] } : {}),
    };
    const res = await authorizedFetch(`${DRIVE_API_BASE}/files?fields=id,name`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(metadata),
    });
    const created = await res.json();
    folderCache.set(cacheKey, created.id);
    return created.id;
  }

  async function ensureProductFolders({ rootFolderId, divisionId, sku }) {
    const safeDivision = assertValidDivisionId(divisionId);
    const safeSku = assertValidSku(sku);

    const rootId = rootFolderId || (await ensureFolder(DRIVE_FOLDER_NAMES.root, null));
    const divisionsId = await ensureFolder(DRIVE_FOLDER_NAMES.divisions, rootId);
    const divisionFolderId = await ensureFolder(safeDivision, divisionsId);
    const skuFolderId = await ensureFolder(safeSku, divisionFolderId);
    const imagesFolderId = await ensureFolder(DRIVE_FOLDER_NAMES.images, skuFolderId);
    const videosFolderId = await ensureFolder(DRIVE_FOLDER_NAMES.videos, skuFolderId);

    return {
      rootFolderId: rootId,
      divisionFolderId,
      skuFolderId,
      imagesFolderId,
      videosFolderId,
    };
  }

  async function ensureSpecialFolder({ rootFolderId, key }) {
    const name = DRIVE_FOLDER_NAMES[key];
    if (!name) throw new Error(`Unknown special folder key "${key}".`);
    const rootId = rootFolderId || (await ensureFolder(DRIVE_FOLDER_NAMES.root, null));
    return ensureFolder(name, rootId);
  }

  function sanitizeAppProperties(props = {}) {
    const out = {};
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null) continue;
      out[String(k).slice(0, 64)] = String(v).slice(0, 120);
    }
    return out;
  }

  async function uploadMultipart({ fileName, mimeType, buffer, parentId, appProperties }) {
    const boundary = `kyorp_${crypto.randomBytes(12).toString("hex")}`;
    const metadata = {
      name: fileName,
      mimeType,
      ...(parentId ? { parents: [parentId] } : {}),
      ...(appProperties ? { appProperties: sanitizeAppProperties(appProperties) } : {}),
    };

    const preamble = Buffer.from(
      `--${boundary}\r\n` +
        "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: ${mimeType}\r\n\r\n`,
      "utf8",
    );
    const epilogue = Buffer.from(`\r\n--${boundary}--`, "utf8");
    const body = Buffer.concat([preamble, buffer, epilogue]);

    const res = await authorizedFetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    return res.json();
  }

  async function uploadResumable({ fileName, mimeType, buffer, parentId, appProperties }) {
    const metadata = {
      name: fileName,
      mimeType,
      ...(parentId ? { parents: [parentId] } : {}),
      ...(appProperties ? { appProperties: sanitizeAppProperties(appProperties) } : {}),
    };

    const initRes = await authorizedFetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": mimeType,
          "X-Upload-Content-Length": String(buffer.length),
        },
        body: JSON.stringify(metadata),
      },
    );

    const sessionUri = initRes.headers.get("location");
    if (!sessionUri) {
      throw new Error("Google Drive resumable upload did not return a Location header.");
    }

    const putRes = await authorizedFetch(sessionUri, {
      method: "PUT",
      headers: {
        "Content-Type": mimeType,
        "Content-Length": String(buffer.length),
      },
      body: buffer,
    });
    return putRes.json();
  }

  async function uploadMediaFile({ fileName, mimeType, data, parentId, appProperties }) {
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const useResumable = buffer.length > MEDIA_LIMITS.multipartThresholdBytes;
    const file = useResumable
      ? await uploadResumable({ fileName, mimeType, buffer, parentId, appProperties })
      : await uploadMultipart({ fileName, mimeType, buffer, parentId, appProperties });
    return {
      ...file,
      uploadMode: useResumable ? "resumable" : "multipart",
      urls: getDriveMediaUrls(file.id),
    };
  }

  /**
   * Replaces file bytes IN PLACE so the stable Google Drive file ID never changes.
   */
  async function replaceMediaFile({ fileId, mimeType, data, newFileName, appProperties }) {
    const safeId = encodeURIComponent(String(fileId ?? "").trim());
    if (!safeId) throw new Error("fileId is required for replacement.");
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);

    // 1. Update binary bytes while preserving file ID
    const uploadRes = await authorizedFetch(
      `${DRIVE_UPLOAD_BASE}/files/${safeId}?uploadType=media&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": mimeType,
          "Content-Length": String(buffer.length),
        },
        body: buffer,
      },
    );
    let updated = await uploadRes.json();

    // 2. Optionally update filename / appProperties metadata
    if (newFileName || appProperties) {
      const metaRes = await authorizedFetch(
        `${DRIVE_API_BASE}/files/${safeId}?fields=${encodeURIComponent(FILE_FIELDS)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(newFileName ? { name: newFileName } : {}),
            ...(appProperties ? { appProperties: sanitizeAppProperties(appProperties) } : {}),
          }),
        },
      );
      updated = await metaRes.json();
    }

    return { ...updated, urls: getDriveMediaUrls(updated.id) };
  }

  /**
   * Safe delete: defaults to moving file into Trash (trashed = true).
   * Hard delete requires explicit `{ permanent: true }`.
   */
  async function deleteMediaFile(fileId, { permanent = false } = {}) {
    const safeId = encodeURIComponent(String(fileId ?? "").trim());
    if (!safeId) throw new Error("fileId is required for deletion.");

    if (permanent) {
      await authorizedFetch(`${DRIVE_API_BASE}/files/${safeId}`, { method: "DELETE" });
      return { id: String(fileId).trim(), deleted: true, permanent: true };
    }

    const res = await authorizedFetch(`${DRIVE_API_BASE}/files/${safeId}?fields=id,trashed`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashed: true }),
    });
    const result = await res.json();
    return { id: result.id, deleted: true, permanent: false, trashed: Boolean(result.trashed) };
  }

  async function grantPublicReadPermission(fileId) {
    const safeId = encodeURIComponent(String(fileId ?? "").trim());
    const res = await authorizedFetch(`${DRIVE_API_BASE}/files/${safeId}/permissions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "reader", type: "anyone" }),
    });
    return res.json();
  }

  async function getFileMetadata(fileId) {
    const safeId = encodeURIComponent(String(fileId ?? "").trim());
    const res = await authorizedFetch(
      `${DRIVE_API_BASE}/files/${safeId}?fields=${encodeURIComponent(FILE_FIELDS)}`,
    );
    const meta = await res.json();
    return { ...meta, urls: getDriveMediaUrls(meta.id) };
  }

  async function listFolderFiles(folderId, { pageSize = 100 } = {}) {
    const q = encodeURIComponent(`'${escapeDriveQueryValue(folderId)}' in parents and trashed = false`);
    const res = await authorizedFetch(
      `${DRIVE_API_BASE}/files?q=${q}&fields=files(${encodeURIComponent(FILE_FIELDS)})&pageSize=${Math.min(1000, Math.max(1, pageSize))}`,
    );
    const data = await res.json();
    return (data.files || []).map((f) => ({ ...f, urls: getDriveMediaUrls(f.id) }));
  }

  async function verifyRootFolder(rootFolderId) {
    const safeId = encodeURIComponent(String(rootFolderId ?? "").trim());
    if (!safeId) {
      throw new Error("GOOGLE_DRIVE_ROOT_FOLDER_ID is required to verify Drive connectivity.");
    }
    const res = await authorizedFetch(
      `${DRIVE_API_BASE}/files/${safeId}?fields=id,name,mimeType,trashed`,
    );
    const meta = await res.json();
    if (meta.mimeType !== DRIVE_FOLDER_MIME) {
      throw new Error("GOOGLE_DRIVE_ROOT_FOLDER_ID does not point to a Google Drive folder.");
    }
    if (meta.trashed) {
      throw new Error("GOOGLE_DRIVE_ROOT_FOLDER_ID points to a trashed folder.");
    }
    const children = await listFolderFiles(meta.id, { pageSize: 50 });
    return {
      verified: true,
      checkedAt: new Date().toISOString(),
      rootFolderId: meta.id,
      folderName: meta.name,
      subfolders: children.filter((f) => f.mimeType === DRIVE_FOLDER_MIME).map((f) => f.name),
      directChildrenCount: children.length,
    };
  }

  return {
    ensureFolder,
    ensureProductFolders,
    ensureSpecialFolder,
    uploadMediaFile,
    replaceMediaFile,
    deleteMediaFile,
    grantPublicReadPermission,
    getFileMetadata,
    listFolderFiles,
    verifyRootFolder,
  };
}
