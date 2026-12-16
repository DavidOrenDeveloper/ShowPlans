// זיהוי טקסט (OCR) לקבצי סריקה – tesseract.js מקומי (עברית + אנגלית), רץ במכשיר ולא שולח כלום החוצה.
// התוצאות נשמרות באינדקס הטקסט (textindex) ולכן גם החיפוש הכללי מוצא אותן.
import { t as tr } from './i18n.js';
import * as db from './db.js';
import * as S from './store.js';
import { openPdf, destroyDoc, pageText, shxItems, SHX_LOST } from './pdfio.js';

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
      if (row && row.text && row.text.trim().length >= MIN_CHARS) { pg.cleanup(); continue; }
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

// מריץ OCR על העמודים שנבחרו. onProgress({done,total,page}); isCancelled() מפסיק.
export async function ocrVersion(vid, pages, { onProgress, isCancelled } = {}) {
  const v = S.P.versions.get(vid);
  const blob = await S.getFileBlob(vid, { remote: false });
  if (!v || !blob) throw new Error(tr('הקובץ לא זמין במכשיר'));
  const worker = await getWorker();
  const doc = await openPdf(blob, { interactive: false });
  let done = 0, found = 0;
  try {
    for (const n of pages) {
      if (isCancelled?.()) break;
      onProgress?.({ done, total: pages.length, page: n });
      const pg = await doc.getPage(n);
      const v1 = pg.getViewport({ scale: 1 });
      const k = Math.min(3, 3200 / Math.max(v1.width, v1.height));
      const vp = pg.getViewport({ scale: k });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      await pg.render({ canvasContext: c.getContext('2d'), viewport: vp, background: '#ffffff' }).promise;
      pg.cleanup();
      const res = await worker.recognize(c, {}, { blocks: true, text: true });
      c.width = c.height = 1;
      const ws = flatWords(res.data).filter((w) => w.text && w.text.trim());
      let text = '';
      const words = [];
      for (const w of ws) {
        const t = w.text.trim();
        const b = w.bbox;
        words.push({ s: text.length, e: text.length + t.length, x: b.x0 / k, y: b.y0 / k, w: (b.x1 - b.x0) / k, h: (b.y1 - b.y0) / k });
        text += t + ' ';
      }
      text = text.trim();
      if (text) { await db.put('textindex', { id: `${vid}:${n}`, versionId: vid, planId: v.planId, page: n, text, ocr: true, words }); found++; }
      done++;
    }
    onProgress?.({ done, total: pages.length, page: null });
  } finally { await destroyDoc(doc); }
  if (!v.hasText && found) { v.hasText = true; v.ocr = true; await db.put('versions', v); }
  return { done, found };
}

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
  while (x > 0 && B[x] >= 0) {
    const pi = Math.floor(B[x] / W), pj = B[x] % W;
    if (Bk[x] === 1 && T[pi] === ' ') {
      const o = O[pj];
      out[pi] = o === ' ' ? ' ' : SHX_LOST.includes(o) ? o : SHX_LOST.includes(fin(o)) ? fin(o) : CONF[fin(o)] || ' ';
      slots.push(pi);
    }
    x = B[x];
  }
  // אותיות סופיות רק במקומות שמולאו (לא אחרי גרש/גרשיים – ראשי תיבות כמו ס"מ)
  for (const k of slots) {
    const c = out[k], nx = out[k + 1] || ' ', pv = out[k - 1] || ' ';
    if ('כמנ'.includes(c) && !heb(nx) && !'"\''.includes(nx) && !'"\''.includes(pv)) out[k] = 'ךםן'['כמנ'.indexOf(c)];
    else if ('ךםן'.includes(c) && heb(nx)) out[k] = 'כמנ'['ךםן'.indexOf(c)];
  }
  const len = Math.max(1, T.trim().length);
  return { text: out.join('').replace(/\s+/g, ' ').trim(), cost: D[n * W + m] / len };
}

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
// חיתוך צמוד של השורה (בלי שאריות של שורות שכנות), סיבוב לאופקי, והעבה קלה של הקווים הדקים
function cropLine(tile, T, k, it, rot) {
  const th = it.vert ? it.w : it.h, a = th * 0.06, e = th * 0.3;
  const r = it.vert ? { x: it.x + a, y: it.y - e, w: it.w - 2 * a, h: it.h + 2 * e } : { x: it.x - e, y: it.y + a, w: it.w + 2 * e, h: it.h - 2 * a };
  const sx = (r.x - T.x0) * k, sy = (r.y - T.y0) * k, sw = r.w * k, sh = r.h * k, m = 14;
  const c = document.createElement('canvas');
  const W = rot ? sh : sw, H = rot ? sw : sh;
  c.width = Math.ceil(W + 2 * m); c.height = Math.ceil(H + 2 * m);
  const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.save(); g.translate(c.width / 2, c.height / 2); if (rot) g.rotate(rot * Math.PI / 2);
  g.drawImage(tile, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh); g.restore();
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
          let best = null;
          for (const rot of it.vert ? [1, -1] : [0]) {
            const c = cropLine(tile, T, kk, it, rot);
            const res = await worker.recognize(c);
            c.width = c.height = 1;
            const f = shxFill(it.tpl, res.data.text);
            if (!best || f.cost < best.cost) best = f;
          }
          lines++;
          if (best && best.text && best.cost < 0.5) { fixes.push({ x: it.x, y: it.y, w: it.w, h: it.h, vert: it.vert, t: best.text }); found++; }
        }
        tile.width = tile.height = 1;
      }
      pg.cleanup();
      if (cancelled) break;
      // שמירה באינדקס הטקסט של העמוד (גם כשלא זוהה כלום – כדי לא להציע שוב)
      const id = `${vid}:${n}`;
      const row = (await db.get('textindex', id)) || { id, versionId: vid, planId: v.planId, page: n, text: '' };
      const base = row.shxFix ? (row.base ?? '') : row.text || '';
      await db.put('textindex', { ...row, base, shxFix: fixes, text: (base + ' ' + fixes.map((f) => f.t).join(' ')).trim() });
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
