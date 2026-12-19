import fs from "node:fs";
import path from "node:path";
import { MEDIA_LIMITS } from "./config.js";

function normalizeNameForMatch(value) {
  return String(value ?? "")
    .replace(/\.[^.]+$/, "")
    .replace(/_\d+$/, "")
    .toLowerCase()
    .replace(/['’™®]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function classifyUnmappedFileName(fileName) {
  const name = String(fileName ?? "");
  if (/^Unknown_Product/i.test(name)) return "unknown";
  if (/^Unmatched_Product/i.test(name)) return "unmatched";
  if (/^WhatsApp Image/i.test(name)) return "whatsapp";
  return "named";
}

/**
 * Groups unmapped images into deterministic review buckets and attaches
 * conservative exact/substring SKU suggestions for named product files only.
 * Never mutates imageMap.ts or catalog data.
 */
export function categorizeUnmappedImages(unmappedImages = [], catalogProducts = []) {
  const byNormalizedName = new Map();
  for (const prod of catalogProducts) {
    const key = normalizeNameForMatch(prod.name);
    if (!key) continue;
    const list = byNormalizedName.get(key) || [];
    list.push(prod);
    byNormalizedName.set(key, list);
  }

  const counts = { total: 0, named: 0, whatsapp: 0, unknown: 0, unmatched: 0 };
  const items = [];
  const suggestions = [];

  for (const img of unmappedImages) {
    const category = classifyUnmappedFileName(img.fileName);
    counts.total += 1;
    counts[category] += 1;

    let suggestedSku = null;
    let suggestedName = null;
    let suggestedDivisionId = null;
    let suggestionConfidence = null;

    if (category === "named") {
      const normalized = normalizeNameForMatch(img.fileName);
      const exactMatches = byNormalizedName.get(normalized);
      if (exactMatches && exactMatches.length === 1) {
        const match = exactMatches[0];
        suggestedSku = match.sku;
        suggestedName = match.name;
        suggestedDivisionId = match.divisionId;
        suggestionConfidence = "exact";
        suggestions.push({
          fileName: img.fileName,
          relPath: img.relPath,
          sku: match.sku,
          productName: match.name,
          divisionId: match.divisionId,
          confidence: "exact",
        });
      }
    }

    items.push({
      fileName: img.fileName,
      relPath: img.relPath,
      sizeBytes: Number(img.sizeBytes || 0),
      mimeType: img.mimeType || "image/jpeg",
      category,
      targetFolder: img.targetFolder || "KYORP_MEDIA/staging-unmapped",
      suggestedSku,
      suggestedName,
      suggestedDivisionId,
      suggestionConfidence,
    });
  }

  return { counts, items, suggestions };
}

export function loadUploadState(statePath) {
  if (!statePath || !fs.existsSync(statePath)) return { uploaded: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8"));
    return parsed && typeof parsed.uploaded === "object" && parsed.uploaded !== null
      ? parsed
      : { uploaded: {} };
  } catch {
    return { uploaded: {} };
  }
}

export function computeUploadPlan(
  manifest,
  uploadedMap = {},
  { batchSize = MEDIA_LIMITS.defaultBatchSize, includeUnmapped = true } = {},
) {
  const safeUploaded = uploadedMap && typeof uploadedMap === "object" ? uploadedMap : {};
  const mappedImages = Array.isArray(manifest?.mappedImages) ? manifest.mappedImages : [];
  const unmappedImages = Array.isArray(manifest?.unmappedImages) ? manifest.unmappedImages : [];
  const videos = Array.isArray(manifest?.videos) ? manifest.videos : [];

  const allEntries = [
    ...mappedImages.map((item) => ({ kind: "image", mapped: true, item })),
    ...(includeUnmapped ? unmappedImages.map((item) => ({ kind: "image", mapped: false, item })) : []),
    ...videos.map((item) => ({ kind: "video", mapped: true, item })),
  ];

  const pending = allEntries.filter((entry) => !safeUploaded[entry.item.sha256]);
  const safeBatchSize = Math.max(1, Number(batchSize) || MEDIA_LIMITS.defaultBatchSize);
  const batch = pending.slice(0, safeBatchSize);
  const pendingBytes = pending.reduce((sum, entry) => sum + Number(entry.item.sizeBytes || 0), 0);

  return {
    totalInScope: allEntries.length,
    alreadyUploadedCount: allEntries.length - pending.length,
    pendingQueueCount: pending.length,
    pendingSizeMB: Number((pendingBytes / 1024 / 1024).toFixed(2)),
    nextBatchCount: batch.length,
    queue: pending,
    batch,
    nextBatchSample: batch.slice(0, 5).map((b) => ({
      kind: b.kind,
      mapped: b.mapped,
      fileName: b.item.fileName,
      targetFolder: b.item.targetFolder,
      sizeBytes: b.item.sizeBytes,
    })),
  };
}

function sqlLiteral(v) {
  return `'${String(v ?? "").replace(/'/g, "''")}'`;
}

/**
 * Generates idempotent Supabase SQL seed statements matching public.product_images
 * and public.product_videos in supabase/migrations/001_schema.sql.
 */
export function generateDriveMediaSeedSql(manifest, uploadedMap = {}) {
  const safeUploaded = uploadedMap && typeof uploadedMap === "object" ? uploadedMap : {};
  const mappedImages = Array.isArray(manifest?.mappedImages) ? manifest.mappedImages : [];
  const videos = Array.isArray(manifest?.videos) ? manifest.videos : [];
  const unmappedCount = Array.isArray(manifest?.unmappedImages) ? manifest.unmappedImages.length : 0;

  let insertedImageRows = 0;
  let insertedVideoRows = 0;
  const statements = [];

  for (const item of mappedImages) {
    const uploaded = safeUploaded[item.sha256];
    const driveFileId = String(uploaded?.driveFileId ?? "").trim();
    if (!driveFileId) continue;

    for (const m of item.mappings || []) {
      if (!m?.productId) continue;
      statements.push(
        `INSERT INTO public.product_images (product_id, drive_file_id, drive_folder_id, file_name, mime_type, size_bytes, checksum_sha256, alt_text, is_primary, sort_order) ` +
          `VALUES (${sqlLiteral(m.productId)}, ${sqlLiteral(driveFileId)}, ${uploaded.folderId ? sqlLiteral(uploaded.folderId) : "NULL"}, ${sqlLiteral(item.fileName)}, ${sqlLiteral(item.mimeType)}, ${Math.max(0, Number(item.sizeBytes || 0))}, ${sqlLiteral(item.sha256)}, ${sqlLiteral(String(item.fileName || "").replace(/\.[^.]+$/, ""))}, ${m.isPrimary ? "TRUE" : "FALSE"}, ${Number(m.sortOrder || 0)}) ` +
          "ON CONFLICT (drive_file_id) DO NOTHING;",
      );
      insertedImageRows += 1;
    }
  }

  for (const vid of videos) {
    const uploaded = safeUploaded[vid.sha256];
    const driveFileId = String(uploaded?.driveFileId ?? "").trim();
    if (!driveFileId) continue;

    statements.push(
      `INSERT INTO public.product_videos (reel_slot, drive_file_id, drive_folder_id, file_name, title, mime_type, size_bytes, sort_order, is_active) ` +
        `VALUES (${Number(vid.reelSlot || 1)}, ${sqlLiteral(driveFileId)}, ${uploaded.folderId ? sqlLiteral(uploaded.folderId) : "NULL"}, ${sqlLiteral(vid.fileName)}, ${sqlLiteral("KYORP Brand Reel")}, ${sqlLiteral(vid.mimeType)}, ${Math.max(0, Number(vid.sizeBytes || 0))}, 0, TRUE) ` +
        "ON CONFLICT (drive_file_id) DO NOTHING;",
    );
    insertedVideoRows += 1;
  }

  const header = [
    "-- Auto-generated by backend/drive/uploadPlan.js",
    `-- Mapped image rows: ${insertedImageRows} | Brand video rows: ${insertedVideoRows} | Unmapped staging files (excluded until assigned SKU): ${unmappedCount}`,
    "BEGIN;",
  ];
  const body =
    statements.length > 0
      ? statements
      : ["-- No uploaded Drive files recorded in backend/drive/upload-state.json yet."];

  return [...header, ...body, "COMMIT;", ""].join("\n");
}

export function resolveSafeWorkspacePath(targetPath, projectRoot = process.cwd()) {
  const root = path.resolve(projectRoot);
  const resolved = path.resolve(root, String(targetPath || ""));
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(`Path "${targetPath}" must stay inside the project workspace.`);
  }
  return resolved;
}
