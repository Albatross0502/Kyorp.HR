# KYORP — Phase 2F: Full Backend Testing Report

Generated after verifying all **Part 2** modules (`supabase/`, `backend/drive/`, `backend/sheets/`, `backend/whatsapp/`) alongside existing storefront & SQLite regression suites.

**Aggregate automated result: 28 / 28 tests passed · `vite build` succeeded · `tsc --noEmit` 0 errors.**

---

## 1. Automated Verification Summary

| Suite | Command | Result |
| :--- | :--- | :--- |
| Supabase SQL & seed integrity | `node --test supabase/tests/validate_schema.test.js` | **4 / 4 passed** |
| Google Drive media manager & manifest | `node --test backend/drive/mediaManager.test.js` | **4 / 4 passed** |
| Google Sheets outbox & HMAC sync | `node --test backend/sheets/sheetsSync.test.js` | **3 / 3 passed** |
| WhatsApp Cloud API & webhooks | `node --test backend/whatsapp/whatsapp.test.js` | **4 / 4 passed** |
| Existing API & frontend catalog logic | `npx --yes tsx --test src/utils/catalogLogic.test.ts server/api.test.js` | **13 / 13 passed** |
| Frontend production bundle | `vite build` (`compile_applet`) | **Succeeded** |
| TypeScript check | `tsc --noEmit` (`lint_applet`) | **0 errors** |

Existing SQLite state remains untouched: **`divisions: 15, products: 429, orders: 0, admin_credentials: 0`**.

---

## 2. Coverage Matrix (All 11 Required Phase 2F Areas)

| # | Area | Local Verification Performed | Pending Live External Check |
| :--- | :--- | :--- | :--- |
| 1 | **Database creation & retrieval** | Balanced SQL, transactions, all 14 tables, FK graph, GIN search index, `security_invoker` views verified statically; SQLite retrieval verified live. | Run `001`→`005` in Supabase SQL Editor (`psql` not installed in container). |
| 2 | **Product management operations** | Exact parity for **15 divisions / 429 SKUs** (`287 live`, `142 development`, `0 live` missing price) verified in `004_seed_catalog.sql`; live SKU price/status editing verified via API test. | Verify `catalog_editor` RBAC writes against live Supabase Auth JWT. |
| 3 | **Media upload & deletion** | Multipart (`<= 5 MB`) vs resumable (`> 5 MB`), folder caching, in-place replace preserving `drive_file_id`, trash-by-default delete, confirmation guards, and primary-image promotion verified; real manifest scanned **337 unique files (111.28 MB)**, deduplicated **3** identical files, skipped **1 `.docx`**. | Run `bulkUpload.js --execute --batch-size=25` against live Google Drive token. |
| 4 | **File permissions** | Least-privilege scope (`drive.file`), explicit `grantPublicReadPermission()` only when `makePublic: true`, Drive query escaping verified. | Confirm public thumbnail rendering inside browser after live Drive upload. |
| 5 | **Google Sheets synchronization** | All 6 tabs, row mappers, formula-injection escaping (`= + - @`), `_body/_ts/_sig` HMAC-SHA256 wire envelope, retry backoff (`30s → 30m`), dead-letter handling, and manual `replayEvent()` verified. | Paste `SheetsSyncWebhook.txt` into Google Sheet, deploy Web App, send live smoke event. |
| 6 | **Duplicate order prevention** | `idempotency_key` in `create_order_request()`, partial unique index `uq_outbox_create_once`, Apps Script `LockService` + `Sync_Audit` check + `Line Key`, and duplicate webhook returning idempotent `{ ok: true, status: "duplicate" }` verified. | Test concurrent live requests against Supabase + Apps Script. |
| 7 | **Authentication** | Existing API Bearer auth + logout revocation verified; Supabase Google OAuth setup documented in `supabase/SETUP.md`. | Enable Google provider in Supabase Dashboard and sign in once to link `auth_uid`. |
| 8 | **Access permissions (RLS/RBAC)** | RLS enabled on all **14 tables**, zero anon access to PII/admin/outbox/log tables, locked `search_path` on all `SECURITY DEFINER` helpers, `create_order_request` revoked from `anon`/`authenticated` verified. | Verify `anon` key gets empty/denied response on `orders` and `customers` in Supabase. |
| 9 | **Notification delivery** | All 5 Meta `UTILITY` templates, E.164 phone normalization, `GET` webhook handshake, `X-Hub-Signature-256` verification, delivery status parsing, and honest `queued_unconfigured` fallback (never fakes `sent`) verified. | Submit templates for Meta approval (24–48 hrs) and test live send with WABA credentials. |
| 10 | **Error handling** | Retryable (`429`/`5xx`) vs non-retryable (`4xx`) branching verified across Drive, Sheets, and WhatsApp clients; invalid SKU/MIME/size/phone/signature cleanly rejected. | Monitor `sheets_sync_outbox` and `notification_logs` after Part 3 launch. |
| 11 | **Backup & recovery** | Idempotent `ON CONFLICT` catalog seed (`004_seed_catalog.sql`), `ON DELETE RESTRICT` protecting historical orders, Drive trash-by-default deletion, and `pg_dump` instructions documented. | Schedule periodic `pg_dump` exports (Supabase Free does not include automated PITR). |
