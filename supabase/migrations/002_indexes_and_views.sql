-- ============================================================================
-- KYORP — Phase 2B: Indexes & Public Read Views
-- Migration: 002_indexes_and_views.sql
-- ============================================================================

BEGIN;

-- Catalog browsing, filtering, and full-text search
CREATE INDEX IF NOT EXISTS idx_products_division_status_sku
  ON public.products (division_id, status, sku_num);

CREATE INDEX IF NOT EXISTS idx_products_type
  ON public.products (lower(type));

CREATE INDEX IF NOT EXISTS idx_products_search_gin
  ON public.products USING GIN (search_document);

CREATE INDEX IF NOT EXISTS idx_products_live_price
  ON public.products (price_inr, sku_num)
  WHERE status = 'live';

-- Media lookup indexes
CREATE INDEX IF NOT EXISTS idx_product_images_product_sort
  ON public.product_images (product_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_product_videos_product_sort
  ON public.product_videos (product_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_product_videos_reel_slot
  ON public.product_videos (reel_slot)
  WHERE reel_slot IS NOT NULL AND is_active = TRUE;

-- Customer, order, and enquiry operations
CREATE INDEX IF NOT EXISTS idx_orders_customer_created
  ON public.orders (customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_status_created
  ON public.orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_email_ref
  ON public.orders (customer_email_norm, reference_id);

CREATE INDEX IF NOT EXISTS idx_order_items_order_ref
  ON public.order_items (order_reference_id);

CREATE INDEX IF NOT EXISTS idx_order_items_product_id
  ON public.order_items (product_id);

CREATE INDEX IF NOT EXISTS idx_enquiries_kind_status_created
  ON public.enquiries (kind, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_enquiries_email_norm
  ON public.enquiries (email_norm);

-- Admin & audit trail
CREATE INDEX IF NOT EXISTS idx_administrators_role_active
  ON public.administrators (role, is_active);

CREATE INDEX IF NOT EXISTS idx_activity_logs_created
  ON public.activity_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_logs_entity
  ON public.activity_logs (entity_type, entity_id);

-- Integration worker polling indexes (partial indexes keep queue scans tiny)
CREATE INDEX IF NOT EXISTS idx_sheets_outbox_pending
  ON public.sheets_sync_outbox (next_retry_at, id)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_notification_logs_queued
  ON public.notification_logs (created_at, id)
  WHERE status IN ('queued', 'failed');

CREATE INDEX IF NOT EXISTS idx_notification_logs_ref
  ON public.notification_logs (reference_id);

-- ----------------------------------------------------------------------------
-- Read-only public storefront views (security_invoker preserves caller RLS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.public_catalog_view
WITH (security_invoker = true) AS
SELECT
  p.id,
  p.sku,
  p.sku_num,
  p.division_id,
  d.name AS division_name,
  d.num AS division_num,
  p.name,
  p.formulation,
  p.type,
  p.status,
  p.price_inr,
  p.tone,
  img.drive_file_id AS primary_drive_file_id,
  img.alt_text AS primary_image_alt
FROM public.products p
JOIN public.divisions d ON d.id = p.division_id
LEFT JOIN public.product_images img
  ON img.product_id = p.id AND img.is_primary = TRUE;

CREATE OR REPLACE VIEW public.public_division_summary_view
WITH (security_invoker = true) AS
SELECT
  d.id,
  d.num,
  d.name,
  d.sku_range,
  d.status,
  d.description,
  d.tone,
  d.preview_sku,
  COUNT(p.id)::INTEGER AS total_sku_count,
  COUNT(p.id) FILTER (WHERE p.status = 'live')::INTEGER AS live_sku_count,
  COALESCE(MIN(p.price_inr) FILTER (WHERE p.status = 'live' AND p.price_inr > 0), d.min_price_inr)::INTEGER AS min_price_inr,
  COALESCE(MAX(p.price_inr) FILTER (WHERE p.status = 'live' AND p.price_inr > 0), d.max_price_inr)::INTEGER AS max_price_inr
FROM public.divisions d
LEFT JOIN public.products p ON p.division_id = d.id
GROUP BY d.id
ORDER BY d.sort_order ASC, d.num ASC;

COMMIT;
