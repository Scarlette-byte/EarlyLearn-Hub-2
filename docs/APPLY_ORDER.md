# Database & App Apply Order

1. **Run new SQL migrations** in `supabase/migrations/` in numeric order in the Supabase SQL Editor.
2. **Post-rename check (Required after any table or column rename):** Run `supabase/diagnostics/rename_leftovers.sql` in the Supabase SQL Editor and confirm sections 1–4 return **0 rows** (no functions, views, triggers, or policies still referencing the old name).
3. **Reload PostgREST schema cache:** Run `NOTIFY pgrst, 'reload schema';` after migrations that add/rename tables, views, or RPC signatures.
4. **Deploy Edge Functions & Python Report Service** (if modified).
5. **Deploy the Frontend App** (`npm run build` + hosting deploy).
