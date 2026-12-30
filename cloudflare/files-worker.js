// הורדת PDF מ-Google Drive בלי שהקובץ יעבור דרך Supabase (שם כל קובץ נספר במכסת התעבורה).
// ה-Worker לא מחליט על הרשאות: הוא מעביר ל-drive-download את הכניסה של המשתמש, ומקבל מזהה קובץ ואסימון Drive רק אם מותר לו לראות את הגרסה.
// הקובץ מוזרם מ-Drive בלי להישמר כאן. קריאה: GET ?v=<versionId> עם Authorization, ואפשר Range.
// Secret אחד ב-Cloudflare: FILES_SECRET (אותו ערך בדיוק כמו ב-Secrets של Supabase).
const TICKET = 'https://yokgltxcmnfgwygvecnc.supabase.co/functions/v1/drive-download';
const CORS = {
  'Access-Control-Allow-Origin': '*', // אין עוגיות: בלי אסימון של משתמש מחובר לא מקבלים כלום
  'Access-Control-Allow-Headers': 'authorization, range, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Expose-Headers': 'content-length, content-range, accept-ranges, content-type',
  'Access-Control-Max-Age': '86400',
};
const fail = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (req.method !== 'GET') return fail(405, { error: 'method' });
    const v = new URL(req.url).searchParams.get('v'), auth = req.headers.get('authorization');
    if (!v) return fail(400, { error: 'missing_version' });
    if (!auth) return fail(401, { error: 'unauthorized' });
    if (!env.FILES_SECRET) return fail(500, { error: 'no_secret', message: 'FILES_SECRET לא הוגדר ב-Cloudflare' });
    try {
      const t = await fetch(`${TICKET}?ticket=1&v=${encodeURIComponent(v)}`, { headers: { Authorization: auth, apikey: req.headers.get('apikey') || '', 'x-files-secret': env.FILES_SECRET } });
      if (!t.ok) return fail(t.status, await t.text());
      const { fileId, token } = await t.json();
      if (!fileId || !token) return fail(502, { error: 'bad_ticket' });
      const range = req.headers.get('range');
      const g = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { Authorization: `Bearer ${token}`, ...(range ? { Range: range } : {}) } });
      if (!g.ok) { await g.body?.cancel(); return fail(g.status === 416 ? 416 : 502, { error: 'drive_error', step: 'download', status: g.status }); }
      const h = new Headers({ ...CORS, 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store' });
      for (const k of ['content-length', 'content-range', 'accept-ranges']) { const x = g.headers.get(k); if (x) h.set(k, x); }
      return new Response(g.body, { status: g.status, headers: h });
    } catch (e) { return fail(502, { error: 'worker_error', message: String(e?.message || e) }); }
  },
};
