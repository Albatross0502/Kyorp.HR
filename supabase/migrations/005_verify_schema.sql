-- ============================================================================
-- KYORP — Phase 2B: Supabase Post-Migration Verification Script
-- Run this read-only script in Supabase SQL Editor after 001–004.
-- ============================================================================

-- 1. Confirm all 14 tables exist and have Row Level Security enabled
SELECT
  tablename AS table_name,
  rowsecurity AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'divisions',
    'products',
    'product_images',
    'product_videos',
    'customers',
    'orders',
    'order_items',
    'enquiries',
    'roles_permissions',
    'administrators',
    'website_content',
    'activity_logs',
    'sheets_sync_outbox',
    'notification_logs'
  )
ORDER BY tablename;

-- 2. Confirm exact catalog counts (expect 15 divisions, 429 products, 287 live, 142 development)
SELECT 'divisions' AS metric, COUNT(*)::INTEGER AS actual, 15 AS expected FROM public.divisions
UNION ALL
SELECT 'products_total', COUNT(*)::INTEGER, 429 FROM public.products
UNION ALL
SELECT 'products_live', COUNT(*)::INTEGER, 287 FROM public.products WHERE status = 'live'
UNION ALL
SELECT 'products_development', COUNT(*)::INTEGER, 142 FROM public.products WHERE status = 'development'
UNION ALL
SELECT 'roles_permissions', COUNT(*)::INTEGER, 4 FROM public.roles_permissions
UNION ALL
SELECT 'live_missing_price', COUNT(*)::INTEGER, 0 FROM public.products WHERE status = 'live' AND price_inr <= 0;

-- 3. Confirm division SKU counts match catalog summary view
SELECT
  num,
  id,
  name,
  status,
  total_sku_count,
  live_sku_count,
  min_price_inr,
  max_price_inr
FROM public.public_division_summary_view;

-- 4. Confirm RLS policies are present across all tables
SELECT
  tablename,
  policyname,
  cmd,
  roles
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 5. Confirm critical views & functions exist
SELECT table_name AS view_name
FROM information_schema.views
WHERE table_schema = 'public'
  AND table_name IN ('public_catalog_view', 'public_division_summary_view')
ORDER BY table_name;

SELECT routine_name
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_name IN (
    'set_updated_at',
    'generate_kyorp_reference',
    'create_order_request',
    'current_admin_role',
    'is_active_admin',
    'has_admin_permission'
  )
ORDER BY routine_name;
