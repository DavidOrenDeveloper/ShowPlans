// חיבור לענן (Supabase): התחברות, תפקידים והרשאות. אם לא מחוברים – האפליקציה עובדת מקומית כמו קודם.
import { t as tr } from './i18n.js';
import { createClient } from '../lib/supabase.js';
import { CLOUD } from './config.js';
import * as db from './db.js';
import * as diag from './diag.js';

const LS = 'plans.cloud.';
const ls = {
  get: (k) => { try { return localStorage.getItem(LS + k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(LS + k) : localStorage.setItem(LS + k, v); } catch { /* ignore */ } },
};

export const cloud = {
  sb: null,
  mode: 'local',        // 'local' | 'cloud'
  needLogin: false,
  user: null,           // { id, email }
  profile: null,        // { id, email, display_name, role }
  grants: [],           // ההרשאות שלי (לעובד)
  recovery: false,      // נכנסו דרך קישור "שכחתי סיסמה"
  linkError: '',
  blocked: false,       // הענן חסום בגלל מכסת השימוש (402)
};
// פתיחת האפליקציה אסור שתחכה לרשת: בלי קליטה (חניון / מרתף) ספריית ההתחברות מנסה לחדש את הכניסה שוב ושוב עד כחצי דקה,
// ובקליטה חלשה בקשה יכולה "להיתקע" בלי סוף. לכן כל המתנה לשרת בזמן הפתיחה מוגבלת בזמן, ואחריה ממשיכים עם מה שנשמר במכשיר.
export const TIMEOUT = Symbol('timeout');
export const within = (p, ms) => { let t; return Promise.race([Promise.resolve(p).finally(() => clearTimeout(t)), new Promise((r) => { t = setTimeout(() => r(TIMEOUT), ms); })]); };
const BOOT_MS = 2500;
const netErr = (e) => !!e && (e.name === 'AuthRetryableFetchError' || e.status === 0 || /fetch|network|timeout|offline|load failed/i.test(String(e.message || e)));
export const configured = () => !!(CLOUD.url && CLOUD.key);
export const isAdmin = () => cloud.mode === 'cloud' && cloud.profile?.role === 'admin';
// עובד שהמנהל הסיר לו את כל הגישה או מחק אותו (עם אפשרות החזרה). ההרשאות והקבצים נשארים שמורים, ורק לא מוצגים
export const frozenUser = (u) => !!u && !!(u.removed_at || (u.blocked_at && u.role !== 'admin'));
export const isFrozen = () => cloud.mode === 'cloud' && frozenUser(cloud.profile);
export const isCloud = () => cloud.mode === 'cloud';

// כל הפניות לענן עוברות כאן:
// 402 (המכסה נגמרה) = כמו "אין רשת". אחרת ספריית ההתחברות מוחקת את הכניסה והמשתמש ננעל מחוץ לנתונים.
// בלי כניסה תקפה לא פונים לנתונים בכלל: פנייה אנונימית נדחית כ"אין הרשאה", וזה היה מוחק מהמכשיר שינויים שעוד לא נשלחו.
export async function cloudFetch(input, init = {}) {
  const url = String(input?.url || input);
  if (cloud.mode === 'cloud' && url.includes('/rest/v1/') && !url.includes('/rpc/ping')) {
    const auth = new Headers(init.headers || input?.headers).get('authorization') || '';
    if (!auth || auth === 'Bearer ' + CLOUD.key) throw new TypeError('Failed to fetch (no session)');
  }
  const res = await fetch(input, init);
  cloud.blocked = res.status === 402;
  if (cloud.blocked) throw new TypeError('Failed to fetch (402)');
  return res;
}
export const blockedText = () => tr('הענן חסום זמנית (מכסת השימוש נגמרה). הכל נשמר במכשיר ויסונכרן כשהענן יחזור');
// הכניסה בוטלה לגמרי (ולא רק "אין רשת"): צריך להיכנס שוב
export const signedOut = () => { try { return cloud.mode === 'cloud' && !localStorage.getItem('plans-auth'); } catch { return false; } };

export function client() {
  if (!cloud.sb) {
    cloud.sb = createClient(CLOUD.url, CLOUD.key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'plans-auth', detectSessionInUrl: false },
      global: { fetch: cloudFetch },
      realtime: { params: { eventsPerSecond: 10 } },
    });
  }
  return cloud.sb;
}

export function dbNameFor() { return cloud.mode === 'cloud' && cloud.user ? 'planapp-' + cloud.user.id : 'planapp'; }

export async function initCloud() {
  if (!configured()) return cloud;
  const sb = client();
  await handleAuthLink(sb);
  const pref = ls.get('mode');
  let session = null, noNet = !navigator.onLine;
  try {
    // כשהמכשיר יודע שאין רשת – לא מחכים בכלל (חידוש הכניסה ימשיך ברקע כשתחזור הרשת)
    const r = await within(sb.auth.getSession(), navigator.onLine ? BOOT_MS : 0);
    if (r === TIMEOUT) { noNet = true; diag.warn?.('boot-offline', 'חידוש הכניסה לא הסתיים בזמן – פותחים עם הנתונים שבמכשיר'); }
    else { session = r?.data?.session || null; if (!session && netErr(r?.error)) noNet = true; }
  } catch (e) { console.warn('getSession', e); noNet = true; }
  const cachedUid = ls.get('uid');
  if (session?.user) {
    cloud.user = { id: session.user.id, email: session.user.email };
    ls.set('uid', cloud.user.id);
  } else if (cachedUid && pref === 'cloud' && noNet) {
    cloud.user = { id: cachedUid, email: ls.get('email') || '' }; // אין רשת / רשת חלשה, עם חיבור קודם: עובדים עם מה שבמכשיר
    cloud.offlineBoot = true;
  }
  if (cloud.user) {
    cloud.mode = 'cloud';
    await loadProfile({ quick: true });
  } else if (pref === 'local') {
    cloud.mode = 'local';
  } else {
    cloud.needLogin = true;
  }
  return cloud;
}

// קישור מהמייל (איפוס סיסמה) מגיע כ-#access_token=...&type=recovery. הנתב של האפליקציה משתמש ב-# ולכן מטפלים בזה ידנית.
async function handleAuthLink(sb) {
  const hash = location.hash || '';
  if (!/access_token=|error_description=|type=recovery/.test(hash)) return;
  const q = new URLSearchParams(hash.replace(/^#\/?/, ''));
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ }
  if (q.get('error_description')) { cloud.linkError = tr('הקישור לא תקין או שפג תוקפו. בקשו קישור חדש.'); return; }
  if (q.get('access_token') && q.get('refresh_token')) {
    const { error } = await sb.auth.setSession({ access_token: q.get('access_token'), refresh_token: q.get('refresh_token') });
    if (error) { cloud.linkError = tr('הקישור לא תקין או שפג תוקפו. בקשו קישור חדש.'); return; }
    if (q.get('type') === 'recovery') cloud.recovery = true;
  }
}
export async function requestPasswordReset(email) {
  const redirectTo = location.origin + location.pathname;
  const { error } = await client().auth.resetPasswordForEmail(email.trim(), { redirectTo });
  if (error) throw new Error(/rate|seconds/i.test(error.message) ? tr('נשלח כבר מייל לאחרונה. המתינו דקה ונסו שוב.') : error.message);
}
export async function setNewPassword(pw) {
  const { error } = await client().auth.updateUser({ password: pw });
  if (error) throw new Error(/same|different/i.test(error.message) ? tr('הסיסמה החדשה זהה לקודמת') : error.message);
}

function setProfile(p) {
  const was = isFrozen();
  cloud.profile = p; ls.set('profile', JSON.stringify(p));
  if (isFrozen() !== was) cloud.onFrozen?.();
}
export async function fetchProfile() {
  const { data, error } = await client().from('profiles').select('*').eq('id', cloud.user.id).maybeSingle();
  if (error) throw error;
  if (data) setProfile(data);
}
// quick (בפתיחה): אם יש פרופיל והרשאות שמורים במכשיר – משתמשים בהם מיד ומרעננים מהשרת ברקע
export async function loadProfile({ quick = false } = {}) {
  let cached = null;
  try { const p = JSON.parse(ls.get('profile') || 'null'); if (p && p.id === cloud.user.id) cached = p; } catch { /* ignore */ }
  if (quick && cached) {
    cloud.profile = cached;
    if (!isAdmin()) { try { cloud.grants = JSON.parse(ls.get('grants') || '[]'); } catch { cloud.grants = []; } } else cloud.grants = [];
    fetchProfile().then(() => loadGrants()).catch(() => { /* אין רשת: נשארים עם השמור */ });
    return;
  }
  try { await within(fetchProfile(), quick ? BOOT_MS : 10000); } catch { /* ignore */ }
  if (!cloud.profile && cached) cloud.profile = cached;
  if (!cloud.profile) cloud.profile = { id: cloud.user.id, email: cloud.user.email, role: 'worker', display_name: cloud.user.email };
  if ((await within(loadGrants(), quick ? BOOT_MS : 10000)) === TIMEOUT) { try { cloud.grants = JSON.parse(ls.get('grants') || '[]'); } catch { cloud.grants = []; } }
}

export async function loadGrants() {
  if (isAdmin()) { cloud.grants = []; return; }
  try {
    // הפרופיל וההרשאות בבקשה אחת, כדי לדעת גם אם הגישה הוסרה או הוחזרה
    const { data, error } = await client().from('profiles').select('*,grants(*)').eq('id', cloud.user.id).maybeSingle();
    if (error) throw error;
    const { grants, ...prof } = data || {};
    cloud.grants = grants || [];
    if (prof.id) setProfile(prof);
    ls.set('grants', JSON.stringify(cloud.grants));
  } catch {
    try { cloud.grants = JSON.parse(ls.get('grants') || '[]'); } catch { cloud.grants = []; }
  }
}

export async function signIn(email, password) {
  const { data, error } = await client().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.message === 'Invalid login credentials' ? tr('אימייל או סיסמה שגויים') : /banned/i.test(error.message) ? tr('החשבון הזה לא פעיל. פנו למנהל.') : error.message);
  cloud.user = { id: data.user.id, email: data.user.email };
  ls.set('uid', cloud.user.id); ls.set('email', cloud.user.email); ls.set('mode', 'cloud');
  cloud.mode = 'cloud'; cloud.needLogin = false;
  await loadProfile();
  return cloud;
}
export function chooseLocal() { ls.set('mode', 'local'); cloud.mode = 'local'; cloud.needLogin = false; }
export async function signOut() {
  try { await client().auth.signOut(); } catch { /* ignore */ }
  ls.set('mode', null); ls.set('uid', null); ls.set('profile', null); ls.set('grants', null);
  location.hash = '#/'; location.reload();
}
export function switchToLogin() { ls.set('mode', null); location.reload(); }

// ---------- רמות הרשאה (חישוב מקומי לממשק בלבד; האכיפה האמיתית היא ב-RLS בשרת) ----------
export const RANK = { none: 0, view: 1, mark: 2, edit: 3 };
// ההרשאה הקרובה ביותר קובעת: הרשאה על התוכנית עצמה, אחרת על התיקייה שלה, אחרת על תיקיית האב וכן הלאה.
// רמה 'none' היא חסימה מפורשת (מבטלת גישה שירשה התוכנית מתיקייה). כך אפשר לתת גישה לתיקייה ולחסום תוכנית אחת בתוכה.
export function folderLevelFrom(grants, id, folders) {
  let f = id ? folders.get(id) : null, g = 0;
  while (f && g++ < 200) {
    const gr = grants.find((x) => x.folder_id === f.id);
    if (gr) return RANK[gr.level] || 0;
    f = f.parentId ? folders.get(f.parentId) : null;
  }
  return 0;
}
export function planLevelFrom(grants, plan, folders) {
  if (!plan) return 0;
  const d = grants.find((x) => x.plan_id === plan.id);
  if (d) return RANK[d.level] || 0;
  return folderLevelFrom(grants, plan.folderId || null, folders);
}
export function levelOfFolder(id, folders) {
  if (!isCloud()) return 4;
  if (isAdmin()) return 4;
  return folderLevelFrom(cloud.grants, id, folders);
}
export function levelOfPlan(id, plans, folders) {
  if (!isCloud()) return 4;
  if (isAdmin()) return 4;
  return planLevelFrom(cloud.grants, plans.get(id), folders);
}

// ---------- קריאות לפונקציות השרת ----------
export const fnUrl = (name) => `${CLOUD.url}/functions/v1/${name}`;
export const fileUrl = (versionId, viaSupabase = false) => `${(!viaSupabase && CLOUD.files) || fnUrl('drive-download')}?v=${encodeURIComponent(versionId)}`;
export const filesDirect = () => !!CLOUD.files;
export async function authHeaders(extra = {}) {
  const { data: { session }, error } = await client().auth.getSession();
  if (!session && netErr(error)) throw new TypeError('Failed to fetch');
  if (!session) throw new Error(tr('לא מחובר'));
  return { Authorization: `Bearer ${session.access_token}`, apikey: CLOUD.key, ...extra };
}
export async function callFn(name, body) {
  let res;
  try { res = await cloudFetch(fnUrl(name), { method: 'POST', headers: await authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) }); }
  catch (e) { if (e && typeof e === 'object') { e.where = e.where || 'fn:' + name; e.fn = name; } diag.err('fn:' + name, e, { phase: 'network' }); throw e; }
  let j = null; try { j = await res.json(); } catch { /* ignore */ }
  if (!res.ok) {
    const e = new Error(j?.message || j?.error || (tr('שגיאה ') + res.status));
    e.status = res.status; e.code = j?.error; e.fn = name; e.step = j?.step; e.serverStatus = j?.status; e.where = 'fn:' + name;
    diag.err('fn:' + name, e, { action: body?.action || undefined });
    throw e;
  }
  return j;
}

// ---------- העתקת הנתונים המקומיים הקיימים אל חשבון הענן ----------
export async function localDataSummary() {
  if (db.dbName() === 'planapp') return null;
  return new Promise((res) => {
    const r = indexedDB.open('planapp');
    r.onerror = () => res(null);
    r.onsuccess = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('plans')) { d.close(); return res(null); }
      const q = d.transaction('plans').objectStore('plans').count();
      q.onsuccess = () => { const n = q.result; d.close(); res(n ? { plans: n } : null); };
      q.onerror = () => { d.close(); res(null); };
    };
  });
}
export async function copyLocalIntoCurrent(onProgress = () => {}) {
  const src = await new Promise((res, rej) => { const r = indexedDB.open('planapp'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  try {
    for (const name of Object.keys(db.STORES)) {
      if (!src.objectStoreNames.contains(name) || name === 'meta' || name === 'projects') continue;
      onProgress(name);
      const keys = await new Promise((res, rej) => { const q = src.transaction(name).objectStore(name).getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      for (let i = 0; i < keys.length; i += 10) {
        const chunk = await Promise.all(keys.slice(i, i + 10).map((k) => new Promise((res, rej) => { const q = src.transaction(name).objectStore(name).get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); })));
        const rows = chunk.filter(Boolean).map((r) => {
          if (name === 'folders' || name === 'plans') return { ...r, _d: 1, _s: 0 };
          if (name === 'versions') return { ...r, _d: 1, _up: 1, _s: 0, driveId: null };
          if (['markups', 'measurements', 'links', 'calibrations'].includes(name)) return { ...r, ownerId: cloud.user?.id, updatedAt: r.updatedAt || r.createdAt || Date.now(), _d: 1, _s: 0 };
          return r;
        });
        await db.putMany(name, rows);
      }
    }
  } finally { src.close(); }
}
