# KYORP — Phase 2E: WhatsApp Business Cloud API Setup Guide

All Phase 2E deliverables live under `/backend/whatsapp/`. Uses the **official Meta WhatsApp Business Cloud API** (`graph.facebook.com/v21.0`). Your frontend (`src/`), `#admin` / `#track` routes, SQLite database, `/supabase/`, `/backend/drive/`, and `/backend/sheets/` remain **completely untouched**.

---

## 1. Account Requirements

1. **Meta Business Portfolio** (formerly Business Manager) — free to create at [business.facebook.com](https://business.facebook.com).
2. **Meta Developer App** with the **WhatsApp** product enabled.
3. **WhatsApp Business Account (WABA)** + a **dedicated phone number** (cannot be currently active on the regular WhatsApp mobile app).
4. **System User Permanent Access Token** scoped to `whatsapp_business_messaging` and `whatsapp_business_management` (never use temporary 24-hour tokens in production).
5. **Business Verification** inside Meta Business Settings (required to raise messaging limits and unlock production volume).

---

## 2. Message Templates Requiring Meta Approval (24–48 Hours)

Meta requires all **business-initiated** messages (outside a 24-hour customer service window) to use pre-approved templates. Submit these **5 `UTILITY` templates** under **WhatsApp Manager → Message Templates** (`en_US`):

| Template Name | Recipient | Category | Exact Body Text |
| :--- | :--- | :--- | :--- |
| `kyorp_admin_new_order` | Admin | `UTILITY` | `New KYORP order request {{1}} from {{2}} ({{3}} item(s), total INR {{4}}). Review and confirm in the KYORP Operations Console.` |
| `kyorp_admin_new_enquiry` | Admin | `UTILITY` | `New KYORP {{2}} enquiry {{1}} from {{3}}. Summary: {{4}}. Please follow up via the KYORP Operations Console.` |
| `kyorp_order_confirmed` | Customer | `UTILITY` | `Hello {{1}}, your KYORP order request {{2}} (INR {{3}}) has been confirmed. Our dispatch team will notify you once it is packed.` |
| `kyorp_order_status_update` | Customer | `UTILITY` | `Hello {{1}}, the status of your KYORP order {{2}} has changed to: {{3}}.` |
| `kyorp_order_reminder` | Admin / Customer | `UTILITY` | `Reminder for KYORP reference {{1}}: {{2}}` |

> **Approval tip**: Keep templates strictly transactional (no promotional discount copy inside `UTILITY` templates), otherwise Meta may reclassify them as `MARKETING` or reject them. Include realistic sample values when submitting.

---

## 3. Potential Charges & Free Tier

- **User-initiated service replies**: Meta provides up to **1,000 free service conversations/month** per WABA when customers message you first (free replies inside the 24-hour window).
- **Business-initiated `UTILITY` templates** (order confirmations, status updates, admin alerts, reminders): Billed directly by Meta per delivered message/conversation based on the recipient country rate card. Rates vary by country and can change — verify current India (`+91`) and international rates directly on Meta's official WhatsApp Business Platform pricing page before launching live notifications.
- **No middleman markup**: Using Meta's direct Cloud API avoids third-party BSP monthly subscription fees.

---

## 4. Server Environment Variables & Webhook Security

Set strictly on the server (never prefix with `VITE_`):

- `WHATSAPP_ACCESS_TOKEN` — System User permanent token.
- `WHATSAPP_PHONE_NUMBER_ID` — Numeric Phone Number ID from Meta App Dashboard.
- `WHATSAPP_BUSINESS_ACCOUNT_ID` — WABA ID.
- `WHATSAPP_APP_SECRET` — Used to verify incoming `X-Hub-Signature-256` HMAC signatures.
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN` — Random 12+ character string for Meta's `GET` webhook handshake.
- `WHATSAPP_ADMIN_NOTIFY_NUMBER` — Admin recipient in E.164 digits (e.g., `9198XXXXXXXX`).

Configure the Meta webhook callback URL to `https://<your-domain>/api/webhooks/whatsapp` (verifies `hub.verify_token` on `GET` and `X-Hub-Signature-256` on `POST` before updating `notification_logs`).

## 5. Operations Console Controls (`#admin → Integrations`)

Once the environment variables above are set on the server:
- **Verify API** — runs a read-only `GET /{phoneNumberId}` check against Meta Graph v21.0 (no template charge).
- **Templates (5)** — displays the exact `UTILITY` template names and body copy to submit in Meta WhatsApp Manager.
- **Notifications** — shows recent `queued`, `sent`, `delivered`, `read`, and `failed` alert records with error details.
- **Send Test** — dispatches `kyorp_order_reminder` to `WHATSAPP_ADMIN_NOTIFY_NUMBER` once your template is approved.
