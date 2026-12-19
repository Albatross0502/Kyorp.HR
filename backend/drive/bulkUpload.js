import fs from "node:fs";
import path from "node:path";
import { MEDIA_LIMITS } from "./config.js";
import { createDriveClient } from "./driveClient.js";
import { buildMediaManifest } from "./buildManifest.js";
import {
  computeUploadPlan,
  generateDriveMediaSeedSql,
  loadUploadState,
  resolveSafeWorkspacePath,
} from "./uploadPlan.js";

function parseArgs(argv) {
  const args = {
    execute: false,
    verifyOnly: false,
    batchSize: MEDIA_LIMITS.defaultBatchSize,
    concurrency: MEDIA_LIMITS.defaultConcurrency,
    makePublic: false,
    includeUnmapped: true,
    statePath: "backend/drive/upload-state.json",
    sqlOutPath: "supabase/generated/drive_media_seed.sql",
  };

  for (const token of argv.slice(2)) {
    if (token === "--execute") args.execute = true;
    else if (token === "--dry-run") args.execute = false;
    else if (token === "--verify-only") args.verifyOnly = true;
    else if (token === "--make-public") args.makePublic = true;
    else if (token === "--mapped-only") args.includeUnmapped = false;
    else if (token.startsWith("--batch-size=")) args.batchSize = Math.max(1, Number(token.split("=")[1]) || 25);
    else if (token.startsWith("--concurrency=")) args.concurrency = Math.min(4, Math.max(1, Number(token.split("=")[1]) || 2));
    else if (token.startsWith("--state=")) args.statePath = token.split("=")[1];
    else if (token.startsWith("--sql-out=")) args.sqlOutPath = token.split("=")[1];
  }
  return args;
}

function saveState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n", "utf8");
}

async function run() {
  const args = parseArgs(process.argv);
  const safeStatePath = resolveSafeWorkspacePath(args.statePath);
  const safeSqlOutPath = resolveSafeWorkspacePath(args.sqlOutPath);

  if (args.verifyOnly) {
    const accessToken = process.env.GOOGLE_DRIVE_ACCESS_TOKEN?.trim();
    const rootFolderId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim();
    if (!accessToken || !rootFolderId) {
      throw new Error("Set GOOGLE_DRIVE_ACCESS_TOKEN and GOOGLE_DRIVE_ROOT_FOLDER_ID before running --verify-only.");
    }
    const drive = createDriveClient({ getAccessToken: () => accessToken });
    const report = await drive.verifyRootFolder(rootFolderId);
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  const manifest = buildMediaManifest();
  const state = loadUploadState(safeStatePath);
  const plan = computeUploadPlan(manifest, state.uploaded, {
    batchSize: args.batchSize,
    includeUnmapped: args.includeUnmapped,
  });

  if (!args.execute) {
    console.log(
      JSON.stringify(
        {
          mode: "dry_run",
          summary: manifest.summary,
          alreadyUploadedCount: plan.alreadyUploadedCount,
          pendingQueueCount: plan.pendingQueueCount,
          pendingSizeMB: plan.pendingSizeMB,
          nextBatchCount: plan.nextBatchCount,
          nextBatchSample: plan.nextBatchSample,
        },
        null,
        2,
      ),
    );
    return;
  }

  const accessToken = process.env.GOOGLE_DRIVE_ACCESS_TOKEN?.trim();
  const rootFolderId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim() || null;
  if (!accessToken) {
    throw new Error("Set GOOGLE_DRIVE_ACCESS_TOKEN in your shell environment before running with --execute.");
  }

  const drive = createDriveClient({ getAccessToken: () => accessToken });
  let idx = 0;

  async function worker() {
    while (idx < plan.batch.length) {
      const current = plan.batch[idx++];
      const { item, kind, mapped } = current;
      const absPath = resolveSafeWorkspacePath(item.relPath);
      const buffer = fs.readFileSync(absPath);

      let targetFolderId;
      const appProps = { kyorpKind: kind, sha256: item.sha256 };

      if (kind === "video") {
        targetFolderId = await drive.ensureSpecialFolder({ rootFolderId, key: "brandReels" });
        appProps.reelSlot = String(item.reelSlot || 1);
      } else if (mapped) {
        const primary = item.mappings[0];
        const folders = await drive.ensureProductFolders({
          rootFolderId,
          divisionId: primary.divisionId,
          sku: primary.sku,
        });
        targetFolderId = folders.imagesFolderId;
        appProps.kyorpSku = primary.sku;
        appProps.kyorpDivision = primary.divisionId;
      } else {
        targetFolderId = await drive.ensureSpecialFolder({ rootFolderId, key: "stagingUnmapped" });
      }

      const uploaded = await drive.uploadMediaFile({
        fileName: item.fileName,
        mimeType: item.mimeType,
        data: buffer,
        parentId: targetFolderId,
        appProperties: appProps,
      });

      if (args.makePublic) {
        await drive.grantPublicReadPermission(uploaded.id);
      }

      state.uploaded[item.sha256] = {
        driveFileId: uploaded.id,
        folderId: targetFolderId,
        fileName: item.fileName,
        kind,
        uploadedAt: new Date().toISOString(),
      };
      saveState(safeStatePath, state);
      console.log(`Uploaded [${Object.keys(state.uploaded).length}]: ${item.fileName} -> ${uploaded.id}`);
    }
  }

  await Promise.all(Array.from({ length: args.concurrency }, () => worker()));

  const sql = generateDriveMediaSeedSql(manifest, state.uploaded);
  fs.mkdirSync(path.dirname(safeSqlOutPath), { recursive: true });
  fs.writeFileSync(safeSqlOutPath, sql, "utf8");
  console.log(
    `Batch complete. Remaining in queue: ${plan.pendingQueueCount - plan.batch.length}. SQL written to ${args.sqlOutPath}`,
  );
}

export { parseArgs, generateDriveMediaSeedSql, computeUploadPlan };

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  run().catch((err) => {
    console.error("Bulk upload failed:", err?.message || err);
    process.exit(1);
  });
}
