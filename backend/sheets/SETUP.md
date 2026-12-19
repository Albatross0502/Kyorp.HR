# KYORP — Phase 2D: Google Sheets & Apps Script Setup Guide

All Phase 2D deliverables live under `/backend/sheets/`. **Supabase PostgreSQL (`public.sheets_sync_outbox`) remains the primary source of truth** — Google Sheets is an automatic, idempotent operational mirror. Your frontend (`src/`), `#admin` / `#track` routes, and SQLite database remain **completely untouched**.

---

## 1. Workbook Structure (6 Tabs)

1. **`Orders`** — One row per `KY-ORD-*` order (Order ID, date, status, customer details, SKU summary, subtotal/shipping/total INR, currency preference, notes, last synced).
2. **`Order_Items`** — One row per SKU line item (`Line Key = {referenceId}:{sku}` prevents duplicates).
3. **`Institutional_Enquiries`** — One row per `KY-INST-*` B2B enquiry.
4. **`Contact_Messages`** — One row per `KY-MSG-*` concierge enquiry.
5. **`Newsletter`** — Deduplicated subscriber emails.
6. **`Sync_Audit`** — Append-only webhook log keyed by `eventId`.

---

## 2. Deploy the Apps Script Webhook

1. Create a new Google Sheet named `KYORP Operations Register`.
2. Open **Extensions → Apps Script**, paste `backend/sheets/apps-script/SheetsSyncWebhook.gs` into `Code.gs`, and save.
3. Open **Project Settings → Script Properties** and add:
   - `SHARED_SECRET`: a strong random secret (32+ characters; same value as server `GOOGLE_APPS_SCRIPT_SHARED_SECRET`).
   - `SPREADSHEET_ID`: optional (defaults to the active spreadsheet).
4. Run **`initializeKyorpWorkbook()`** once inside the editor to create all 6 tabs with styled, frozen headers.
5. Click **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone** (required for server-to-Apps-Script calls; protected by HMAC-SHA256 signature + 5-minute replay window + `LockService`).
6. Copy the generated `/exec` Web App URL into your server environment as `GOOGLE_APPS_SCRIPT_WEBHOOK_URL` and set `GOOGLE_APPS_SCRIPT_SHARED_SECRET` to the exact same secret (minimum 16 chars; 32+ recommended).
7. Restart the server, open `#admin → Integrations`, and click **Verify Webhook** to confirm HMAC authentication and all 6 workbook tabs without creating dummy rows.

> **Important Apps Script transport note**: Google Apps Script Web Apps do not expose custom HTTP request headers (`X-Kyorp-Signature`) to `doPost(e)`. `sheetsSyncWorker.js` sends `{ _body: rawBody, _ts: timestamp, _sig: signature }` in the JSON body over HTTPS with a 15-second timeout so `SheetsSyncWebhook.gs` (mirrored identically in `SheetsSyncWebhook.txt`) verifies the exact HMAC-SHA256 signature cleanly.

---

## 3. Duplicate Prevention & Retry Flow

1. Every confirmed order/enquiry/status change writes atomically to **`public.sheets_sync_outbox`** (Supabase) or **`integration_outbox`** (SQLite).
2. `createSheetsSyncWorker().drainOnce()` (triggered from `#admin → Integrations → Sync Outbox Now`) signs each event and posts it to Apps Script.
3. Apps Script acquires `LockService.getScriptLock()`, verifies `eventId` in `Sync_Audit` and `reference_id` in the target tab (case-insensitive for `Newsletter` emails), and returns `{ ok: true, status: "inserted" | "updated" | "duplicate" }`.
4. Failed requests automatically schedule exponential backoff retries (`30s → 60s → 120s → 240s`, capped at 30 min, up to `max_attempts`). Exhausted events move to `dead_letter` for inspection in the **Recent Outbox Events** list and manual **Replay** (`POST /api/admin/integrations/sheets/replay/:eventId`).

---

## 4. Security & Free-Tier Limits

- **Formula injection protection**: Untrusted cells starting with `= + - @ \t \r` are prefixed with `'` on both server (`escapeSheetCell`) and Apps Script (`sanitizeCell_`).
- **HTTPS + HMAC-SHA256**: Only `https://` webhook URLs are accepted in production; `doGet()` returns a safe error JSON without exposing sheet data or secrets.
- **No secrets in frontend or code**: `GOOGLE_APPS_SCRIPT_SHARED_SECRET` lives only in server environment variables and Apps Script Script Properties.
- **Free tier limits**: 10 million cells per Google Sheet; 6 minutes per Apps Script execution; 20,000–100,000 URL Fetch calls/day.
