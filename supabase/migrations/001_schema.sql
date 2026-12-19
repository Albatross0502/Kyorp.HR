-- ============================================================================
-- KYORP — Phase 2B: External Supabase PostgreSQL Schema
-- Migration: 001_schema.sql
--
-- Scope:
--   14 tables (12 core domain tables + 2 reliability/sync tables):
--     1. divisions
--     2. products
--     3. product_images
--     4. product_videos
--     5. customers
--     6. orders
--     7. order_items
--     8. enquiries
--     9. roles_permissions
--    10. administrators
--    11. website_content
--    12. activity_logs
--    13. sheets_sync_outbox
--    14. notification_logs
--
-- Design notes:
--   - Primary source of truth is Supabase PostgreSQL.
--   - Google Drive stores binary media; DB stores stable drive_file_id + metadata.
--   - Google Sheets mirrors confirmed records via sheets_sync_outbox (idempotent).
--   - All monetary values are stored as integer INR (no floating-point rounding).
--   - Idempotent: safe to inspect and apply cleanly on a fresh Supabase project.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- Shared trigger helper: keep updated_at accurate on every row modification
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. Divisions (15 KYORP divisions)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.divisions (
  id             TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9-]+$'),
  num            TEXT NOT NULL UNIQUE CHECK (num ~ '^[0-9]{2}$'),
  name           TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  sku_range      TEXT NOT NULL CHECK (char_length(trim(sku_range)) > 0),
  product_count  INTEGER NOT NULL DEFAULT 0 CHECK (product_count >= 0),
  status         TEXT NOT NULL CHECK (status IN ('live', 'development')),
  description    TEXT NOT NULL DEFAULT '',
  min_price_inr  INTEGER NOT NULL DEFAULT 0 CHECK (min_price_inr >= 0),
  max_price_inr  INTEGER NOT NULL DEFAULT 0 CHECK (max_price_inr >= min_price_inr),
  tone           TEXT NOT NULL DEFAULT '#1B2A22' CHECK (tone ~ '^#[0-9A-Fa-f]{6}$'),
  preview_sku    TEXT NOT NULL CHECK (preview_sku ~ '^[0-9]{3}$'),
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_divisions_updated_at ON public.divisions;
CREATE TRIGGER trg_divisions_updated_at
  BEFORE UPDATE ON public.divisions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Products (429 core SKUs preserved)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
  id              TEXT PRIMARY KEY,
  sku             TEXT NOT NULL UNIQUE CHECK (sku ~ '^[0-9]{3}$'),
  sku_num         INTEGER NOT NULL UNIQUE CHECK (sku_num > 0),
  division_id     TEXT NOT NULL REFERENCES public.divisions(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  name            TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  formulation     TEXT NOT NULL DEFAULT '',
  type            TEXT NOT NULL CHECK (char_length(trim(type)) > 0),
  status          TEXT NOT NULL CHECK (status IN ('live', 'development')),
  price_inr       INTEGER NOT NULL DEFAULT 0 CHECK (price_inr >= 0 AND price_inr <= 1000000),
  tone            TEXT NOT NULL DEFAULT '#1B2A22' CHECK (tone ~ '^#[0-9A-Fa-f]{6}$'),
  search_document TSVECTOR GENERATED ALWAYS AS (
    to_tsvector(
      'english',
      coalesce(sku, '') || ' ' ||
      coalesce(name, '') || ' ' ||
      coalesce(formulation, '') || ' ' ||
      coalesce(type, '')
    )
  ) STORED,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_live_products_have_price CHECK (status <> 'live' OR price_inr > 0)
);

DROP TRIGGER IF EXISTS trg_products_updated_at ON public.products;
CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. Product Images (Google Drive metadata; supports multiple images per SKU)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_images (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      TEXT NOT NULL REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE CASCADE,
  drive_file_id   TEXT NOT NULL UNIQUE CHECK (char_length(trim(drive_file_id)) > 0),
  drive_folder_id TEXT,
  file_name       TEXT NOT NULL CHECK (char_length(trim(file_name)) > 0),
  mime_type       TEXT NOT NULL CHECK (mime_type LIKE 'image/%'),
  size_bytes      BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  width_px        INTEGER CHECK (width_px IS NULL OR width_px > 0),
  height_px       INTEGER CHECK (height_px IS NULL OR height_px > 0),
  checksum_sha256 TEXT CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[0-9a-fA-F]{64}$'),
  alt_text        TEXT NOT NULL DEFAULT '',
  is_primary      BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Guarantee at most one primary image per product
CREATE UNIQUE INDEX IF NOT EXISTS uq_product_images_one_primary
  ON public.product_images (product_id)
  WHERE is_primary = TRUE;

DROP TRIGGER IF EXISTS trg_product_images_updated_at ON public.product_images;
CREATE TRIGGER trg_product_images_updated_at
  BEFORE UPDATE ON public.product_images
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Product Videos (Google Drive metadata; supports SKU videos & brand reels)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_videos (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      TEXT REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE CASCADE,
  reel_slot       SMALLINT CHECK (reel_slot IS NULL OR reel_slot BETWEEN 1 AND 20),
  drive_file_id   TEXT NOT NULL UNIQUE CHECK (char_length(trim(drive_file_id)) > 0),
  drive_folder_id TEXT,
  file_name       TEXT NOT NULL CHECK (char_length(trim(file_name)) > 0),
  title           TEXT NOT NULL DEFAULT '',
  description     TEXT NOT NULL DEFAULT '',
  mime_type       TEXT NOT NULL CHECK (mime_type LIKE 'video/%'),
  size_bytes      BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  duration_sec    INTEGER CHECK (duration_sec IS NULL OR duration_sec >= 0),
  poster_image_id UUID REFERENCES public.product_images(id) ON DELETE SET NULL,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_video_owner CHECK (product_id IS NOT NULL OR reel_slot IS NOT NULL)
);

DROP TRIGGER IF EXISTS trg_product_videos_updated_at ON public.product_videos;
CREATE TRIGGER trg_product_videos_updated_at
  BEFORE UPDATE ON public.product_videos
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Customers
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email           TEXT NOT NULL CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  email_norm      TEXT GENERATED ALWAYS AS (lower(trim(email))) STORED UNIQUE,
  name            TEXT NOT NULL CHECK (char_length(trim(name)) > 0),
  phone           TEXT NOT NULL CHECK (char_length(trim(phone)) >= 6),
  default_address TEXT NOT NULL DEFAULT '',
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Orders (server-authoritative INR pricing)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.orders (
  reference_id        TEXT PRIMARY KEY CHECK (reference_id ~ '^KY-ORD-[0-9]{8}-[A-Z0-9]{6}$'),
  customer_id         UUID NOT NULL REFERENCES public.customers(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'confirmed', 'packed', 'dispatched', 'delivered', 'cancelled')),
  currency_preference TEXT NOT NULL DEFAULT 'INR'
                        CHECK (currency_preference IN ('INR', 'USD', 'GBP')),
  billing_currency    TEXT NOT NULL DEFAULT 'INR'
                        CHECK (billing_currency = 'INR'),
  customer_name       TEXT NOT NULL CHECK (char_length(trim(customer_name)) > 0),
  customer_email      TEXT NOT NULL CHECK (customer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  customer_email_norm TEXT GENERATED ALWAYS AS (lower(trim(customer_email))) STORED,
  customer_phone      TEXT NOT NULL CHECK (char_length(trim(customer_phone)) >= 6),
  shipping_address    TEXT NOT NULL CHECK (char_length(trim(shipping_address)) >= 5),
  customer_notes      TEXT,
  subtotal_inr        INTEGER NOT NULL CHECK (subtotal_inr >= 0),
  shipping_inr        INTEGER NOT NULL CHECK (shipping_inr >= 0),
  total_inr           INTEGER NOT NULL CHECK (total_inr = subtotal_inr + shipping_inr),
  idempotency_key     TEXT UNIQUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_orders_updated_at ON public.orders;
CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. Order Items (historical price snapshot at submission time)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_items (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_reference_id TEXT NOT NULL REFERENCES public.orders(reference_id) ON UPDATE CASCADE ON DELETE CASCADE,
  product_id         TEXT NOT NULL REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  sku                TEXT NOT NULL CHECK (sku ~ '^[0-9]{3}$'),
  product_name       TEXT NOT NULL CHECK (char_length(trim(product_name)) > 0),
  quantity           INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  unit_price_inr     INTEGER NOT NULL CHECK (unit_price_inr >= 0),
  line_total_inr     INTEGER NOT NULL CHECK (line_total_inr = unit_price_inr * quantity),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_order_item_sku UNIQUE (order_reference_id, sku)
);

-- ----------------------------------------------------------------------------
-- 8. Enquiries (Institutional B2B, Contact Concierge, Newsletter)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.enquiries (
  reference_id       TEXT PRIMARY KEY CHECK (reference_id ~ '^KY-(INST|MSG|SUB)-[0-9]{8}-[A-Z0-9]{6}$'),
  kind               TEXT NOT NULL CHECK (kind IN ('institutional', 'contact', 'newsletter')),
  status             TEXT NOT NULL DEFAULT 'new'
                       CHECK (status IN ('new', 'reviewing', 'in_progress', 'quoted', 'resolved', 'closed', 'active', 'unsubscribed')),
  organisation_name  TEXT,
  organisation_type  TEXT CHECK (
                       organisation_type IS NULL OR
                       organisation_type IN ('hospitality', 'healthcare', 'corporate', 'export', 'distributor', 'private_label')
                     ),
  contact_name       TEXT,
  email              TEXT NOT NULL CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  email_norm         TEXT GENERATED ALWAYS AS (lower(trim(email))) STORED,
  phone              TEXT,
  monthly_volume     TEXT,
  topic              TEXT CHECK (
                       topic IS NULL OR
                       topic IN ('general', 'order', 'clinical', 'press')
                     ),
  message            TEXT,
  idempotency_key    TEXT UNIQUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_enquiry_kind_status CHECK (
    (kind = 'institutional' AND status IN ('new', 'reviewing', 'quoted', 'closed')) OR
    (kind = 'contact'       AND status IN ('new', 'in_progress', 'resolved')) OR
    (kind = 'newsletter'    AND status IN ('active', 'unsubscribed'))
  ),
  CONSTRAINT chk_institutional_fields CHECK (
    kind <> 'institutional' OR (
      organisation_name IS NOT NULL AND char_length(trim(organisation_name)) > 0 AND
      organisation_type IS NOT NULL AND
      contact_name IS NOT NULL AND char_length(trim(contact_name)) > 0 AND
      message IS NOT NULL AND char_length(trim(message)) > 0
    )
  ),
  CONSTRAINT chk_contact_fields CHECK (
    kind <> 'contact' OR (
      contact_name IS NOT NULL AND char_length(trim(contact_name)) > 0 AND
      topic IS NOT NULL AND
      message IS NOT NULL AND char_length(trim(message)) > 0
    )
  )
);

-- Prevent duplicate newsletter rows per email address
CREATE UNIQUE INDEX IF NOT EXISTS uq_enquiries_newsletter_email
  ON public.enquiries (email_norm)
  WHERE kind = 'newsletter';

DROP TRIGGER IF EXISTS trg_enquiries_updated_at ON public.enquiries;
CREATE TRIGGER trg_enquiries_updated_at
  BEFORE UPDATE ON public.enquiries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 9. Roles & Permissions (RBAC)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.roles_permissions (
  role         TEXT PRIMARY KEY CHECK (role IN ('super_admin', 'ops_manager', 'catalog_editor', 'viewer')),
  description  TEXT NOT NULL DEFAULT '',
  permissions  JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(permissions) = 'array'),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_roles_permissions_updated_at ON public.roles_permissions;
CREATE TRIGGER trg_roles_permissions_updated_at
  BEFORE UPDATE ON public.roles_permissions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 10. Administrators (linked to Supabase auth.users via auth_uid)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.administrators (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_uid     UUID UNIQUE,
  email        TEXT NOT NULL CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  email_norm   TEXT GENERATED ALWAYS AS (lower(trim(email))) STORED UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  role         TEXT NOT NULL REFERENCES public.roles_permissions(role) ON UPDATE CASCADE ON DELETE RESTRICT,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_administrators_updated_at ON public.administrators;
CREATE TRIGGER trg_administrators_updated_at
  BEFORE UPDATE ON public.administrators
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 11. Website Content (structured settings & localised editorial blocks)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.website_content (
  key          TEXT PRIMARY KEY CHECK (key ~ '^[a-z0-9_.:-]+$'),
  section      TEXT NOT NULL CHECK (char_length(trim(section)) > 0),
  locale       TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi', 'fr', 'es', 'it', 'de')),
  value_json   JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_public    BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by   UUID REFERENCES public.administrators(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_website_content_updated_at ON public.website_content;
CREATE TRIGGER trg_website_content_updated_at
  BEFORE UPDATE ON public.website_content
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 12. Activity Logs (append-only audit trail)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id             BIGSERIAL PRIMARY KEY,
  actor_admin_id UUID REFERENCES public.administrators(id) ON DELETE SET NULL,
  actor_email    TEXT,
  action         TEXT NOT NULL CHECK (char_length(trim(action)) > 0),
  entity_type    TEXT NOT NULL CHECK (char_length(trim(entity_type)) > 0),
  entity_id      TEXT,
  metadata_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 13. Google Sheets Sync Outbox (idempotent retry queue; Phase 2D consumer)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sheets_sync_outbox (
  id             BIGSERIAL PRIMARY KEY,
  event_id       UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  entity_type    TEXT NOT NULL CHECK (entity_type IN ('order', 'order_status', 'institutional', 'contact', 'newsletter')),
  reference_id   TEXT NOT NULL CHECK (char_length(trim(reference_id)) > 0),
  payload_json   JSONB NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'synced', 'failed')),
  attempts       INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts   INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  last_error     TEXT,
  next_retry_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  synced_at      TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate creation sync rows while allowing multiple order_status transitions
CREATE UNIQUE INDEX IF NOT EXISTS uq_outbox_create_once
  ON public.sheets_sync_outbox (entity_type, reference_id)
  WHERE entity_type IN ('order', 'institutional', 'contact', 'newsletter');

DROP TRIGGER IF EXISTS trg_sheets_sync_outbox_updated_at ON public.sheets_sync_outbox;
CREATE TRIGGER trg_sheets_sync_outbox_updated_at
  BEFORE UPDATE ON public.sheets_sync_outbox
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 14. WhatsApp / Notification Logs (Phase 2E consumer)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_logs (
  id                  BIGSERIAL PRIMARY KEY,
  channel             TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp', 'email')),
  event_type          TEXT NOT NULL CHECK (event_type IN ('new_order', 'new_enquiry', 'order_confirmed', 'order_status_changed', 'reminder')),
  reference_id        TEXT,
  recipient           TEXT NOT NULL CHECK (char_length(trim(recipient)) >= 5),
  template_name       TEXT NOT NULL CHECK (char_length(trim(template_name)) > 0),
  provider_message_id TEXT,
  status              TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed')),
  attempts            INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error          TEXT,
  sent_at             TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_notification_logs_updated_at ON public.notification_logs;
CREATE TRIGGER trg_notification_logs_updated_at
  BEFORE UPDATE ON public.notification_logs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- Helper: Generate KYORP reference IDs (e.g., KY-ORD-20261219-A1B2C3)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_kyorp_reference(prefix TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  date_part TEXT := to_char(NOW() AT TIME ZONE 'UTC', 'YYYYMMDD');
  rand_part TEXT := upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));
BEGIN
  IF prefix NOT IN ('ORD', 'INST', 'MSG', 'SUB') THEN
    RAISE EXCEPTION 'Invalid reference prefix: %', prefix;
  END IF;
  RETURN format('KY-%s-%s-%s', prefix, date_part, rand_part);
END;
$$;

-- ----------------------------------------------------------------------------
-- Atomic Order Creation Function (service-role only — see 003_rls_security.sql)
-- Recomputes authoritative INR totals from products table, rejects development
-- SKUs, prevents duplicate orders via idempotency_key, and enqueues Sheets sync.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_order_request(
  p_customer_name        TEXT,
  p_customer_email       TEXT,
  p_customer_phone       TEXT,
  p_shipping_address     TEXT,
  p_items                JSONB,
  p_currency_preference  TEXT DEFAULT 'INR',
  p_customer_notes       TEXT DEFAULT NULL,
  p_idempotency_key      TEXT DEFAULT NULL
)
RETURNS TABLE (
  reference_id TEXT,
  status       TEXT,
  subtotal_inr INTEGER,
  shipping_inr INTEGER,
  total_inr    INTEGER,
  created_at   TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing      public.orders%ROWTYPE;
  v_customer_id   UUID;
  v_ref           TEXT;
  v_subtotal      INTEGER := 0;
  v_shipping      INTEGER := 0;
  v_threshold     INTEGER := 1999;
  v_flat_shipping INTEGER := 150;
  v_item          JSONB;
  v_sku           TEXT;
  v_qty           INTEGER;
  v_prod          public.products%ROWTYPE;
  v_now           TIMESTAMPTZ := NOW();
  v_policy        JSONB;
BEGIN
  IF p_idempotency_key IS NOT NULL AND char_length(trim(p_idempotency_key)) > 0 THEN
    SELECT * INTO v_existing FROM public.orders WHERE idempotency_key = trim(p_idempotency_key);
    IF FOUND THEN
      RETURN QUERY SELECT v_existing.reference_id, v_existing.status, v_existing.subtotal_inr, v_existing.shipping_inr, v_existing.total_inr, v_existing.created_at;
      RETURN;
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item.';
  END IF;

  SELECT value_json INTO v_policy FROM public.website_content WHERE key = 'shipping_policy';
  IF v_policy IS NOT NULL THEN
    v_threshold := COALESCE((v_policy->>'thresholdINR')::INTEGER, 1999);
    v_flat_shipping := COALESCE((v_policy->>'flatShippingINR')::INTEGER, 150);
  END IF;

  -- Upsert customer by normalized email
  INSERT INTO public.customers (email, name, phone, default_address)
  VALUES (trim(p_customer_email), trim(p_customer_name), trim(p_customer_phone), trim(p_shipping_address))
  ON CONFLICT (email_norm) DO UPDATE
    SET name = EXCLUDED.name,
        phone = EXCLUDED.phone,
        default_address = EXCLUDED.default_address,
        updated_at = NOW()
  RETURNING id INTO v_customer_id;

  -- Compute authoritative subtotal
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_sku := lpad(trim(COALESCE(v_item->>'sku', '')), 3, '0');
    v_qty := (v_item->>'quantity')::INTEGER;
    IF v_qty IS NULL OR v_qty < 1 OR v_qty > 999 THEN
      RAISE EXCEPTION 'Invalid quantity for SKU %', v_sku;
    END IF;

    SELECT * INTO v_prod FROM public.products WHERE sku = v_sku;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Unknown SKU: %', v_sku;
    END IF;
    IF v_prod.status <> 'live' OR v_prod.price_inr <= 0 THEN
      RAISE EXCEPTION 'SKU % is not currently available for order requests', v_sku;
    END IF;

    v_subtotal := v_subtotal + (v_prod.price_inr * v_qty);
  END LOOP;

  v_shipping := CASE WHEN v_subtotal >= v_threshold THEN 0 ELSE v_flat_shipping END;
  v_ref := public.generate_kyorp_reference('ORD');

  INSERT INTO public.orders (
    reference_id, customer_id, status, currency_preference, billing_currency,
    customer_name, customer_email, customer_phone, shipping_address, customer_notes,
    subtotal_inr, shipping_inr, total_inr, idempotency_key, created_at, updated_at
  ) VALUES (
    v_ref, v_customer_id, 'pending', COALESCE(p_currency_preference, 'INR'), 'INR',
    trim(p_customer_name), trim(p_customer_email), trim(p_customer_phone), trim(p_shipping_address), p_customer_notes,
    v_subtotal, v_shipping, v_subtotal + v_shipping, NULLIF(trim(COALESCE(p_idempotency_key, '')), ''), v_now, v_now
  );

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_sku := lpad(trim(COALESCE(v_item->>'sku', '')), 3, '0');
    v_qty := (v_item->>'quantity')::INTEGER;
    SELECT * INTO v_prod FROM public.products WHERE sku = v_sku;

    INSERT INTO public.order_items (
      order_reference_id, product_id, sku, product_name, quantity, unit_price_inr, line_total_inr
    ) VALUES (
      v_ref, v_prod.id, v_prod.sku, v_prod.name, v_qty, v_prod.price_inr, v_prod.price_inr * v_qty
    );
  END LOOP;

  -- Enqueue Google Sheets sync event (Phase 2D consumer)
  INSERT INTO public.sheets_sync_outbox (entity_type, reference_id, payload_json, status)
  VALUES (
    'order',
    v_ref,
    jsonb_build_object(
      'referenceId', v_ref,
      'customerName', trim(p_customer_name),
      'customerEmail', trim(p_customer_email),
      'customerPhone', trim(p_customer_phone),
      'shippingAddress', trim(p_shipping_address),
      'currencyPreference', COALESCE(p_currency_preference, 'INR'),
      'customerNotes', p_customer_notes,
      'subtotalINR', v_subtotal,
      'shippingINR', v_shipping,
      'totalINR', v_subtotal + v_shipping,
      'status', 'pending',
      'createdAt', v_now,
      'items', COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'productId', oi.product_id,
              'sku', oi.sku,
              'productName', oi.product_name,
              'quantity', oi.quantity,
              'unitPriceINR', oi.unit_price_inr,
              'lineTotalINR', oi.line_total_inr
            )
            ORDER BY oi.sku ASC
          )
          FROM public.order_items oi
          WHERE oi.order_reference_id = v_ref
        ),
        '[]'::jsonb
      )
    ),
    'pending'
  )
  ON CONFLICT (entity_type, reference_id) WHERE entity_type IN ('order', 'institutional', 'contact', 'newsletter') DO NOTHING;

  RETURN QUERY SELECT v_ref, 'pending'::TEXT, v_subtotal, v_shipping, v_subtotal + v_shipping, v_now;
END;
$$;

COMMIT;
