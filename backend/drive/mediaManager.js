import crypto from "node:crypto";
import {
  assertValidDivisionId,
  assertValidMediaFile,
  assertValidSku,
  getDriveMediaUrls,
} from "./config.js";

function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Business-layer media manager coordinating Google Drive binary files with
 * Supabase metadata repository calls (`product_images` / `product_videos`).
 *
 * `repository` is injected so this module is cleanly unit-testable now and
 * connects directly to Supabase in Part 3 without changing call sites.
 */
export function createMediaManager({ driveClient, repository, rootFolderId = null }) {
  if (!driveClient) throw new Error("createMediaManager requires driveClient.");
  if (!repository) throw new Error("createMediaManager requires repository.");

  async function uploadProductImage({
    productId,
    sku,
    divisionId,
    fileName,
    mimeType,
    data,
    altText = "",
    isPrimary = false,
    sortOrder = 0,
    makePublic = false,
  }) {
    const safeSku = assertValidSku(sku);
    const safeDivision = assertValidDivisionId(divisionId);
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    assertValidMediaFile({ kind: "image", mimeType, sizeBytes: buffer.length });

    const checksum = sha256Hex(buffer);
    const existingDup = await repository.findImageByChecksum?.(productId, checksum);
    if (existingDup) {
      return { deduplicated: true, record: existingDup, urls: getDriveMediaUrls(existingDup.drive_file_id) };
    }

    const folders = await driveClient.ensureProductFolders({
      rootFolderId,
      divisionId: safeDivision,
      sku: safeSku,
    });

    const uploaded = await driveClient.uploadMediaFile({
      fileName,
      mimeType,
      data: buffer,
      parentId: folders.imagesFolderId,
      appProperties: {
        kyorpSku: safeSku,
        kyorpDivision: safeDivision,
        kyorpKind: "image",
        sha256: checksum,
      },
    });

    if (makePublic) {
      await driveClient.grantPublicReadPermission(uploaded.id);
    }

    const record = await repository.insertImage({
      product_id: productId,
      drive_file_id: uploaded.id,
      drive_folder_id: folders.imagesFolderId,
      file_name: fileName,
      mime_type: mimeType,
      size_bytes: buffer.length,
      checksum_sha256: checksum,
      alt_text: altText,
      is_primary: Boolean(isPrimary),
      sort_order: Number(sortOrder) || 0,
    });

    return { deduplicated: false, record, urls: uploaded.urls };
  }

  async function replaceProductImage({
    imageId,
    fileName,
    mimeType,
    data,
    altText,
    confirmReplace = false,
  }) {
    if (!confirmReplace) {
      throw new Error("Explicit confirmation (confirmReplace: true) is required to replace an image.");
    }
    const existing = await repository.getImageById(imageId);
    if (!existing) throw new Error(`Product image "${imageId}" not found.`);

    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    assertValidMediaFile({ kind: "image", mimeType, sizeBytes: buffer.length });
    const checksum = sha256Hex(buffer);

    const updatedFile = await driveClient.replaceMediaFile({
      fileId: existing.drive_file_id,
      mimeType,
      data: buffer,
      newFileName: fileName || existing.file_name,
      appProperties: { sha256: checksum },
    });

    const record = await repository.updateImage(imageId, {
      file_name: fileName || existing.file_name,
      mime_type: mimeType,
      size_bytes: buffer.length,
      checksum_sha256: checksum,
      ...(altText !== undefined ? { alt_text: altText } : {}),
    });

    return { record, urls: updatedFile.urls };
  }

  async function deleteProductImage({ imageId, confirmDelete = false, permanent = false }) {
    if (!confirmDelete) {
      throw new Error("Explicit confirmation (confirmDelete: true) is required to delete an image.");
    }
    const existing = await repository.getImageById(imageId);
    if (!existing) throw new Error(`Product image "${imageId}" not found.`);

    await driveClient.deleteMediaFile(existing.drive_file_id, { permanent });
    await repository.deleteImage(imageId);

    // If we deleted the primary image, promote the next image (if any) cleanly.
    let promotedImageId = null;
    if (existing.is_primary) {
      const remaining = await repository.listImagesForProduct(existing.product_id);
      if (remaining.length > 0) {
        const nextPrimary = remaining.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))[0];
        await repository.setPrimaryImage(existing.product_id, nextPrimary.id);
        promotedImageId = nextPrimary.id;
      }
    }

    return {
      deletedImageId: imageId,
      driveFileId: existing.drive_file_id,
      permanent,
      promotedImageId,
    };
  }

  async function uploadProductVideo({
    productId = null,
    sku = null,
    divisionId = null,
    reelSlot = null,
    fileName,
    mimeType,
    data,
    title = "",
    description = "",
    durationSec = null,
    sortOrder = 0,
    makePublic = false,
  }) {
    if (!productId && reelSlot === null) {
      throw new Error("Video must belong to either a productId/sku or a brand reelSlot.");
    }
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    assertValidMediaFile({ kind: "video", mimeType, sizeBytes: buffer.length });
    const checksum = sha256Hex(buffer);

    let targetFolderId;
    const appProps = { kyorpKind: "video", sha256: checksum };

    if (productId && sku && divisionId) {
      const safeSku = assertValidSku(sku);
      const safeDivision = assertValidDivisionId(divisionId);
      const folders = await driveClient.ensureProductFolders({
        rootFolderId,
        divisionId: safeDivision,
        sku: safeSku,
      });
      targetFolderId = folders.videosFolderId;
      appProps.kyorpSku = safeSku;
      appProps.kyorpDivision = safeDivision;
    } else {
      targetFolderId = await driveClient.ensureSpecialFolder({
        rootFolderId,
        key: "brandReels",
      });
      appProps.reelSlot = String(reelSlot);
    }

    const uploaded = await driveClient.uploadMediaFile({
      fileName,
      mimeType,
      data: buffer,
      parentId: targetFolderId,
      appProperties: appProps,
    });

    if (makePublic) {
      await driveClient.grantPublicReadPermission(uploaded.id);
    }

    const record = await repository.insertVideo({
      product_id: productId,
      reel_slot: reelSlot,
      drive_file_id: uploaded.id,
      drive_folder_id: targetFolderId,
      file_name: fileName,
      title,
      description,
      mime_type: mimeType,
      size_bytes: buffer.length,
      duration_sec: durationSec,
      sort_order: Number(sortOrder) || 0,
      is_active: true,
    });

    return { record, urls: uploaded.urls };
  }

  async function replaceProductVideo({
    videoId,
    fileName,
    mimeType,
    data,
    title,
    description,
    durationSec,
    confirmReplace = false,
  }) {
    if (!confirmReplace) {
      throw new Error("Explicit confirmation (confirmReplace: true) is required to replace a video.");
    }
    const existing = await repository.getVideoById(videoId);
    if (!existing) throw new Error(`Product video "${videoId}" not found.`);

    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
    assertValidMediaFile({ kind: "video", mimeType, sizeBytes: buffer.length });
    const checksum = sha256Hex(buffer);

    const updatedFile = await driveClient.replaceMediaFile({
      fileId: existing.drive_file_id,
      mimeType,
      data: buffer,
      newFileName: fileName || existing.file_name,
      appProperties: { sha256: checksum },
    });

    const record = await repository.updateVideo(videoId, {
      file_name: fileName || existing.file_name,
      mime_type: mimeType,
      size_bytes: buffer.length,
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(durationSec !== undefined ? { duration_sec: durationSec } : {}),
    });

    return { record, urls: updatedFile.urls };
  }

  async function deleteProductVideo({ videoId, confirmDelete = false, permanent = false }) {
    if (!confirmDelete) {
      throw new Error("Explicit confirmation (confirmDelete: true) is required to delete a video.");
    }
    const existing = await repository.getVideoById(videoId);
    if (!existing) throw new Error(`Product video "${videoId}" not found.`);

    await driveClient.deleteMediaFile(existing.drive_file_id, { permanent });
    await repository.deleteVideo(videoId);

    return {
      deletedVideoId: videoId,
      driveFileId: existing.drive_file_id,
      permanent,
    };
  }

  return {
    uploadProductImage,
    replaceProductImage,
    deleteProductImage,
    uploadProductVideo,
    replaceProductVideo,
    deleteProductVideo,
  };
}
