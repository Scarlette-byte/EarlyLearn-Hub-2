-- Rollback for Migration 049 (non-destructive; preserves categories & materials data)
DROP INDEX IF EXISTS public.idx_materials_active_published;
DROP INDEX IF EXISTS public.idx_materials_category_id;

DROP POLICY IF EXISTS "categories_admin_all" ON public.categories;
DROP POLICY IF EXISTS "categories_auth_select" ON public.categories;

NOTIFY pgrst, 'reload schema';
