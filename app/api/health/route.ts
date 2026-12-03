import { publicSupabase } from '../../../lib/public-supabase';

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const { error } = await publicSupabase().from('courses').select('id', { head: true })
      .limit(1).abortSignal(AbortSignal.timeout(3500));
    if (!error) return Response.json({ status: 'ok' }, { headers });
  } catch {
    // Missing configuration and connectivity failures use the same public response.
  }
  return Response.json({ status: 'unavailable' }, { status: 503, headers });
}
