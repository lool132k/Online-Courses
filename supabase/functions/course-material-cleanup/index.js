import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const token = request.headers.get('X-Cleanup-Token');
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return new Response(null, { status: 401 });

  try {
    const url = Deno.env.get('SUPABASE_URL');
    const secret = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default
      ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !secret) return new Response(null, { status: 503 });
    const client = createClient(url, secret, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: paths, error } = await client.rpc('claim_course_material_purges', { p_cleanup_token: token });
    if (error) return new Response(null, { status: 503 });
    if (!Array.isArray(paths)) return new Response(null, { status: 401 });
    if (!paths.length) return Response.json({ removed: 0 });

    const removed = await client.storage.from('course-materials').remove(paths);
    if (removed.error) return new Response(null, { status: 503 });
    return Response.json({ removed: removed.data.length });
  } catch {
    return new Response(null, { status: 503 });
  }
});
