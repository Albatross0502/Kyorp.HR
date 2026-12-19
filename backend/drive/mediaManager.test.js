import test from "node:test";
import assert from "node:assert/strict";
import {
  assertValidMediaFile,
  assertValidSku,
  escapeDriveQueryValue,
  getDriveMediaUrls,
} from "./config.js";
import { createDriveClient } from "./driveClient.js";
import { createMediaManager } from "./mediaManager.js";
import { buildMediaManifest } from "./buildManifest.js";

function makeInMemoryRepo() {
  const images = new Map();
  const videos = new Map();
  let seq = 1;
  return {
    images,
    videos,
    async findImageByChecksum(productId, checksum) {
      for (const img of images.values()) {
        if (img.product_id === productId && img.checksum_sha256 === checksum) return img;
      }
      return null;
    },
    async insertImage(row) {
      const id = `img-${seq++}`;
      const rec = { id, ...row };
      images.set(id, rec);
      return rec;
    },
    async getImageById(id) {
      return images.get(id) || null;
    },
    async updateImage(id, patch) {
      const next = { ...images.get(id), ...patch };
      images.set(id, next);
      return next;
    },
    async deleteImage(id) {
      images.delete(id);
    },
    async listImagesForProduct(productId) {
      return [...images.values()].filter((i) => i.product_id === productId);
    },
    async setPrimaryImage(productId, primaryId) {
      for (const [id, img] of images.entries()) {
        if (img.product_id === productId) {
          images.set(id, { ...img, is_primary: id === primaryId });
        }
      }
    },
    async insertVideo(row) {
      const id = `vid-${seq++}`;
      const rec = { id, ...row };
      videos.set(id, rec);
      return rec;
    },
    async getVideoById(id) {
      return videos.get(id) || null;
    },
    async updateVideo(id, patch) {
      const next = { ...videos.get(id), ...patch };
      videos.set(id, next);
      return next;
    },
    async deleteVideo(id) {
      videos.delete(id);
    },
  };
}

function makeMockFetch() {
  const calls = [];
  let idCounter = 1;
  const folders = new Map();

  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || "GET").toUpperCase();
    const u = new URL(url);
    calls.push({ method, url: String(url), headers: init.headers });

    // Folder search
    if (method === "GET" && u.pathname.endsWith("/drive/v3/files") && u.searchParams.has("q")) {
      const q = u.searchParams.get("q");
      const nameMatch = q.match(/name = '((?:\\'|[^'])*)'/);
      const name = nameMatch ? nameMatch[1].replace(/\\'/g, "'") : "";
      const found = folders.get(name);
      return new Response(JSON.stringify({ files: found ? [found] : [] }), { status: 200 });
    }

    // Create folder (JSON metadata POST without uploadType)
    if (method === "POST" && u.pathname.endsWith("/drive/v3/files") && !u.searchParams.has("uploadType")) {
      const body = JSON.parse(init.body);
      const id = `drv_folder_${idCounter++}`;
      const record = { id, name: body.name, parents: body.parents || [] };
      folders.set(body.name, record);
      return new Response(JSON.stringify(record), { status: 200 });
    }

    // Multipart upload
    if (method === "POST" && u.searchParams.get("uploadType") === "multipart") {
      const id = `drv_file_${idCounter++}`;
      return new Response(JSON.stringify({ id, name: "uploaded.jpg", mimeType: "image/jpeg" }), { status: 200 });
    }

    // Resumable upload init
    if (method === "POST" && u.searchParams.get("uploadType") === "resumable") {
      return new Response("", {
        status: 200,
        headers: { Location: `https://upload.example.test/session/${idCounter}` },
      });
    }

    // Resumable upload PUT
    if (method === "PUT" && u.hostname === "upload.example.test") {
      const id = `drv_resumable_${idCounter++}`;
      return new Response(JSON.stringify({ id, name: "big.mp4", mimeType: "video/mp4" }), { status: 200 });
    }

    // In-place replace bytes
    if (method === "PATCH" && u.pathname.includes("/upload/drive/v3/files/")) {
      const fileId = u.pathname.split("/").pop();
      return new Response(JSON.stringify({ id: fileId, mimeType: "image/jpeg" }), { status: 200 });
    }

    // Metadata PATCH / Trash
    if (method === "PATCH" && u.pathname.includes("/drive/v3/files/")) {
      const fileId = u.pathname.split("/").pop();
      const body = JSON.parse(init.body);
      return new Response(JSON.stringify({ id: fileId, ...body }), { status: 200 });
    }

    // Permissions POST
    if (method === "POST" && u.pathname.endsWith("/permissions")) {
      return new Response(JSON.stringify({ id: "anyoneWithLink", role: "reader", type: "anyone" }), { status: 200 });
    }

    // Hard DELETE
    if (method === "DELETE" && u.pathname.includes("/drive/v3/files/")) {
      return new Response(null, { status: 204 });
    }

    return new Response(JSON.stringify({ error: "unexpected mock request" }), { status: 500 });
  };

  return { fetchImpl, calls };
}

test("config helpers escape Drive queries, validate SKU/MIME/size, and build stable URLs", () => {
  assert.equal(escapeDriveQueryValue("O'Reilly\\Test"), "O\\'Reilly\\\\Test");
  assert.equal(assertValidSku("076"), "076");
  assert.throws(() => assertValidSku("76"), /Invalid SKU/);
  assert.throws(() => assertValidMediaFile({ kind: "image", mimeType: "application/pdf", sizeBytes: 100 }));
  assert.throws(() => assertValidMediaFile({ kind: "image", mimeType: "image/jpeg", sizeBytes: 20 * 1024 * 1024 }));
  const urls = getDriveMediaUrls("abc123");
  assert.equal(urls.thumbnailUrl, "https://drive.google.com/thumbnail?id=abc123&sz=w1200");
});

test("driveClient caches folders, branches multipart vs resumable, replaces in-place, and defaults delete to trash", async () => {
  const { fetchImpl, calls } = makeMockFetch();
  const drive = createDriveClient({ getAccessToken: () => "tok-test", fetchImpl });

  const f1 = await drive.ensureProductFolders({ divisionId: "skin-science", sku: "076" });
  const f2 = await drive.ensureProductFolders({ divisionId: "skin-science", sku: "076" });
  assert.equal(f1.imagesFolderId, f2.imagesFolderId);
  assert.equal(
    calls.filter((c) => {
      const parsed = new URL(c.url);
      return c.method === "POST" && parsed.pathname.endsWith("/drive/v3/files") && !parsed.searchParams.has("uploadType");
    }).length,
    6,
  ); // root, divisions, skin-science, 076, images, videos

  const small = await drive.uploadMediaFile({
    fileName: "a.jpg",
    mimeType: "image/jpeg",
    data: Buffer.from("tiny-image"),
    parentId: f1.imagesFolderId,
  });
  assert.equal(small.uploadMode, "multipart");

  const big = await drive.uploadMediaFile({
    fileName: "reel.mp4",
    mimeType: "video/mp4",
    data: Buffer.alloc(5 * 1024 * 1024 + 10, 1),
    parentId: f1.videosFolderId,
  });
  assert.equal(big.uploadMode, "resumable");

  const replaced = await drive.replaceMediaFile({
    fileId: small.id,
    mimeType: "image/jpeg",
    data: Buffer.from("replaced-image"),
    newFileName: "a-v2.jpg",
  });
  assert.equal(replaced.id, small.id, "In-place replace must preserve drive_file_id");

  const trashed = await drive.deleteMediaFile(small.id);
  assert.equal(trashed.permanent, false);
  assert.equal(trashed.trashed, true);

  const hardDeleted = await drive.deleteMediaFile(big.id, { permanent: true });
  assert.equal(hardDeleted.permanent, true);
});

test("mediaManager supports multi-image dedupe, confirmation guards, primary promotion, and brand reel videos", async () => {
  const { fetchImpl } = makeMockFetch();
  const drive = createDriveClient({ getAccessToken: () => "tok-test", fetchImpl });
  const repository = makeInMemoryRepo();
  const manager = createMediaManager({ driveClient: drive, repository });

  const img1 = await manager.uploadProductImage({
    productId: "kyorp-sku-076",
    sku: "076",
    divisionId: "skin-science",
    fileName: "front.jpg",
    mimeType: "image/jpeg",
    data: Buffer.from("image-bytes-front"),
    isPrimary: true,
    sortOrder: 0,
    makePublic: true,
  });
  assert.equal(img1.deduplicated, false);

  const dup = await manager.uploadProductImage({
    productId: "kyorp-sku-076",
    sku: "076",
    divisionId: "skin-science",
    fileName: "front-copy.jpg",
    mimeType: "image/jpeg",
    data: Buffer.from("image-bytes-front"),
  });
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.record.drive_file_id, img1.record.drive_file_id);

  const img2 = await manager.uploadProductImage({
    productId: "kyorp-sku-076",
    sku: "076",
    divisionId: "skin-science",
    fileName: "back.jpg",
    mimeType: "image/jpeg",
    data: Buffer.from("image-bytes-back"),
    isPrimary: false,
    sortOrder: 1,
  });

  // Require explicit confirmation before replace/delete
  await assert.rejects(
    () => manager.replaceProductImage({ imageId: img1.record.id, mimeType: "image/jpeg", data: Buffer.from("x") }),
    /confirmReplace/,
  );
  await assert.rejects(
    () => manager.deleteProductImage({ imageId: img1.record.id }),
    /confirmDelete/,
  );

  // Deleting primary promotes remaining image
  const delRes = await manager.deleteProductImage({ imageId: img1.record.id, confirmDelete: true });
  assert.equal(delRes.promotedImageId, img2.record.id);
  assert.equal(repository.images.get(img2.record.id).is_primary, true);

  // Brand reel video upload + replace + delete
  const vid = await manager.uploadProductVideo({
    reelSlot: 1,
    fileName: "hero.mp4",
    mimeType: "video/mp4",
    data: Buffer.from("video-bytes-1"),
    title: "Saffron Harvest",
  });
  assert.equal(vid.record.reel_slot, 1);

  const vidReplaced = await manager.replaceProductVideo({
    videoId: vid.record.id,
    mimeType: "video/mp4",
    data: Buffer.from("video-bytes-2"),
    title: "Saffron Harvest v2",
    confirmReplace: true,
  });
  assert.equal(vidReplaced.record.drive_file_id, vid.record.drive_file_id);

  await manager.deleteProductVideo({ videoId: vid.record.id, confirmDelete: true });
  assert.equal(repository.videos.size, 0);
});

test("buildMediaManifest scans real KYORP /image/ assets, deduplicates video, and skips non-media .docx", () => {
  const manifest = buildMediaManifest();
  assert.ok(manifest.summary.mappedImagesCount >= 100, "Expected 100+ mapped product images");
  assert.equal(manifest.summary.skippedNonMediaCount, 1, "Expected 1 .docx file skipped");
  assert.equal(manifest.skippedNonMedia[0].ext, ".docx");
  assert.equal(manifest.summary.videosCount, 1, "Identical video files must deduplicate to 1");
  assert.ok(manifest.summary.duplicateFilesCount >= 1, "Duplicate video/images must be reported");
  assert.ok(manifest.summary.totalUniqueMediaFiles > 300, "Expected 300+ unique media files");
});

test("driveClient.verifyRootFolder verifies folder metadata, subfolders, and rejects non-folders or timeouts", async () => {
  const driveOk = createDriveClient({
    getAccessToken: () => "tok-verify",
    fetchImpl: async (url) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/drive/v3/files/root_abc")) {
        return new Response(
          JSON.stringify({
            id: "root_abc",
            name: "KYORP_MEDIA",
            mimeType: "application/vnd.google-apps.folder",
            trashed: false,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          files: [
            { id: "f1", name: "divisions", mimeType: "application/vnd.google-apps.folder" },
            { id: "f2", name: "brand-reels", mimeType: "application/vnd.google-apps.folder" },
            { id: "f3", name: "staging-unmapped", mimeType: "application/vnd.google-apps.folder" },
          ],
        }),
        { status: 200 },
      );
    },
  });

  const report = await driveOk.verifyRootFolder("root_abc");
  assert.equal(report.verified, true);
  assert.equal(report.folderName, "KYORP_MEDIA");
  assert.deepEqual(report.subfolders, ["divisions", "brand-reels", "staging-unmapped"]);

  const driveNotFolder = createDriveClient({
    getAccessToken: () => "tok-verify",
    fetchImpl: async () =>
      new Response(JSON.stringify({ id: "not_dir", name: "file.jpg", mimeType: "image/jpeg", trashed: false }), {
        status: 200,
      }),
  });
  await assert.rejects(() => driveNotFolder.verifyRootFolder("not_dir"), /does not point to a Google Drive folder/);

  const driveSlow = createDriveClient({
    getAccessToken: () => "tok-verify",
    timeoutMs: 100,
    maxRetryAttempts: 1,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      }),
  });
  await assert.rejects(() => driveSlow.verifyRootFolder("root_abc"), /timed out/i);
});

test("uploadPlan categorizes unmapped images, computes resumable batches, and generates escaped SQL seed", async () => {
  const {
    categorizeUnmappedImages,
    computeUploadPlan,
    generateDriveMediaSeedSql,
    resolveSafeWorkspacePath,
  } = await import("./uploadPlan.js");
  const fs = await import("node:fs");

  const manifest = JSON.parse(fs.readFileSync("backend/drive/manifest.json", "utf8"));
  const catalog = JSON.parse(fs.readFileSync("server/catalogData.json", "utf8"));
  const review = categorizeUnmappedImages(manifest.unmappedImages, catalog.products);

  assert.equal(review.counts.total, 158);
  assert.equal(
    review.counts.named + review.counts.whatsapp + review.counts.unknown + review.counts.unmatched,
    158,
  );
  assert.ok(review.suggestions.some((s) => s.sku === "167" && s.fileName === "ALCOHOL-FREE MOUTHWASH.jpeg"));

  // Dry-run plan includes mapped + unmapped + video = 337, mapped-only = 179
  const fullPlan = computeUploadPlan(manifest, {}, { batchSize: 25, includeUnmapped: true });
  assert.equal(fullPlan.totalInScope, 337);
  assert.equal(fullPlan.nextBatchCount, 25);

  const mappedOnly = computeUploadPlan(manifest, {}, { batchSize: 25, includeUnmapped: false });
  assert.equal(mappedOnly.totalInScope, 179);

  // SQL seed escapes quotes and includes mapped + video only
  const fakeManifest = {
    mappedImages: [
      {
        fileName: "O'Reilly Serum.jpeg",
        mimeType: "image/jpeg",
        sizeBytes: 12345,
        sha256: "a".repeat(64),
        mappings: [{ productId: "kyorp-sku-001", isPrimary: true, sortOrder: 0 }],
      },
    ],
    unmappedImages: [{ fileName: "Unknown_Product_0.jpeg", sha256: "b".repeat(64) }],
    videos: [
      {
        fileName: "brand.mp4",
        mimeType: "video/mp4",
        sizeBytes: 99999,
        sha256: "c".repeat(64),
        reelSlot: 1,
      },
    ],
  };
  const sql = generateDriveMediaSeedSql(fakeManifest, {
    ["a".repeat(64)]: { driveFileId: "drv_img_1", folderId: "drv_fld_1" },
    ["b".repeat(64)]: { driveFileId: "drv_unmap_1", folderId: "drv_stage_1" },
    ["c".repeat(64)]: { driveFileId: "drv_vid_1", folderId: "drv_reels_1" },
  });
  assert.ok(sql.includes("BEGIN;") && sql.includes("COMMIT;"));
  assert.ok(sql.includes("'O''Reilly Serum.jpeg'"));
  assert.ok(sql.includes("INSERT INTO public.product_images"));
  assert.ok(sql.includes("INSERT INTO public.product_videos"));
  assert.equal(sql.includes("drv_unmap_1"), false, "Unmapped files must not be inserted into product_images");

  // Workspace traversal guard
  assert.throws(() => resolveSafeWorkspacePath("../../etc/passwd"), /workspace/);
});
