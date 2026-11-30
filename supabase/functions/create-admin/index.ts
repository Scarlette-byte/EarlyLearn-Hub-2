// Deprecated: Direct admin creation has been removed in favor of single-use expiring invites.
// Use the `admin-invite` Edge Function (issue + accept) or `scripts/bootstrap-first-admin.mjs`.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  return new Response(
    JSON.stringify({
      error: 'Gone: Direct admin creation is disabled. Use single-use admin invites (`admin-invite`).',
    }),
    {
      status: 410,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    }
  );
});
