-- ============================================================================
-- KYORP — Phase 2B: Row Level Security (RLS) & RBAC Policies
-- Migration: 003_rls_security.sql
--
-- Security posture:
--   - RLS is ENABLED on ALL 14 tables.
--   - Public (anon) callers can ONLY read catalog, media metadata, and public
--     website_content rows.
--   - Customers, Orders, Order Items, Enquiries, Administrators, Roles,
--     Activity Logs, Sheets Outbox, and Notification Logs are DENIED to anon.
--   - Customer order/enquiry writes run strictly via the Express backend using
--     the server-only service_role key (never exposed in frontend code).
--   - Authenticated admins are authorized via active rows in administrators
--     linked to Supabase auth.uid() and checked against roles_permissions.
--   - SECURITY DEFINER helpers lock search_path to public, pg_temp.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- Enable RLS on every table
-- ----------------------------------------------------------------------------
ALTER TABLE public.divisions          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_images     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_videos     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enquiries          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles_permissions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.administrators     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_content    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sheets_sync_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_logs  ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- RBAC helper functions (avoid policy recursion; locked search_path)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_admin_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT a.role
  FROM public.administrators a
  WHERE a.auth_uid = auth.uid()
    AND a.is_active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.current_admin_role() IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.has_admin_permission(required_permission TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.administrators a
    JOIN public.roles_permissions rp ON rp.role = a.role
    WHERE a.auth_uid = auth.uid()
      AND a.is_active = TRUE
      AND (
        rp.permissions ? '*'
        OR rp.permissions ? required_permission
      )
  );
$$;

-- Restrict RPC execution: create_order_request is server-side (service_role) only
REVOKE ALL ON FUNCTION public.create_order_request(TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_order_request(TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, TEXT) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_request(TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- Public read-only catalog & media policies
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS divisions_public_read ON public.divisions;
CREATE POLICY divisions_public_read ON public.divisions
  FOR SELECT TO anon, authenticated
  USING (status IN ('live', 'development'));

DROP POLICY IF EXISTS divisions_admin_write ON public.divisions;
CREATE POLICY divisions_admin_write ON public.divisions
  FOR ALL TO authenticated
  USING (public.has_admin_permission('catalog:write'))
  WITH CHECK (public.has_admin_permission('catalog:write'));

DROP POLICY IF EXISTS products_public_read ON public.products;
CREATE POLICY products_public_read ON public.products
  FOR SELECT TO anon, authenticated
  USING (status IN ('live', 'development'));

DROP POLICY IF EXISTS products_admin_write ON public.products;
CREATE POLICY products_admin_write ON public.products
  FOR ALL TO authenticated
  USING (public.has_admin_permission('catalog:write'))
  WITH CHECK (public.has_admin_permission('catalog:write'));

DROP POLICY IF EXISTS product_images_public_read ON public.product_images;
CREATE POLICY product_images_public_read ON public.product_images
  FOR SELECT TO anon, authenticated
  USING (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_id));

DROP POLICY IF EXISTS product_images_admin_write ON public.product_images;
CREATE POLICY product_images_admin_write ON public.product_images
  FOR ALL TO authenticated
  USING (public.has_admin_permission('media:write'))
  WITH CHECK (public.has_admin_permission('media:write'));

DROP POLICY IF EXISTS product_videos_public_read ON public.product_videos;
CREATE POLICY product_videos_public_read ON public.product_videos
  FOR SELECT TO anon, authenticated
  USING (is_active = TRUE);

DROP POLICY IF EXISTS product_videos_admin_write ON public.product_videos;
CREATE POLICY product_videos_admin_write ON public.product_videos
  FOR ALL TO authenticated
  USING (public.has_admin_permission('media:write'))
  WITH CHECK (public.has_admin_permission('media:write'));

DROP POLICY IF EXISTS website_content_public_read ON public.website_content;
CREATE POLICY website_content_public_read ON public.website_content
  FOR SELECT TO anon, authenticated
  USING (is_public = TRUE);

DROP POLICY IF EXISTS website_content_admin_read ON public.website_content;
CREATE POLICY website_content_admin_read ON public.website_content
  FOR SELECT TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS website_content_admin_write ON public.website_content;
CREATE POLICY website_content_admin_write ON public.website_content
  FOR ALL TO authenticated
  USING (public.has_admin_permission('content:write'))
  WITH CHECK (public.has_admin_permission('content:write'));

-- ----------------------------------------------------------------------------
-- Protected PII & operations tables (zero anon access)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS customers_admin_read ON public.customers;
CREATE POLICY customers_admin_read ON public.customers
  FOR SELECT TO authenticated
  USING (public.has_admin_permission('orders:read'));

DROP POLICY IF EXISTS customers_admin_update ON public.customers;
CREATE POLICY customers_admin_update ON public.customers
  FOR UPDATE TO authenticated
  USING (public.has_admin_permission('orders:write'))
  WITH CHECK (public.has_admin_permission('orders:write'));

DROP POLICY IF EXISTS orders_admin_read ON public.orders;
CREATE POLICY orders_admin_read ON public.orders
  FOR SELECT TO authenticated
  USING (public.has_admin_permission('orders:read'));

DROP POLICY IF EXISTS orders_admin_update ON public.orders;
CREATE POLICY orders_admin_update ON public.orders
  FOR UPDATE TO authenticated
  USING (public.has_admin_permission('orders:write'))
  WITH CHECK (public.has_admin_permission('orders:write'));

DROP POLICY IF EXISTS order_items_admin_read ON public.order_items;
CREATE POLICY order_items_admin_read ON public.order_items
  FOR SELECT TO authenticated
  USING (public.has_admin_permission('orders:read'));

DROP POLICY IF EXISTS enquiries_admin_read ON public.enquiries;
CREATE POLICY enquiries_admin_read ON public.enquiries
  FOR SELECT TO authenticated
  USING (public.has_admin_permission('enquiries:read'));

DROP POLICY IF EXISTS enquiries_admin_update ON public.enquiries;
CREATE POLICY enquiries_admin_update ON public.enquiries
  FOR UPDATE TO authenticated
  USING (public.has_admin_permission('enquiries:write'))
  WITH CHECK (public.has_admin_permission('enquiries:write'));

-- ----------------------------------------------------------------------------
-- Admin RBAC & audit tables
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS roles_permissions_admin_read ON public.roles_permissions;
CREATE POLICY roles_permissions_admin_read ON public.roles_permissions
  FOR SELECT TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS roles_permissions_super_write ON public.roles_permissions;
CREATE POLICY roles_permissions_super_write ON public.roles_permissions
  FOR ALL TO authenticated
  USING (public.has_admin_permission('*'))
  WITH CHECK (public.has_admin_permission('*'));

DROP POLICY IF EXISTS administrators_self_or_super_read ON public.administrators;
CREATE POLICY administrators_self_or_super_read ON public.administrators
  FOR SELECT TO authenticated
  USING (auth_uid = auth.uid() OR public.has_admin_permission('admins:manage'));

DROP POLICY IF EXISTS administrators_super_write ON public.administrators;
CREATE POLICY administrators_super_write ON public.administrators
  FOR ALL TO authenticated
  USING (public.has_admin_permission('admins:manage'))
  WITH CHECK (public.has_admin_permission('admins:manage'));

-- Append-only activity log: admins with logs:read may view; inserts allowed for active admins; no update/delete
DROP POLICY IF EXISTS activity_logs_admin_read ON public.activity_logs;
CREATE POLICY activity_logs_admin_read ON public.activity_logs
  FOR SELECT TO authenticated
  USING (public.has_admin_permission('logs:read'));

DROP POLICY IF EXISTS activity_logs_admin_insert ON public.activity_logs;
CREATE POLICY activity_logs_admin_insert ON public.activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_admin());

-- Integration outbox & notification logs: read-only for ops/super admins; writes via service_role backend
DROP POLICY IF EXISTS sheets_outbox_admin_read ON public.sheets_sync_outbox;
CREATE POLICY sheets_outbox_admin_read ON public.sheets_sync_outbox
  FOR SELECT TO authenticated
  USING (public.has_admin_permission('integrations:read'));

DROP POLICY IF EXISTS notification_logs_admin_read ON public.notification_logs;
CREATE POLICY notification_logs_admin_read ON public.notification_logs
  FOR SELECT TO authenticated
  USING (public.has_admin_permission('integrations:read'));

COMMIT;
