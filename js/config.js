// הגדרות החיבור לענן. כל הערכים כאן ציבוריים מטבעם (בטוחים להיות בקוד האתר).
// הסודות (Client secret, Refresh token, Service role) לא נמצאים כאן – הם רק ב-Secrets של Supabase.
export const CLOUD = {
  url: 'https://yokgltxcmnfgwygvecnc.supabase.co',
  key: 'sb_publishable_hBZoHNl3YcjURUjrX6pRYg_7gpq-p5r',
  // כתובת ה-Worker ב-Cloudflare שמוריד את קובצי ה-PDF מ-Drive בלי לעבור דרך Supabase (ראו SETUP.md). ריק = דרך Supabase, כמו קודם.
  files: '',
};
