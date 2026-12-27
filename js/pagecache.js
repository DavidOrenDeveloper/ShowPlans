// תמונות עמוד שמורות במכשיר: בפתיחה חוזרת של תוכנית כבדה התמונה מוצגת מיד, והרינדור המלא מחליף אותה ברקע.
// מסד נפרד (לא חלק מהגיבוי ומהסנכרון) עם תקרת נפח; כשהוא מתמלא נמחקות התמונות שלא נפתחו הכי הרבה זמן. כל תקלה כאן = פתיחה רגילה בלי תמונה.
import { dbName, rq } from './db.js';

let name = null, dbp = null;
function open() {
  const n = dbName() + '-pages';
  if (dbp && name === n) return dbp;
  name = n;
  return dbp = new Promise((res, rej) => {
    const r = indexedDB.open(n, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('img');
      r.result.createObjectStore('meta', { keyPath: 'key' }).createIndex('vid', 'vid');
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
    r.onerror = () => { dbp = null; rej(r.error); };
  });
}
async function tx(mode, fn) {
  const t = (await open()).transaction(['img', 'meta'], mode);
  const done = new Promise((res, rej) => { t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error); });
  const [out] = await Promise.all([fn(t.objectStore('img'), t.objectStore('meta')), done]);
  return out;
}

export async function get(key) {
  try {
    return await tx('readwrite', async (img, meta) => {
      const [b, m] = await Promise.all([rq(img.get(key)), rq(meta.get(key))]);
      if (b && m) { m.t = Date.now(); meta.put(m); }
      return b || null;
    });
  } catch { return null; }
}

export async function put(key, vid, blob, maxBytes) {
  try {
    await tx('readwrite', async (img, meta) => {
      img.put(blob, key); meta.put({ key, vid, size: blob.size, t: Date.now() });
      const all = (await rq(meta.getAll())).sort((a, b) => b.t - a.t);
      let sum = 0;
      for (const m of all) { sum += m.size; if (sum > maxBytes && m.key !== key) { img.delete(m.key); meta.delete(m.key); } }
    });
  } catch { /* אין מקום / אחסון חסום */ }
}

export async function drop(vids) {
  try {
    await tx('readwrite', async (img, meta) => {
      for (const v of vids) for (const k of await rq(meta.index('vid').getAllKeys(v))) { img.delete(k); meta.delete(k); }
    });
  } catch { /* ignore */ }
}
export async function clear() { try { await tx('readwrite', async (img, meta) => { img.clear(); meta.clear(); }); } catch { /* ignore */ } }
