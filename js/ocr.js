// זיהוי טקסט (OCR) לקבצי סריקה – tesseract.js מקומי (עברית + אנגלית), רץ במכשיר ולא שולח כלום החוצה.
// התוצאות נשמרות באינדקס הטקסט (textindex) ולכן גם החיפוש הכללי מוצא אותן.
import { t as tr } from './i18n.js';
import * as db from './db.js';
import * as S from './store.js';
import { openPdf, destroyDoc, pageText, shxItems, SHX_LOST } from './pdfio.js';

const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, HEB = /[\u05d0-\u05ea]/;
const BASE = new URL('../lib/ocr/', import.meta.url).href;
let tessP = null;
function loadTess() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  return tessP || (tessP = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = BASE + 'tesseract.min.js';
    s.onload = () => res(window.Tesseract);
    s.onerror = () => rej(new Error(tr('טעינת רכיב ה-OCR נכשלה')));
    document.head.appendChild(s);
  }));
}

let workerP = null;
async function getWorker() {
  if (workerP) return workerP;
  workerP = (async () => {
    const T = await loadTess();
    return T.createWorker(['heb', 'eng'], 1, { workerPath: BASE + 'worker.min.js', corePath: BASE, langPath: BASE + 'lang', workerBlobURL: false, gzip: true });
  })().catch((e) => { workerP = null; throw e; });
  return workerP;
}
export async function stopOcr() {
  if (!workerP) return;
  const w = await workerP.catch(() => null); workerP = null;
  try { await w?.terminate(); } catch { /* ignore */ }
}

const MIN_CHARS = 20;
// אילו עמודים חסרי טקסט (סריקה) ועדיין לא עברו OCR
export async function pagesNeedingOcr(vid) {
  const blob = await S.getFileBlob(vid, { remote: false });
  if (!blob) return null;
  const doc = await openPdf(blob, { interactive: false });
  const need = [], fix = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const row = await db.get('textindex', `${vid}:${i}`);
      const pg = await doc.getPage(i);
      // טקסט AutoCAD (SHX) שנשמר פגום: משחזרים רק את האזורים שלו
      if (!(row && row.shxFix)) { const nb = (await shxItems(pg)).filter((x) => x.bad).length; if (nb) fix.push({ page: i, n: nb }); }
      const has = row && (row.regs ? row.base : row.text); // אזור שזוהה ידנית לא נחשב זיהוי של כל העמוד
      if (has && has.trim().length >= MIN_CHARS) { pg.cleanup(); continue; }
      const t = await pageText(pg); pg.cleanup();
      if ((t || '').trim().length < MIN_CHARS) need.push(i);
    }
    return { need, fix, total: doc.numPages };
  } finally { await destroyDoc(doc); }
}

function flatWords(data) {
  if (data.blocks) {
    const out = [];
    for (const b of data.blocks) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const w of l.words || []) out.push(w);
    if (out.length) return out;
  }
  return data.words || [];
}

// מוחק קווי שרטוט ומסגרות (ארוכים ודקים) מהתמונה: טקסט שיושב בתוך ריבוע או צמוד לקו נקרא אחרת חלקית או בכלל לא.
// L = אורך מזערי של קו, T = עובי מרבי (פיקסלים). עובי נמדד במקום, ולכן אות שנוגעת בקו לא נמחקת
function eraseLines(c, L, T) {
  const g = c.getContext('2d', { willReadFrequently: true }), w = c.width, h = c.height, im = g.getImageData(0, 0, w, h), d = im.data, n = w * h;
  const dk = new Uint8Array(n), kill = new Uint8Array(n);
  for (let i = 0; i < n; i++) dk[i] = d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2] < 1700 ? 1 : 0;
  const thick = (p, st) => { let k = 1; for (let j = 1; j <= T + 1 && dk[p + st * j]; j++) k++; for (let j = 1; j <= T + 1 && dk[p - st * j]; j++) k++; return k; };
  let any = false;
  const scan = (N, M, a, b) => {
    for (let i = 0; i < N; i++) {
      let s = -1;
      for (let j = 0; j <= M; j++) {
        if (j < M && dk[i * a + j * b]) { if (s < 0) s = j; continue; }
        if (s >= 0 && j - s >= L) {
          let thin = 0, m = 0;
          for (let q = s; q < j; q += 4) { m++; if (thick(i * a + q * b, a) <= T) thin++; }
          if (thin > m * 0.6) {
            any = true;
            for (let q = Math.max(0, s - 1); q < Math.min(M, j + 1); q++) {
              const p = i * a + q * b;
              if (dk[p] && thick(p, a) > T) continue;
              for (let z = -1; z <= 1; z++) if (i + z >= 0 && i + z < N && (!z || !dk[p + z * a])) kill[p + z * a] = 1;
            }
          }
        }
        s = -1;
      }
    }
  };
  scan(h, w, w, 1); scan(w, h, 1, w);
  if (any) { for (let i = 0; i < n; i++) if (kill[i]) d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255; g.putImageData(im, 0, 0); }
  return any;
}
const area = (r) => Math.max(0, r.w) * Math.max(0, r.h);
const inter = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const HAS_CH = /[\p{L}\p{N}]/u;
// קריאה אחת של תמונה -> מילים בקואורדינטות התמונה
async function readWords(worker, c, psm) {
  await worker.setParameters({ tessedit_pageseg_mode: psm });
  const res = await worker.recognize(c, {}, { blocks: true, text: true });
  const out = [];
  for (const w of flatWords(res.data)) {
    const t = (w.text || '').replace(MARKS, '').trim(), b = w.bbox;
    if (t) out.push({ t, conf: w.confidence ?? 60, x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });
  }
  return out;
}
// מיזוג שתי קריאות של אותו אזור: מוסיפים מילים שחסרות, ומחליפים מילה כשהקריאה השנייה בטוחה יותר ומכסה אותו שטח
function mergeWords(A, B) {
  let out = [...A];
  for (const w of B) {
    const ov = out.filter((o) => inter(o, w) > 0.35 * Math.min(area(o), area(w)));
    if (!ov.length) { if (w.conf >= 55 && HAS_CH.test(w.t)) out.push(w); continue; }
    const len = ov.reduce((n, o) => n + o.t.length, 0), top = Math.max(...ov.map((o) => o.conf));
    if (w.conf > top + 4 && w.t.length >= len * 0.7) { out = out.filter((o) => !ov.includes(o)); out.push(w); }
  }
  return out;
}
const goodWord = (w) => w.conf >= 30 && (HAS_CH.test(w.t) ? w.conf >= 45 || w.t.length > 2 : w.conf >= 80 && w.t.length === 1);
// מסדר מילים לשורות ולסדר קריאה (עברית מימין לשמאל, רצף אנגלית/מספרים בתוכה משמאל לימין) ובונה את הטקסט לאינדקס
function layoutWords(ws) {
  const lines = [];
  for (const w of [...ws].sort((a, b) => a.x - b.x)) {
    const cy = w.y + w.h / 2;
    let best = null;
    for (const l of lines) {
      const hh = Math.max(l.h, w.h), gap = w.x - l.x1;
      if (Math.abs(l.cy - cy) < Math.min(l.h, w.h) * 0.6 && gap < hh * 1.6 && gap > -hh && (!best || l.x1 > best.x1)) best = l;
    }
    if (best) { best.w.push(w); best.x1 = Math.max(best.x1, w.x + w.w); best.cy = cy; best.h = Math.max(best.h * 0.7, w.h); } else lines.push({ w: [w], x1: w.x + w.w, cy, h: w.h, y: w.y });
  }
  const out = [];
  let text = '';
  for (const l of lines.sort((a, b) => a.y - b.y)) {
    let L = l.w;
    if (L.some((w) => HEB.test(w.t))) {
      const rv = [...L].reverse(), o = []; let run = [];
      const flush = () => { o.push(...(run.some((w) => /[A-Za-z]/.test(w.t)) ? run.reverse() : run)); run = []; };
      for (const w of rv) { if (HEB.test(w.t) || !HAS_CH.test(w.t)) { flush(); o.push(w); } else run.push(w); }
      flush(); L = o;
    }
    for (const w of L) { out.push({ s: text.length, e: text.length + w.t.length, x: w.x, y: w.y, w: w.w, h: w.h }); text += w.t + ' '; }
  }
  return { text: text.trim(), words: out };
}
// האם יש בכלל משהו בחלק הזה של העמוד (מדלגים על אזורים ריקים)
function isBlank(c) {
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 12) if (d[i] + d[i + 1] + d[i + 2] < 420 && ++n > 40) return false;
  return true;
}

// מריץ OCR על העמודים שנבחרו. onProgress({done,total,page,part}); isCancelled() מפסיק.
// העמוד נקרא בחלקים, ברזולוציה שמתאימה לטקסט קטן בגיליונות גדולים, וכל חלק נקרא פעמיים: כמו שהוא, ובלי קווי השרטוט
const CUT = 2000, LAP = 220; // צד של חלק וחפיפה בין חלקים (פיקסלים)
export async function ocrVersion(vid, pages, { onProgress, isCancelled } = {}) {
  const v = S.P.versions.get(vid);
  const blob = await S.getFileBlob(vid, { remote: false });
  if (!v || !blob) throw new Error(tr('הקובץ לא זמין במכשיר'));
  const worker = await getWorker();
  const doc = await openPdf(blob, { interactive: false });
  let done = 0, found = 0, stop = false;
  try {
    for (const n of pages) {
      if (stop || isCancelled?.()) break;
      onProgress?.({ done, total: pages.length, page: n, part: 0 });
      const pg = await doc.getPage(n);
      const v1 = pg.getViewport({ scale: 1 }), PW = v1.width, PH = v1.height;
      const k = Math.min(3, Math.max(1, Math.sqrt(3.2e7 / (PW * PH)))), big = TILE / k, step = CUT / k, lap = LAP / k;
      const nx = Math.max(1, Math.ceil(PW / step)), ny = Math.max(1, Math.ceil(PH / step)), sx = PW / nx, sy = PH / ny;
      const per = Math.max(1, Math.floor((big - lap) / Math.max(sx, sy))); // כמה חלקים נכנסים ברינדור אחד (כל רינדור יקר בתוכניות כבדות)
      let ws = [], part = 0;
      for (let gy = 0; gy < ny && !stop; gy += per) for (let gx = 0; gx < nx && !stop; gx += per) {
        const T = { x0: Math.max(0, gx * sx - lap / 2), y0: Math.max(0, gy * sy - lap / 2), x1: Math.min(PW, (gx + per) * sx + lap / 2), y1: Math.min(PH, (gy + per) * sy + lap / 2) };
        const tile = await renderTile(pg, T, k);
        for (let iy = gy; iy < Math.min(ny, gy + per) && !stop; iy++) for (let ix = gx; ix < Math.min(nx, gx + per); ix++) {
          if (isCancelled?.()) { stop = true; break; }
          onProgress?.({ done, total: pages.length, page: n, part: part / (nx * ny) });
          part++;
          const x0 = Math.max(T.x0, ix * sx - lap / 2), y0 = Math.max(T.y0, iy * sy - lap / 2), x1 = Math.min(T.x1, (ix + 1) * sx + lap / 2), y1 = Math.min(T.y1, (iy + 1) * sy + lap / 2);
          const c = document.createElement('canvas'); c.width = Math.ceil((x1 - x0) * k); c.height = Math.ceil((y1 - y0) * k);
          const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
          g.drawImage(tile, -(x0 - T.x0) * k, -(y0 - T.y0) * k);
          if (!isBlank(c)) {
            let W = await readWords(worker, c, '3');
            eraseLines(c, 90, 10);
            W = mergeWords(W.filter(goodWord), (await readWords(worker, c, '11')).filter(goodWord));
            for (const w of W) { // כל מילה שייכת לחלק שבו נמצא המרכז שלה (כדי לא לכפול מילים באזור החפיפה)
              const r = { ...w, x: x0 + w.x / k, y: y0 + w.y / k, w: w.w / k, h: w.h / k }, cx = r.x + r.w / 2, cy = r.y + r.h / 2;
              if (cx >= ix * sx && cx < (ix + 1) * sx && cy >= iy * sy && cy < (iy + 1) * sy) ws.push(r);
            }
          }
          c.width = c.height = 1;
        }
        tile.width = tile.height = 1;
      }
      pg.cleanup();
      if (stop) break;
      const { text, words } = layoutWords(ws);
      if (text) { await db.put('textindex', { id: `${vid}:${n}`, versionId: vid, planId: v.planId, page: n, text, ocr: true, words }); found++; }
      done++;
    }
    onProgress?.({ done, total: pages.length, page: null });
  } finally { await destroyDoc(doc); await stopOcr(); } // מצב הקריאה לא נשאר לזיהוי הבא, והזיכרון משתחרר
  if (!v.hasText && found) { v.hasText = true; v.ocr = true; await db.put('versions', v); }
  return { done, found };
}

// ---------- זיהוי אזור שהמשתמש סימן ----------
// לטקסט שלא זוהה (או זוהה חלקית), וגם לטקסט שהוא חלק מהציור בקובץ שכבר יש בו טקסט. קוראים את האזור בכמה הגדלות וממזגים.
// box = {x0,y0,x1,y1} ביחידות עמוד, בלי סיבוב תצוגה. התוצאה נשמרת באינדקס ומחליפה מה שזוהה באזור קודם.
export async function ocrRegion(vid, n, box) {
  const v = S.P.versions.get(vid);
  const blob = await S.getFileBlob(vid, { remote: false });
  if (!v || !blob) throw new Error(tr('הקובץ לא זמין במכשיר'));
  const doc = await openPdf(blob, { interactive: false });
  let ws = [];
  try {
    const worker = await getWorker(), pg = await doc.getPage(n);
    const W = box.x1 - box.x0, H = box.y1 - box.y0, kMax = Math.max(1, Math.min(8, 2600 / Math.max(W, H)));
    const reads = [];
    for (const [f, clean] of [[1, true], [0.6, false], [0.6, true], [0.35, false]]) {
      const k = kMax * f, m = 12;
      const t = await renderTile(pg, { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 }, k);
      if (clean) eraseLines(t, Math.max(40, Math.min(90, t.height * 0.5)), Math.max(4, 3 * k));
      const c = document.createElement('canvas'); c.width = t.width + 2 * m; c.height = t.height + 2 * m;
      const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(t, m, m);
      const R = (await readWords(worker, c, '6')).filter(goodWord).map((w) => ({ ...w, x: box.x0 + (w.x - m) / k, y: box.y0 + (w.y - m) / k, w: w.w / k, h: w.h / k }));
      t.width = t.height = c.width = c.height = 1;
      reads.push({ R, s: R.reduce((a, w) => a + w.t.length * Math.max(0, w.conf - 45), 0) });
    }
    pg.cleanup();
    reads.sort((a, b) => b.s - a.s);
    ws = reads.reduce((a, r) => mergeWords(a, r.R), []);
  } finally { await destroyDoc(doc); await stopOcr(); }
  if (!ws.length) return { found: 0 };
  const id = `${vid}:${n}`, row = (await db.get('textindex', id)) || { id, versionId: vid, planId: v.planId, page: n, text: '' };
  const inBox = (r) => { const x = r.x + r.w / 2, y = r.y + r.h / 2; return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1; };
  const L = layoutWords(ws), add = L.words.map((w) => ({ x: w.x, y: w.y, w: w.w, h: w.h, t: L.text.slice(w.s, w.e) }));
  row.regs = [...(row.regs || []).filter((r) => !inBox(r)), ...add];
  if (row.ocr && row.words) { // עמוד סרוק שכבר זוהה: המילים הישנות באזור מוחלפות
    let text = ''; const words = [];
    for (const w of row.words) { if (inBox(w)) continue; const t = row.text.slice(w.s, w.e); words.push({ ...w, s: text.length, e: text.length + t.length }); text += t + ' '; }
    row.words = words; row.text = text;
    for (const r of add) { row.words.push({ s: row.text.length, e: row.text.length + r.t.length, x: r.x, y: r.y, w: r.w, h: r.h }); row.text += r.t + ' '; }
    row.text = row.text.trim(); delete row.regs;
  } else {
    if (row.base == null) row.base = row.text || '';
    row.text = idxText(row);
  }
  await db.put('textindex', row);
  if (!v.hasText) { v.hasText = true; v.ocr = true; await db.put('versions', v); }
  return { found: add.length };
}
// הטקסט המלא של שורת אינדקס: מה שבקובץ + שורות AutoCAD ששוחזרו + אזורים שזוהו ידנית
export const idxText = (row) => [row.base || '', ...(row.shxFix || []).map((f) => f.t), ...(row.regs || []).map((r) => r.t)].join(' ').trim();

// ---------- שחזור טקסט AutoCAD (SHX) פגום ----------
// המיקום של כל שורה פגומה ידוע מהקובץ, וגם האותיות ששרדו בה. מרנדרים את האזור, מזהים (OCR) רק את השורה,
// ומשתמשים בזיהוי רק כדי למלא את החורים בתבנית: אותיות ששרדו נשארות כמו בקובץ, וחור יכול להיות רק רווח
// או אחת מ-12 האותיות שאבדו. זיהוי שלא מתיישב עם התבנית נדחה (לא נשמר טקסט שגוי).
const FIN = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
const fin = (c) => FIN[c] || c;
// טעויות זיהוי נפוצות: אות שזוהתה במקום שבו יכולה להיות רק אות שאבדה
const CONF = { 'ד': 'ר', 'ה': 'ת', 'ו': 'ן', 'ז': 'ן', 'י': 'ן', 'כ': 'ל', 'ס': 'ם', 'ח': 'ת', 'ג': 'נ', 'ע': 'ש', 'צ': 'ש', 'פ': 'ם', 'ק': 'ר' };
const isLost = (c) => SHX_LOST.includes(c) || SHX_LOST.includes(fin(c));
export function shxFill(T, O) {
  O = (O || '').replace(/[‎‏]/g, '').replace(/\s+/g, ' ').trim();
  const n = T.length, m = O.length, W = m + 1;
  const D = new Float64Array((n + 1) * W).fill(Infinity), B = new Int32Array((n + 1) * W).fill(-1), Bk = new Uint8Array((n + 1) * W);
  const heb = (c) => c >= 'א' && c <= 'ת';
  const ltr = (c) => /[0-9A-Za-zØ]/.test(c || '');
  // חור צמוד למספר/אנגלית הוא כנראה רווח; חור אחרי אות הוא כנראה המשך המילה
  // ברצף חורים, רווח עדיף בסוף הרצף (האותיות נצמדות למילה שלפניהן)
  const after = new Array(n + 1).fill(0);
  for (let i = n - 2; i >= 0; i--) after[i] = T[i + 1] === ' ' ? after[i + 1] + 1 : 0;
  const sp = (i) => 0.002 * after[i];
  const sub = (t, o, i) => {
    if (t === ' ') return o === ' ' ? 0.2 + sp(i) : (isLost(o) ? 0 : CONF[fin(o)] ? 0.4 : 0.9) + (ltr(T[i - 1]) || ltr(T[i + 1]) ? 0.3 : 0);
    return fin(t) === fin(o) ? 0 : 1;
  };
  D[0] = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const d = D[i * W + j];
    if (d === Infinity) continue;
    const upd = (ii, jj, c, kind) => { const x = ii * W + jj; if (c < D[x]) { D[x] = c; B[x] = i * W + j; Bk[x] = kind; } };
    if (i < n && j < m) upd(i + 1, j + 1, d + sub(T[i], O[j], i), 1);
    if (i < n) upd(i + 1, j, d + (T[i] === ' ' ? 0.35 + sp(i) : 1), 2);
    if (j < m) upd(i, j + 1, d + (O[j] === ' ' ? 0.05 : 1), 3); // גופן SHX מרווח: ה-OCR מוסיף רווחים בתוך מילים, ולכן רווח שלו כמעט חינם להתעלם ממנו
  }
  const out = [...T], slots = [];
  let x = n * W + m;
  const cost = D[x] / Math.max(1, T.trim().length);
  while (x > 0 && B[x] >= 0) {
    const pi = Math.floor(B[x] / W), pj = B[x] % W;
    if (Bk[x] === 1 && T[pi] === ' ') {
      const o = O[pj];
      out[pi] = o === ' ' ? ' ' : SHX_LOST.includes(o) ? o : SHX_LOST.includes(fin(o)) ? fin(o) : CONF[fin(o)] || ' ';
      slots.push(pi);
    }
    x = B[x];
  }
  return { ...shxFinish(T, out, slots), cost, out, slots };
}
function shxFinish(T, src, slots) {
  const out = [...src], heb = (c) => c >= 'א' && c <= 'ת';
  // אותיות סופיות רק במקומות שמולאו (לא אחרי גרש/גרשיים – ראשי תיבות כמו ס"מ)
  for (const k of slots) {
    const c = out[k], nx = out[k + 1] || ' ', pv = out[k - 1] || ' ';
    if ('כמנ'.includes(c) && !heb(nx) && !'"\''.includes(nx) && !'"\''.includes(pv)) out[k] = 'ךםן'['כמנ'.indexOf(c)];
    else if ('ךםן'.includes(c) && heb(nx)) out[k] = 'כמנ'['ךםן'.indexOf(c)];
  }
  return { text: out.join('').replace(/\s+/g, ' ').trim() };
}
// כמה קריאות של אותה שורה (בעיבודי תמונה שונים): בכל חור בתבנית מכריע הרוב, לפי ביטחון הזיהוי וההתאמה לתבנית
function shxVote(T, reads) {
  const ok = reads.filter((r) => r.cost < 0.5);
  if (!ok.length) return null;
  const best = ok.reduce((a, b) => (b.w > a.w ? b : a));
  const out = [...best.out], slots = [];
  for (let i = 0; i < T.length; i++) {
    if (T[i] !== ' ') continue;
    const V = new Map();
    for (const r of ok) { const c = fin(r.out[i]); V.set(c, (V.get(c) || 0) + r.w); }
    let c = ' ', w = -1; for (const [k, v] of V) if (v > w) { c = k; w = v; }
    out[i] = c; if (c !== ' ') slots.push(i);
  }
  return shxFinish(T, out, slots).text;
}

// שורה בעברית שמתחילה (משמאל) באנגלית/מספרים: המנוע מחזיר אותה בסדר שמאל-לימין. מחזירים לסדר הקריאה בעברית
function rtlOrder(t) {
  const w = (t || '').replace(MARKS, '').trim().split(/\s+/);
  if (!HEB.test(t) || HEB.test(w[0])) return null;
  const seg = [];
  for (const x of w) { const hb = HEB.test(x), l = seg[seg.length - 1]; if (l && l.hb === hb) l.w.push(x); else seg.push({ hb, w: [x] }); }
  return seg.reverse().map((x) => x.w.join(' ')).join(' ');
}
const swapLtr = (t) => t.replace(/[A-Za-z0-9Ø°±][^\s\u05d0-\u05ea]*(?: +[A-Za-z0-9Ø°±][^\s\u05d0-\u05ea]*)+/g, (m) => m.split(/( +)/).reverse().join(''));
const SHX_READS = [{ f: 1, bold: false, trim: false }, { f: 0.75, bold: false, trim: false }, { f: 1, bold: true, trim: false }, { f: 1.3, bold: false, trim: false }, { f: 1, bold: true, trim: true }];
const TARGET = 40; // עובי שורה בפיקסלים לזיהוי
const TILE = 3600; // צד מקסימלי לאריח מרונדר (זיכרון בטלפון). כל רינדור עולה כמעט אותו זמן, לכן מעט אריחים גדולים

async function renderTile(pg, T, k) {
  const vp = pg.getViewport({ scale: k, offsetX: -T.x0 * k, offsetY: -T.y0 * k });
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil((T.x1 - T.x0) * k)); c.height = Math.max(1, Math.ceil((T.y1 - T.y0) * k));
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: g, viewport: vp, background: '#ffffff', annotationMode: 0 }).promise;
  return c;
}
// משאיר בחיתוך רק את השורה עצמה (y0..y1): מוחק שאריות של שורות שכנות, וקווי מסגרת שהטקסט יושב בתוכה.
// כך אפשר לחתוך עם שוליים, בלי לקטוע את התחתית/העליונה של האותיות (קיטוע הפך ב ל-ר ו-ם ל-ת)
function keepLine(c, y0, y1) {
  const g = c.getContext('2d', { willReadFrequently: true }), w = c.width, h = c.height, im = g.getImageData(0, 0, w, h), d = im.data, H = y1 - y0;
  const lab = new Int32Array(w * h), st = [], drop = [false];
  const dark = (p) => d[p * 4] * 3 + d[p * 4 + 1] * 6 + d[p * 4 + 2] < 2100;
  for (let p0 = 0; p0 < lab.length; p0++) {
    if (lab[p0] || !dark(p0)) continue;
    const id = drop.length; let bx0 = w, bx1 = 0, by0 = h, by1 = 0, n = 0;
    lab[p0] = id; st.push(p0);
    while (st.length) {
      const p = st.pop(), x = p % w, y = (p - x) / w; n++;
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, q = Y * w + X;
        if (X >= 0 && X < w && Y >= 0 && Y < h && !lab[q] && dark(q)) { lab[q] = id; st.push(q); }
      }
    }
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1, cy = (by0 + by1) / 2;
    const inside = (Math.min(by1, y1) - Math.max(by0, y0)) / bh;
    drop.push(cy < y0 || cy > y1 || inside < 0.45 || bh > H * 1.45 || (bw > H * 2.2 && n < bw * bh * 0.3) || (bw > H * 1.6 && bh < H * 0.22));
  }
  // מוחקים גם את שולי הקו המטושטשים (פיקסל אחד מסביב)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x; let kill = lab[p] ? drop[lab[p]] : false;
    if (!lab[p]) for (let dy = -1; dy <= 1 && !kill; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && X < w && Y >= 0 && Y < h && drop[lab[Y * w + X]]) { kill = true; break; } }
    if (kill) d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = 255;
  }
  g.putImageData(im, 0, 0);
}
// חיתוך צמוד של השורה (בלי שאריות של שורות שכנות), סיבוב לאופקי, והעבה קלה של הקווים הדקים
function cropLine(tile, T, k, it, rot, { f = 1, bold = true, trim = true } = {}) {
  const th = it.vert ? it.w : it.h, a = trim ? th * 0.06 : -th * 0.32, e = th * 0.3;
  const r = it.vert ? { x: it.x + a, y: it.y - e, w: it.w - 2 * a, h: it.h + 2 * e } : { x: it.x - e, y: it.y + a, w: it.w + 2 * e, h: it.h - 2 * a };
  const sx = (r.x - T.x0) * k, sy = (r.y - T.y0) * k, sw = r.w * k, sh = r.h * k, dw = sw * f, dh = sh * f, m = 14;
  const c = document.createElement('canvas');
  const W = rot ? dh : dw, H = rot ? dw : dh;
  c.width = Math.ceil(W + 2 * m); c.height = Math.ceil(H + 2 * m);
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.save(); g.translate(c.width / 2, c.height / 2); if (rot) g.rotate(rot * Math.PI / 2);
  g.imageSmoothingQuality = 'high'; g.drawImage(tile, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh); g.restore();
  if (!trim) keepLine(c, m + th * 0.32 * k * f, c.height - m - th * 0.32 * k * f);
  if (!bold) return c;
  const im = g.getImageData(0, 0, c.width, c.height), d = im.data, w = c.width, hgt = c.height;
  const gray = new Uint8Array(w * hgt);
  for (let i = 0; i < gray.length; i++) gray[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) { // מינימום 2×2
    let v = gray[y * w + x];
    if (x + 1 < w) v = Math.min(v, gray[y * w + x + 1]);
    if (y + 1 < hgt) { v = Math.min(v, gray[(y + 1) * w + x]); if (x + 1 < w) v = Math.min(v, gray[(y + 1) * w + x + 1]); }
    const o = (y * w + x) * 4; d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return c;
}
// אריחים: בכל פעם האריח מתחיל בשורה העליונה שעוד לא כוסתה, וכולל את כל השורות שנכנסות בו
function planTiles(items, k) {
  const S = TILE / k, left = [...items].sort((a, b) => a.y - b.y || a.x - b.x), tiles = [];
  while (left.length) {
    const f = left[0];
    const near = left.filter((i) => i.y <= f.y + S * 0.5 && i.x >= f.x - S * 0.7 && i.x <= f.x + S * 0.3);
    const x0 = Math.min(...near.map((i) => i.x)) - 4, y0 = f.y - 4;
    const ins = left.filter((i) => i.x >= x0 && i.y >= y0 && i.x + i.w <= x0 + S && i.y + i.h <= y0 + S);
    const its = ins.length ? ins : [f];
    for (const i of its) left.splice(left.indexOf(i), 1);
    tiles.push({ x0: Math.min(...its.map((i) => i.x)) - 4, y0: Math.min(...its.map((i) => i.y)) - 4, x1: Math.max(...its.map((i) => i.x + i.w)) + 4, y1: Math.max(...its.map((i) => i.y + i.h)) + 4, items: its });
  }
  return tiles;
}

export async function fixShxVersion(vid, pages, { onProgress, isCancelled } = {}) {
  const v = S.P.versions.get(vid);
  const blob = await S.getFileBlob(vid, { remote: false });
  if (!v || !blob) throw new Error(tr('הקובץ לא זמין במכשיר'));
  const worker = await getWorker();
  const doc = await openPdf(blob, { interactive: false });
  let lines = 0, found = 0, pagesDone = 0;
  const total = pages.reduce((a, p) => a + p.n, 0);
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '7' }); // שורה אחת
    for (const { page: n } of pages) {
      if (isCancelled?.()) break;
      const pg = await doc.getPage(n);
      const items = (await shxItems(pg)).filter((x) => x.bad);
      if (!items.length) { pg.cleanup(); continue; }
      const th = items.map((it) => (it.vert ? it.w : it.h)).sort((a, b) => a - b)[items.length >> 1];
      const k = Math.max(1.5, Math.min(4, TARGET / Math.max(3, th)));
      const fixes = [];
      let cancelled = false;
      for (const T of planTiles(items, k)) {
        if (isCancelled?.()) { cancelled = true; break; }
        onProgress?.({ done: lines, total, page: n });
        const kk = Math.min(k, TILE / Math.max(T.x1 - T.x0, T.y1 - T.y0));
        const tile = await renderTile(pg, T, kk);
        for (const it of T.items) {
          if (isCancelled?.()) { cancelled = true; break; }
          onProgress?.({ done: lines, total, page: n });
          let tpl = it.tpl;
          const read = async (rot, o) => {
            const c = cropLine(tile, T, kk, it, rot, o);
            const res = await worker.recognize(c);
            c.width = c.height = 1;
            let f = shxFill(tpl, res.data.text);
            const o2 = rtlOrder(res.data.text); // המנוע קרא את השורה משמאל לימין
            if (f.cost > 0.3 && o2) { const f2 = shxFill(tpl, o2); if (f2.cost < f.cost) f = f2; }
            return { ...f, rot, w: Math.max(0.01, (res.data.confidence || 0) / 100) ** 2 * Math.exp(-20 * f.cost) };
          };
          let reads = [];
          for (const rot of it.vert ? [1, -1] : [0]) reads.push(await read(rot, SHX_READS[0]));
          const rot = reads.reduce((a, b) => (b.cost < a.cost ? b : a)).rot;
          reads = reads.filter((r) => r.rot === rot);
          for (const o of SHX_READS.slice(1)) { // שתי קריאות זהות ומתאימות = מספיק; אחרת ממשיכים וקובעים לפי הרוב
            if (reads.length > 1 && reads[0].cost < 0.12 && reads.every((r) => r.text === reads[0].text)) break;
            reads.push(await read(rot, o));
            if (o === SHX_READS[1] && reads.every((r) => r.cost > 0.3)) { // לא מתיישב: כמה מילים באנגלית/מספרים ברצף (LED 36W) – מנסים בסדר ההפוך
              const alt = swapLtr(it.tpl);
              if (alt !== it.tpl) { tpl = alt; const r = await read(rot, o); if (r.cost < reads[0].cost) reads = [r]; else tpl = it.tpl; }
            }
          }
          const text = shxVote(tpl, reads);
          lines++;
          if (text) { fixes.push({ x: it.x, y: it.y, w: it.w, h: it.h, vert: it.vert, t: text }); found++; }
        }
        tile.width = tile.height = 1;
      }
      pg.cleanup();
      if (cancelled) break;
      // שמירה באינדקס הטקסט של העמוד (גם כשלא זוהה כלום – כדי לא להציע שוב)
      const id = `${vid}:${n}`;
      const row = (await db.get('textindex', id)) || { id, versionId: vid, planId: v.planId, page: n, text: '' };
      const nr = { ...row, base: row.shxFix || row.regs ? row.base ?? '' : row.text || '', shxFix: fixes };
      nr.text = idxText(nr);
      await db.put('textindex', nr);
      pagesDone++;
    }
    onProgress?.({ done: lines, total, page: null });
  } finally {
    await destroyDoc(doc);
    await stopOcr(); // מצב "שורה אחת" לא נשאר לזיהוי עמודים רגיל
  }
  if (found && !v.hasText) { v.hasText = true; await db.put('versions', v); }
  return { lines, found, pages: pagesDone };
}
