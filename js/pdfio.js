// עטיפה ל-PDF.js של Mozilla (נטען מקומית מתוך lib/pdfjs, ללא CDN)

let libP = null;
let passwordHandler = null;
export function setPasswordHandler(fn) { passwordHandler = fn; }

export function getLib() {
  if (!libP) {
    libP = import('../lib/pdfjs/pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = new URL('../lib/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return m;
    });
  }
  return libP;
}

const base = (p) => new URL(p, import.meta.url).href;

// source: Blob | ArrayBuffer | Uint8Array. הערה: PDF.js "גונב" את ה-buffer שמועבר אליו.
export async function openPdf(source, { interactive = false } = {}) {
  const lib = await getLib();
  let data;
  if (source instanceof Blob) data = new Uint8Array(await source.arrayBuffer());
  else if (source instanceof ArrayBuffer) data = new Uint8Array(source);
  else data = source;
  const task = lib.getDocument({
    data,
    standardFontDataUrl: base('../lib/pdfjs/standard_fonts/'),
    wasmUrl: base('../lib/pdfjs/wasm/'),
    iccUrl: base('../lib/pdfjs/iccs/'),
    isEvalSupported: false,
  });
  task.onPassword = async (cb, reason) => {
    if (!interactive || !passwordHandler) { task.destroy(); return; }
    const pw = await passwordHandler(reason);
    if (pw == null) task.destroy(); else cb(pw);
  };
  return task.promise;
}

const toBlob = (canvas, type, q) => new Promise((res) => canvas.toBlob(res, type, q));

// תמונה ממוזערת של עמוד 1 (JPEG קטן כדי לא לבזבז מקום)
export async function renderThumb(doc, maxSide = 400) {
  const page = await doc.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const s = maxSide / Math.max(vp1.width, vp1.height);
  const vp = page.getViewport({ scale: s });
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(vp.width));
  c.height = Math.max(1, Math.ceil(vp.height));
  const { mkCtx } = await import('./layer.js');
  await page.render({ canvas: null, canvasContext: mkCtx(c.getContext('2d'), c.width, c.height), viewport: vp, background: '#ffffff' }).promise;
  page.cleanup();
  const blob = await toBlob(c, 'image/jpeg', 0.72);
  c.width = c.height = 0;
  return blob;
}

export async function pageText(page) {
  const tc = await page.getTextContent();
  const base = tc.items.map((it) => (it.str || '') + (it.hasEOL ? ' ' : '')).join('');
  const shx = (await shxItems(page)).filter((x) => x.str).map((x) => x.str).join(' ');
  return (base + ' ' + shx).replace(/\s+/g, ' ').trim();
}

// ---------- טקסט AutoCAD בגופני SHX ----------
// ב-PDF שיוצא מ-AutoCAD, טקסט בגופן SHX מצויר כקווים ולא כטקסט. AutoCAD שומר את הטקסט עצמו בהערות בלתי נראות
// (Square, בשם "AutoCAD SHX Text"), ומשם Foxit/Acrobat מאפשרים לבחור ולחפש. כאן קוראים אותן באותה דרך.
// גופני SHX עבריים: מקלידים באותיות לטיניות לפי מקלדת עברית (nzrj = מזרח), ולכן ממירים חזרה.
const KB_FROM = "qwertyuiopasdfghjkl;zxcvbnm,./", KB_TO = "/'קראטוןםפשדגכעיחלךףזסבהנמצתץ.";
const KB = new Map([...KB_FROM].map((c, i) => [c, KB_TO[i]]));
// גופני SHX עבריים ישנים (קידוד DOS): AutoCAD שומר אותם בקובץ פגום – חצי מהאותיות הופכות לרווח.
// מזהים אותם לפי תווי Windows-1252 בטווח 0x80–0x9F, ואת הטקסט שלהם אפשר לשחזר רק ב-OCR.
const BAD = /[\u0080-\u009f\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013\u2014\u2018-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]/;
const codes = (s) => s.replace(/%%(\d{3})/g, (m, n) => String.fromCharCode(+n)).replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%%/g, '%').replace(/%%[uUoOkK]/g, '');
export function shxDecode(raw) {
  const s = codes(raw);
  if (BAD.test(s)) return null;
  // רצף אותיות קטנות (עם , . ; / שהן ת ץ ף . במקלדת עברית) שלא צמוד לספרה או לאות גדולה: עברית
  const conv = (lone) => s.replace(/[a-z;,./]+/g, (run, i) => {
    if (!/[a-z]/.test(run)) return run;
    const before = s[i - 1] || '', after = s[i + run.length] || '';
    if (/[0-9A-Z]/.test(before) || /[0-9A-Z]/.test(after)) return run;
    if (!lone && run.length === 1 && /^[-=]\d/.test(s.slice(i + 1, i + 3))) return run; // h-180 לבד: גובה, לא עברית (אבל ל-27 בתוך משפט עברי כן)
    return [...run].map((c) => KB.get(c) || c).join('');
  });
  let out = conv(false);
  const heb = /[\u05d0-\u05ea]/.test(out);
  if (heb) out = conv(true).replace(/(?<=[\u05d0-\u05ea]["'])[,.;]/g, (c) => KB.get(c)); // ג", = ג"ת
  // גופן SHX עברי מצייר מימין לשמאל, ולכן מספרים ואנגלית בתוכו מוקלדים הפוך (022=H מוצג H=220) והסוגריים מתחלפים
  if (heb) out = out.replace(/[A-Za-z0-9Ø°±](?:[A-Za-z0-9Ø°±=.,\-+/:%*×"']*[A-Za-z0-9Ø°±%])?/g, (r) => [...r].reverse().join('')).replace(/[()]/g, (c) => (c === '(' ? ')' : '('));
  return out.replace(/\s+/g, ' ').trim();
}
// טקסט פגום: התבנית בסדר לוגי. אותיות ששרדו ידועות בוודאות; כל רווח הוא רווח אמיתי או אחת מ-12 האותיות שאבדו
// (א ב ט ך ל ם מ ן נ ר ש ת). הקובץ שומר בסדר חזותי, לכן הופכים, ומחזירים מספרים/אנגלית לכיוון שלהם.
export const SHX_LOST = 'אבטךלםמןנרשת';
const CP1252 = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8DŽ\x8F\x90‘’“”•–—˜™š›œ\x9DžŸ';
export function shxTemplate(raw) {
  const s = [...codes(raw)].map((c) => { const n = c.charCodeAt(0); const k = n >= 0x80 && n <= 0x9f ? n - 0x80 : CP1252.indexOf(c); return k >= 0 && k <= 26 ? String.fromCharCode(0x5d0 + k) : c; }).reverse().join('');
  return s.replace(/[A-Za-z0-9Ø°±](?:[A-Za-z0-9Ø°±=.,\-+/:%*×"']*[A-Za-z0-9Ø°±%])?/g, (r) => [...r].reverse().join('')).replace(/[()]/g, (c) => (c === '(' ? ')' : '('));
}
const shxCache = new WeakMap();
// פריטי SHX בעמוד, במערכת הקואורדינטות של העמוד בסקאלה 1 (כמו הסימונים). str ריק = טקסט פגום (bad)
export async function shxItems(page) {
  if (shxCache.has(page)) return shxCache.get(page);
  let out = [];
  try {
    const an = await page.getAnnotations();
    const vp = page.getViewport({ scale: 1 });
    for (const a of an) {
      if (a.subtype !== 'Square' || !/SHX/i.test(a.titleObj?.str || '')) continue;
      const raw = a.contentsObj?.str || '';
      if (!raw.trim() || !a.rect) continue;
      const [x1, y1] = vp.convertToViewportPoint(a.rect[0], a.rect[1]), [x2, y2] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
      const r = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
      if (!(r.w > 0 && r.h > 0)) continue;
      let str = shxDecode(raw), tpl = null;
      if (str == null) { tpl = shxTemplate(raw); if (!tpl.includes(' ')) str = tpl.trim(); } // בלי רווחים לא אבד כלום: מפוענח במלואו
      const len = (str ?? raw.trim()).length;
      out.push({ ...r, str: str || '', bad: str == null, tpl, vert: len > 1 && r.h > r.w * 1.25 });
    }
  } catch (e) { console.warn('SHX', e); out = []; }
  shxCache.set(page, out);
  return out;
}
// מפרק פריט למילים עם מלבן משוער לכל מילה (לבחירה וסימון חיפוש). עברית מימין לשמאל; טקסט אנכי מסובב 90° נגד כיוון השעון
export function shxWords(it, str = it.str) {
  const n = str.length;
  if (!n) return [];
  const rtl = (str.match(/[\u0590-\u05ff]/g) || []).length > (str.match(/[A-Za-z]/g) || []).length;
  const out = [];
  for (const m of str.matchAll(/\S+/g)) {
    const a = m.index / n, b = (m.index + m[0].length) / n;
    let r;
    if (it.vert) { const f0 = rtl ? a : 1 - b, f1 = rtl ? b : 1 - a; r = { x: it.x, y: it.y + it.h * f0, w: it.w, h: it.h * (f1 - f0), v: true }; }
    else { const f0 = rtl ? 1 - b : a, f1 = rtl ? 1 - a : b; r = { x: it.x + it.w * f0, y: it.y, w: it.w * (f1 - f0), h: it.h }; }
    out.push({ s: m.index, e: m.index + m[0].length, r });
  }
  return out;
}

// ב-PDF.js 6 משחררים מסמך דרך loadingTask (ל-PDFDocumentProxy אין destroy)
export async function destroyDoc(doc) {
  try { await doc?.loadingTask?.destroy(); } catch { /* ignore */ }
}
