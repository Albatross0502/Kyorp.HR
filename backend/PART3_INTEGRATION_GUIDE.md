# KYORP — Complete Part 3 Integration Guide

This guide describes how to connect the **existing KYORP frontend (`src/`)**, **`#admin` Console**, and **`#track` page** to the **Part 2 backend stack** (Supabase PostgreSQL, Google Drive, Google Sheets + Apps Script, Google OAuth, and WhatsApp Business Cloud API) **without rebuilding the UI**.

---

## 1. Pre-Integration Checklist (External Accounts Ready)

1. **Supabase**: Migrations `001`–`004` applied and `005_verify_schema.sql` returning `15 / 429 / 287 / 142 / 0 live missing price` with RLS enabled on all 14 tables.
2. **Owner `super_admin`**: Signed in once via Google OAuth and inserted into `public.administrators`.
3. **Google Drive**: `initializeKyorpMediaStructure()` run via `DriveMediaHelper.gs`; initial media uploaded via `bulkUpload.js --execute` and `supabase/generated/drive_media_seed.sql` executed.
4. **Google Sheets**: `SheetsSyncWebhook.gs` (or `.txt` mirror) deployed as a Web App with `SHARED_SECRET` set in Script Properties and `initializeKyorpWorkbook()` completed.
5. **WhatsApp Business**: Meta WABA verified, permanent System User token created, all 5 `UTILITY` templates approved.
6. **Server secrets configured** (using `supabase/env.example.supabase` — never prefix private keys with `VITE_`).

---

## 2. Backend Adapter Swap (Replacing SQLite With Supabase)

Keep the existing Express REST routes identical so `src/services/*` requires minimal or zero contract changes:

| Endpoint | Part 2 Replacement |
| :--- | :--- |
| `GET /api/catalog/divisions` | Query `public.public_division_summary_view` |
| `GET /api/catalog/products` & `live-summary` | Query `public.public_catalog_view` (map `primary_drive_file_id` via `getDriveMediaUrls()`) |
| `POST /api/orders` | Call `supabase.rpc('create_order_request', ...)` with `service_role` + optional `idempotency_key`; trigger Sheets outbox drain + `notificationService.notifyNewOrder()` |
| `GET /api/orders/:referenceId?email=...` | Parameterized lookup on `public.orders` matching `customer_email_norm` |
| `POST /api/enquiries/institutional` / `contact` / `newsletter` | Insert into `public.enquiries`, enqueue `sheets_sync_outbox`, trigger `notificationService.notifyNewEnquiry()` |
| `POST /api/admin/orders/:ref/status` | Verify admin JWT + `orders:write`, update `public.orders`, append `activity_logs`, enqueue `order_status` in `sheets_sync_outbox`, call `notifyOrderConfirmed` / `notifyOrderStatusChanged` |
| `PATCH /api/admin/products/:sku` | Verify admin JWT + `catalog:write`, update `public.products`, append `activity_logs` |
| `POST /api/admin/media/*` | Use `createMediaManager()` with caller's in-memory Google Drive OAuth token + Supabase `product_images`/`product_videos` repository |
| `GET/POST /api/webhooks/whatsapp` | `verifyWebhookSubscription()` (`GET`) and `verifyMetaSignature()` + `processDeliveryWebhook()` (`POST`) |

---

## 3. Small Alignment Fix to Apply in Part 3

- **Shipping threshold**: Align server check to `subtotalINR >= 1999` (free shipping at or above ₹1,999, ₹150 below), matching both `src/utils/catalogLogic.ts` and `supabase/migrations/001_schema.sql`.
- **Auth transition**: Replace the temporary SQLite passcode login inside `#admin` (`src/services/authService.ts`) with Supabase Google Sign-In (`signInWithPopup`), keeping tokens strictly in memory.
- **Destructive UI confirmation**: Keep explicit confirmation modals in `#admin` before calling `replaceProductImage`, `deleteProductImage`, `replaceProductVideo`, or `deleteProductVideo`.
- **Drive thumbnail fallback**: Keep existing local `/image/` assets as fallback until all **158 unmapped staging images** are assigned to SKUs.

---

## 4. Safe Cutover & Rollback Plan

1. Keep `data/kyorp.sqlite` archived as a read-only backup until live Supabase orders, Sheets rows, Drive media, and WhatsApp alerts pass end-to-end smoke checks.
2. Add a backend feature flag (`STORAGE_BACKEND=sqlite|supabase`) during Part 3 rollout so rollback takes one environment change with zero data loss.
3. Run a final live smoke order (`KY-ORD-*`), confirm it appears in Supabase (`orders` + `order_items`), mirrors once to Google Sheets (`Orders` + `Order_Items` + `Sync_Audit`), triggers WhatsApp alerts, and updates `#track` on status change — then remove the smoke row cleanly.

---

## 5. Complete Part 2 Deliverables Index

- **Database Schema & Migrations**: `supabase/migrations/001_schema.sql` – `005_verify_schema.sql`
- **Supabase Setup & Env Docs**: `supabase/SETUP.md`, `supabase/env.example.supabase`
- **Drive Integration & Bulk Upload**: `backend/drive/config.js`, `driveClient.js`, `mediaManager.js`, `buildManifest.js`, `bulkUpload.js`, `manifest.json`, `apps-script/DriveMediaHelper.gs`, `SETUP.md`
- **Sheets Integration & Apps Script**: `backend/sheets/schema.js`, `sheetsSyncWorker.js`, `apps-script/SheetsSyncWebhook.gs`, `apps-script/SheetsSyncWebhook.txt`, `SETUP.md`
- **WhatsApp Cloud API**: `backend/whatsapp/templates.js`, `whatsappClient.js`, `notificationService.js`, `SETUP.md`
- **Testing & Integration Docs**: `backend/TESTING_REPORT.md`, `backend/PART3_INTEGRATION_GUIDE.md`
