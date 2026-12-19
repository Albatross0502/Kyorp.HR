# KYORP — Phase 2C: Google Drive Media Management Guide

All Phase 2C deliverables live under `/backend/drive/`. Your existing frontend (`src/`), `#admin` / `#track` routes, and local SQLite backend (`data/kyorp.sqlite`) remain **completely untouched**.

---

## 1. Folder Hierarchy in Google Drive

```
KYORP_MEDIA/
├── divisions/
│   └── {division_id}/           (e.g., skin-science, oral-science)
│       └── {sku}/               (3-digit zero-padded, e.g., 076)
│           ├── images/          (multiple product photos per SKU)
│           └── videos/          (multiple product videos per SKU)
├── brand-reels/                 (homepage ritual videos, deduplicated)
└── staging-unmapped/            (verified JPEGs not yet assigned to a SKU)
```

---

## 2. Permissions & Stable File References

- Uses least-privilege OAuth scope: `https://www.googleapis.com/auth/drive.file`.
- Never stores secret tokens or client secrets in code — tokens are injected at runtime (`getAccessToken()` or `GOOGLE_DRIVE_ACCESS_TOKEN`).
- Every file is tracked in Supabase (`product_images` / `product_videos`) by its immutable **`drive_file_id`** and **SHA-256 checksum** (stable even if renamed or moved).
- **Replace preserves `drive_file_id`**: `replaceMediaFile()` uses Drive v3 `PATCH /upload/drive/v3/files/{fileId}` so database links and URLs never break.
- **Delete defaults to Trash**: `deleteMediaFile()` moves files to Trash (`trashed: true`) unless explicit `permanent: true` is passed. Both `replace*` and `delete*` require explicit confirmation flags (`confirmReplace: true` / `confirmDelete: true`).
- Only catalog images/videos intended for the storefront receive `reader: anyone` (`makePublic: true`).

---

## 3. Generate & Inspect Local Media Manifest

```bash
node backend/drive/buildManifest.js
```

This scans `/image/`, root `video .mp4`, `src/data/imageMap.ts`, and `server/catalogData.json` (read-only), computes SHA-256 checksums, deduplicates identical videos, and skips non-media files (such as `.docx` master documents).

Current manifest breakdown (`337` unique files / `111.28 MB`):
- **178 mapped product images** (routed to `KYORP_MEDIA/divisions/{division_id}/{sku}/images`)
- **1 unique brand reel video** (`video .mp4` deduplicated with the WhatsApp copy)
- **158 awaiting-SKU images** (routed safely to `KYORP_MEDIA/staging-unmapped` until assigned):
  - `16` named product files (including 1 exact name match ready for review: `ALCOHOL-FREE MOUTHWASH.jpeg → SKU 167`)
  - `31` WhatsApp export images
  - `24` `Unknown_Product_*.jpeg`
  - `87` `Unmatched_Product_*.jpeg`

Review them directly in **`#admin → Integrations → Google Drive → Review Unmapped (158)`**.

---

## 4. Batched Bulk Upload & Verification (300+ Images)

**Dry-run preview (default, zero API calls):**
```bash
node backend/drive/bulkUpload.js --dry-run
```

**Verify Drive folder & token before uploading:**
```bash
export GOOGLE_DRIVE_ACCESS_TOKEN="<your-short-lived-oauth-token>"
export GOOGLE_DRIVE_ROOT_FOLDER_ID="<root-folder-id-from-DriveMediaHelper>"
node backend/drive/bulkUpload.js --verify-only
```
Or click **Verify Drive** inside `#admin → Integrations` once both server env vars are set.

**Live batched upload (run in repeatable batches; resumes from checkpoint):**
```bash
node backend/drive/bulkUpload.js --execute --batch-size=25 --concurrency=2 --make-public
```

- Pass `--mapped-only` to upload only the `178` SKU-mapped images + `1` video first.
- Re-running continues strictly from `backend/drive/upload-state.json` until the queue reaches `0`.
- Generates `supabase/generated/drive_media_seed.sql` (also previewable under **Seed SQL** in `#admin → Integrations`) so you can import every uploaded `drive_file_id` into Supabase `product_images` / `product_videos`.

---

## 5. Free-Tier Limits & Hosting Note

- **Google Drive free tier**: 15 GB total storage (current KYORP media uses **~111.28 MB**, under 1%).
- **Apps Script helper** (`backend/drive/apps-script/DriveMediaHelper.gs`): Run `initializeKyorpMediaStructure()` and `auditKyorpDriveQuota()` inside `script.google.com` under your Google account.
- **Production note**: Google Drive works great as the master archive/media manager for free, though high-traffic public storefronts should later cache thumbnails/media behind a CDN if visitor volume grows (Drive enforces undocumented download rate limits on viral direct links).
