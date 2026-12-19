import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MIME_BY_EXT = {
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

function computeSha256(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function parseImageMap(imageMapSource) {
  // Maps normalized filename -> array of { sku, isPrimary, sortOrder }
  const byFilename = new Map();
  const entryRegex = /"(\d{3})"\s*:\s*\[([\s\S]*?)\]/g;
  let match;
  while ((match = entryRegex.exec(imageMapSource)) !== null) {
    const sku = match[1];
    const body = match[2];
    const fileRegex = /"([^"]+)"/g;
    let fileMatch;
    let idx = 0;
    while ((fileMatch = fileRegex.exec(body)) !== null) {
      const raw = fileMatch[1].replace(/^\/?image\//, "");
      let decoded = raw;
      try {
        decoded = decodeURIComponent(raw);
      } catch {
        decoded = raw;
      }
      const list = byFilename.get(decoded) || [];
      list.push({ sku, isPrimary: idx === 0, sortOrder: idx });
      byFilename.set(decoded, list);
      idx++;
    }
  }
  return byFilename;
}

/**
 * Generates a deterministic, read-only bulk upload manifest from `/image/`,
 * root `video .mp4`, `src/data/imageMap.ts`, and `server/catalogData.json`.
 */
export function buildMediaManifest({
  projectRoot = process.cwd(),
  imageDir = "image",
  rootVideoFile = "video .mp4",
  catalogPath = "server/catalogData.json",
  imageMapPath = "src/data/imageMap.ts",
} = {}) {
  const absImageDir = path.join(projectRoot, imageDir);
  const catalog = JSON.parse(fs.readFileSync(path.join(projectRoot, catalogPath), "utf8"));
  const productBySku = new Map(catalog.products.map((p) => [p.sku, p]));
  const imageMapText = fs.readFileSync(path.join(projectRoot, imageMapPath), "utf8");
  const mappedFiles = parseImageMap(imageMapText);

  const mappedImages = [];
  const unmappedImages = [];
  const videos = [];
  const duplicateFiles = [];
  const skippedNonMedia = [];
  const seenChecksums = new Map();

  const dirEntries = fs.readdirSync(absImageDir).sort();
  for (const fileName of dirEntries) {
    const absPath = path.join(absImageDir, fileName);
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) continue;

    const ext = path.extname(fileName).toLowerCase();
    const mimeType = MIME_BY_EXT[ext];
    const relPath = path.posix.join(imageDir, fileName);

    if (!mimeType) {
      skippedNonMedia.push({ relPath, fileName, ext, sizeBytes: stat.size, reason: "unsupported_extension" });
      continue;
    }

    const sha256 = computeSha256(absPath);
    if (seenChecksums.has(sha256)) {
      duplicateFiles.push({
        relPath,
        fileName,
        duplicateOf: seenChecksums.get(sha256),
        sizeBytes: stat.size,
        sha256,
      });
      continue;
    }
    seenChecksums.set(sha256, relPath);

    if (mimeType.startsWith("video/")) {
      videos.push({
        relPath,
        fileName,
        mimeType,
        sizeBytes: stat.size,
        sha256,
        targetFolder: "KYORP_MEDIA/brand-reels",
        reelSlot: 1,
      });
      continue;
    }

    const mappings = mappedFiles.get(fileName) || [];
    if (mappings.length > 0) {
      const enrichedMappings = mappings
        .map((m) => {
          const prod = productBySku.get(m.sku);
          return prod
            ? {
                sku: prod.sku,
                productId: prod.id,
                divisionId: prod.divisionId,
                isPrimary: m.isPrimary,
                sortOrder: m.sortOrder,
              }
            : null;
        })
        .filter(Boolean);

      if (enrichedMappings.length > 0) {
        const primaryTarget = enrichedMappings[0];
        mappedImages.push({
          relPath,
          fileName,
          mimeType,
          sizeBytes: stat.size,
          sha256,
          targetFolder: `KYORP_MEDIA/divisions/${primaryTarget.divisionId}/${primaryTarget.sku}/images`,
          mappings: enrichedMappings,
        });
        continue;
      }
    }

    unmappedImages.push({
      relPath,
      fileName,
      mimeType,
      sizeBytes: stat.size,
      sha256,
      targetFolder: "KYORP_MEDIA/staging-unmapped",
    });
  }

  // Include root hero video if present (deduplicated against /image/*.mp4)
  const absRootVideo = path.join(projectRoot, rootVideoFile);
  if (fs.existsSync(absRootVideo)) {
    const stat = fs.statSync(absRootVideo);
    const sha256 = computeSha256(absRootVideo);
    if (seenChecksums.has(sha256)) {
      duplicateFiles.push({
        relPath: rootVideoFile,
        fileName: rootVideoFile,
        duplicateOf: seenChecksums.get(sha256),
        sizeBytes: stat.size,
        sha256,
      });
    } else {
      seenChecksums.set(sha256, rootVideoFile);
      videos.push({
        relPath: rootVideoFile,
        fileName: rootVideoFile,
        mimeType: "video/mp4",
        sizeBytes: stat.size,
        sha256,
        targetFolder: "KYORP_MEDIA/brand-reels",
        reelSlot: 1,
      });
    }
  }

  const totalUniqueBytes = [...mappedImages, ...unmappedImages, ...videos].reduce(
    (sum, item) => sum + item.sizeBytes,
    0,
  );

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      mappedImagesCount: mappedImages.length,
      unmappedImagesCount: unmappedImages.length,
      videosCount: videos.length,
      duplicateFilesCount: duplicateFiles.length,
      skippedNonMediaCount: skippedNonMedia.length,
      totalUniqueMediaFiles: mappedImages.length + unmappedImages.length + videos.length,
      totalUniqueSizeMB: Number((totalUniqueBytes / 1024 / 1024).toFixed(2)),
    },
    mappedImages,
    unmappedImages,
    videos,
    duplicateFiles,
    skippedNonMedia,
  };
}

// Allow running directly: `node backend/drive/buildManifest.js`
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const manifest = buildMediaManifest();
  const outPath = path.resolve("backend/drive/manifest.json");
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log("Wrote", outPath, JSON.stringify(manifest.summary, null, 2));
}
