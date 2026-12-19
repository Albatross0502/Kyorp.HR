export const DRIVE_SCOPES = Object.freeze([
  "https://www.googleapis.com/auth/drive.file",
]);

export const DRIVE_FOLDER_NAMES = Object.freeze({
  root: "KYORP_MEDIA",
  divisions: "divisions",
  images: "images",
  videos: "videos",
  brandReels: "brand-reels",
  stagingUnmapped: "staging-unmapped",
});

export const ALLOWED_IMAGE_MIME_TYPES = Object.freeze([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const ALLOWED_VIDEO_MIME_TYPES = Object.freeze([
  "video/mp4",
  "video/webm",
]);

export const MEDIA_LIMITS = Object.freeze({
  maxImageBytes: 15 * 1024 * 1024,      // 15 MB per image
  maxVideoBytes: 250 * 1024 * 1024,     // 250 MB per video
  multipartThresholdBytes: 5 * 1024 * 1024, // Drive API recommends resumable > 5 MB
  defaultBatchSize: 25,
  defaultConcurrency: 2,
  maxRetryAttempts: 3,
  baseBackoffMs: 500,
});

export const DRIVE_FOLDER_MIME = "application/vnd.google-apps.folder";

/**
 * Escapes user/catalog strings for Google Drive v3 search query literals (`q`).
 */
export function escapeDriveQueryValue(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'");
}

/**
 * Returns canonical stable URLs derived strictly from Google Drive file ID.
 */
export function getDriveMediaUrls(driveFileId) {
  const id = encodeURIComponent(String(driveFileId ?? "").trim());
  if (!id) {
    throw new Error("driveFileId is required.");
  }
  return {
    driveFileId: String(driveFileId).trim(),
    viewUrl: `https://drive.google.com/file/d/${id}/view`,
    downloadUrl: `https://drive.google.com/uc?export=download&id=${id}`,
    thumbnailUrl: `https://drive.google.com/thumbnail?id=${id}&sz=w1200`,
    embedUrl: `https://drive.google.com/file/d/${id}/preview`,
  };
}

/**
 * Validates product SKU (strict 3-digit zero-padded string).
 */
export function assertValidSku(sku) {
  const normalized = String(sku ?? "").trim();
  if (!/^\d{3}$/.test(normalized)) {
    throw new Error(`Invalid SKU "${normalized}". Expected 3-digit zero-padded string (e.g. "076").`);
  }
  return normalized;
}

/**
 * Validates division slug.
 */
export function assertValidDivisionId(divisionId) {
  const normalized = String(divisionId ?? "").trim();
  if (!/^[a-z0-9-]+$/.test(normalized)) {
    throw new Error(`Invalid divisionId "${normalized}".`);
  }
  return normalized;
}

/**
 * Validates media kind, MIME type, and byte length.
 */
export function assertValidMediaFile({ kind, mimeType, sizeBytes }) {
  const normalizedMime = String(mimeType ?? "").toLowerCase().trim();
  const size = Number(sizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error("Media file must have a positive byte size.");
  }

  if (kind === "image") {
    if (!ALLOWED_IMAGE_MIME_TYPES.includes(normalizedMime)) {
      throw new Error(`Unsupported image MIME type "${normalizedMime}". Allowed: ${ALLOWED_IMAGE_MIME_TYPES.join(", ")}`);
    }
    if (size > MEDIA_LIMITS.maxImageBytes) {
      throw new Error(`Image exceeds max allowed size (${MEDIA_LIMITS.maxImageBytes} bytes).`);
    }
    return;
  }

  if (kind === "video") {
    if (!ALLOWED_VIDEO_MIME_TYPES.includes(normalizedMime)) {
      throw new Error(`Unsupported video MIME type "${normalizedMime}". Allowed: ${ALLOWED_VIDEO_MIME_TYPES.join(", ")}`);
    }
    if (size > MEDIA_LIMITS.maxVideoBytes) {
      throw new Error(`Video exceeds max allowed size (${MEDIA_LIMITS.maxVideoBytes} bytes).`);
    }
    return;
  }

  throw new Error(`Invalid media kind "${kind}". Expected "image" or "video".`);
}
