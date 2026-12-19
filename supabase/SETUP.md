# KYORP — Phase 2B: Supabase PostgreSQL Setup Guide

All Phase 2B deliverables live under `/supabase/`. Your existing SQLite backend (`data/kyorp.sqlite`) and storefront frontend (`src/`) remain **completely untouched**.

---

## 1. Create a Free Supabase Project

1. Sign in at [supabase.com](https://supabase.com) and click **New Project**.
2. Choose a project name (e.g., `kyorp-production`), select the region closest to your customers (e.g., `ap-south-1` Mumbai), and generate a strong database password (save it in a password manager).
3. Wait ~1–2 minutes for PostgreSQL provisioning to finish.

> **Free-tier note**: Supabase Free includes a 500 MB PostgreSQL database and automatically **pauses after 7 days of inactivity**. You can unpause anytime from the dashboard, or upgrade to Pro when ready for always-on hosting and automated daily backups.

---

## 2. Run Migrations in Exact Order

Open **SQL Editor → New query** in your Supabase Dashboard and execute each file sequentially:

1. `supabase/migrations/001_schema.sql` — Creates all 14 tables, constraints, `updated_at` triggers, `generate_kyorp_reference()`, and atomic `create_order_request()`.
2. `supabase/migrations/002_indexes_and_views.sql` — Creates B-tree, partial, and GIN full-text search indexes plus `public_catalog_view` and `public_division_summary_view`.
3. `supabase/migrations/003_rls_security.sql` — Enables Row Level Security (RLS) on all 14 tables, adds RBAC helper functions with locked `search_path`, locks `create_order_request` to `service_role`, and denies anonymous access to PII/admin tables.
4. `supabase/migrations/004_seed_catalog.sql` — Seeds `roles_permissions` (4 RBAC roles), all **15 divisions**, all **429 core SKUs** (`287 live`, `142 development`), and `website_content` (`shipping_policy`). Safe to re-run (uses `ON CONFLICT`).
5. `supabase/migrations/005_verify_schema.sql` — Read-only verification script confirming all 14 tables, RLS ON, counts (`15 / 429 / 287 / 142 / 0 live missing price`), policies, views, and functions.

---

## 3. Configure Google OAuth (for Authorized Admins)

1. In Supabase Dashboard, go to **Authentication → Providers → Google**.
2. Enable **Google** and paste your Google Cloud OAuth Client ID and Client Secret (with authorized redirect URI set to the Supabase callback URL shown on that screen).
3. Sign in once as the owner so Supabase creates your row in `auth.users`.

---

## 4. Bootstrap the First `super_admin`

Run this once in **Supabase SQL Editor** after signing in with your owner Google account (replace with your real email):

```sql
INSERT INTO public.administrators (auth_uid, email, display_name, role, is_active)
SELECT id, email, COALESCE(raw_user_meta_data->>'full_name', 'KYORP Owner'), 'super_admin', TRUE
FROM auth.users
WHERE lower(email) = lower('owner@yourdomain.com')
ON CONFLICT (email_norm) DO UPDATE
  SET auth_uid = EXCLUDED.auth_uid,
      role = 'super_admin',
      is_active = TRUE;
```

---

## 5. Server Environment Variables (Secrets Safety)

Copy keys from **Project Settings → API** in Supabase into your server environment (template in `supabase/env.example.supabase`):

- `SUPABASE_URL` — Server-side API URL.
- `SUPABASE_SERVICE_ROLE_KEY` — **SERVER-SIDE ONLY.** Never prefix with `VITE_`, never commit to Git, and never place in frontend code.
- `SUPABASE_DB_URL` — Direct/pooled Postgres connection string (server-side migrations/backups only).
- `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` — Public anon keys (safe only because RLS in `003_rls_security.sql` blocks all sensitive tables).

---

## 6. Shipping Threshold Alignment Note

- `src/data/content.ts` defines `shippingThresholdINR: 1999` and `flatShippingINR: 150`.
- `src/utils/catalogLogic.ts` waives shipping when `subtotalINR >= 1999`, while the temporary SQLite `server/api.js` checks `subtotalINR > 1999`.
- `001_schema.sql`'s `create_order_request()` reads `shipping_policy` from `website_content` and uses `>= thresholdINR` to match the storefront calculation. Both can be aligned cleanly in Part 3.

---

## 7. Backup & Recovery Notes

- Export schema + data anytime via `pg_dump` (free) against `SUPABASE_DB_URL`.
- Re-running `004_seed_catalog.sql` is idempotent and will never duplicate SKUs or divisions.
- **Orders, enquiries, and activity logs** must never be truncated in production; `orders` uses `ON DELETE RESTRICT` on `customers` and `order_items` uses `ON DELETE RESTRICT` on `products` so historical orders cannot be orphaned.
