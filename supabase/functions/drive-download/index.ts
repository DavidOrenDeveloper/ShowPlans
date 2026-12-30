// הורדת PDF מ-Google Drive. הפונקציה בודקת בשם המשתמש (RLS) שהוא רשאי לראות את הגרסה,
// ואז מזרימה את הקובץ מ-Drive בלי לטעון אותו לזיכרון. תומכת ב-Range.
// קריאה: GET ?v=<versionId>   עם Authorization: Bearer <access token של המשתמש>
import { authed, corsHeaders, googleToken, json } from '../_shared/mod.ts';

// ticket=1: ה-Worker ב-Cloudflare (cloudflare/files-worker.js) מקבל מזהה קובץ ואסימון ומוריד בעצמו. דורש את הסוד FILES_SECRET, כדי שהאסימון לא יגיע לדפדפן.
function fromWorker(req: Request): boolean {
  const want = Deno.env.get('FILES_SECRET') ?? '', got = req.headers.get('x-files-secret') ?? '';
  if (want.length < 20 || got.length !== want.length) return false;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) });
  try {
    const a = await authed(req);
    if (!a) return json(req, { error: 'unauthorized' }, 401);
    const q = new URL(req.url).searchParams, v = q.get('v'), ticket = q.get('ticket') === '1';
    if (ticket && !fromWorker(req)) return json(req, { error: 'bad_secret', message: 'FILES_SECRET חסר, קצר מ-20 תווים, או שונה בין Supabase ל-Cloudflare' }, 500);
    if (!v) return json(req, { error: 'missing_version' }, 400);

    // RLS: אם אין למשתמש הרשאה – לא תחזור שורה
    const { data, error } = await a.client.from('versions').select('drive_file_id').eq('id', v).eq('deleted', false).maybeSingle();
    if (error) return json(req, { error: 'db_error', step: 'select_version', message: 'db_error[select version]: ' + error.message }, 500);
    if (!data) return json(req, { error: 'not_found_or_forbidden', step: 'select_version', message: 'הגרסה לא נמצאה בענן או שאין הרשאה לראות אותה' }, 404);

    const token = await googleToken();
    if (ticket) return json(req, { fileId: data.drive_file_id, token });
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    const range = req.headers.get('range');
    if (range) headers['Range'] = range;
    const g = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(data.drive_file_id)}?alt=media`, { headers });
    if (!g.ok && g.status !== 206) { const t = (await g.text().catch(() => '')).slice(0, 300); console.error('drive download failed', g.status, t); return json(req, { error: 'drive_error', step: 'download', status: g.status, message: `drive_error[download ${g.status}]: ${t}` }, g.status === 416 ? 416 : 502); }

    const out = new Headers(corsHeaders(req));
    out.set('Content-Type', 'application/pdf');
    for (const h of ['content-length', 'content-range', 'accept-ranges']) { const x = g.headers.get(h); if (x) out.set(h, x); }
    out.set('Cache-Control', 'private, max-age=0, no-store');
    return new Response(g.body, { status: g.status, headers: out });
  } catch (e) {
    console.error(e);
    return json(req, { error: 'server_error', step: 'exception', message: String((e as Error).message ?? e) }, 500);
  }
});
