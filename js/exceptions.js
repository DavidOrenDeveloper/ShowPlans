// חריגים: סימון אביזר שנוסף / זז / השתנה על גבי התוכנית (גם בזמן השוואה), עם פרטים אופציונליים
// (כותרת, סטטוס, תיאור ושדות חופשיים: בניין, קומה, חדר / אזור…), מסך חריגים מרוכז לכל התוכניות,
// ודוח PDF / CSV להדפסה, למייל ולוואטסאפ.
// חריג נשמר כסימון מלבן רגיל (markups) עם שדה exc, ולכן מסתנכרן, מוזז ומשתנה בגודל כמו כל סימון.
import { t as tr, LOCALE } from './i18n.js';
import * as S from './store.js';
import * as UI from './ui.js';
import * as db from './db.js';
import { h, icon, fmtDate, safeName, uid, natural, clamp, downloadBlob } from './util.js';
import { dn } from './names.js';
import { cloud, isAdmin, isCloud } from './cloud.js';
import { openPdf, destroyDoc } from './pdfio.js';
import { sendDialog } from './send.js';
import { prefs, savePrefs, EXC_ST_DEF } from './prefs.js';

// ---------- הרשאות ----------
// מקומי / מנהל: הכל. עובד: לפי ההרשאה שהמנהל נתן לו ("חריגים": ללא / צפייה / עריכה)
export function excLevel() {
  if (!isCloud() || isAdmin()) return 'edit';
  const p = cloud.profile && cloud.profile.perms && cloud.profile.perms.exc;
  return p === 'edit' || p === 'view' ? p : 'none';
}
export const canExc = () => excLevel() !== 'none';
export const canExcEdit = () => excLevel() === 'edit';

const ST_NAMES = () => ({ open: tr('פתוח'), sent: tr('נשלח לאישור'), approved: tr('אושר'), rejected: tr('נדחה'), done: tr('בוצע') });
// הסטטוסים ניתנים לעריכה (הוספה, שינוי שם וצבע, מחיקה) – נשמרים במכשיר (prefs.excSt)
export const STATUS = () => (Array.isArray(prefs.excSt) && prefs.excSt.length ? prefs.excSt.map((s) => [s[0], s[1] || ST_NAMES()[s[0]] || s[0], s[2]])
  : EXC_ST_DEF.map(([k, c]) => [k, ST_NAMES()[k], c]));
export const statusOf = (k) => STATUS().find((s) => s[0] === k) || STATUS()[0];
export const EXC_COLOR = '#d50000';

// ---------- שדות ----------
const TPL_KEY = 'plans.excFields';
export function fieldTemplate() {
  try { const a = JSON.parse(localStorage.getItem(TPL_KEY) || 'null'); if (Array.isArray(a)) return a.filter((x) => typeof x === 'string'); } catch { /* ignore */ }
  return [tr('תוכנית'), tr('בניין'), tr('קומה'), tr('חדר / אזור')];
}
const saveTemplate = (names) => { try { localStorage.setItem(TPL_KEY, JSON.stringify(names)); } catch { /* ignore */ } };

// מילוי אוטומטי מהשם והמיקום של התוכנית (אפשר לשנות / למחוק)
function guessFields(plan) {
  const path = plan ? S.folderPath(plan.folderId).map((f) => dn(f.name)) : [];
  const find = (re) => path.find((x) => re.test(x)) || '';
  return {
    [tr('תוכנית')]: plan ? dn(plan.name) : '',
    [tr('בניין')]: find(/בניין|בנין|מבנה|building|bldg/i),
    [tr('קומה')]: find(/קומה|קומת|מפלס|floor|level/i),
  };
}
export function defaultFields(plan) {
  const g = guessFields(plan);
  return fieldTemplate().map((k) => ({ k, v: g[k] || '' }));
}

// מספר רץ לכל החריגים בפרויקט
export async function nextNo() {
  const all = await listAll();
  return all.reduce((m, it) => Math.max(m, Number(it.exc.no) || 0), 0) + 1;
}

export async function listAll() {
  let all = [];
  try { all = await db.getAll('markups'); } catch { /* ignore */ }
  return all.filter((it) => it && it.exc && !it.deleted && S.P.versions.has(it.versionId));
}

// טקסט עזר בשדה הערך לפי שם השדה (במקום "ערך")
function valHint(k) {
  k = String(k || '').trim();
  const H = { [tr('תוכנית')]: tr('איזו תוכנית? (למשל: חשמל מרתף 1-)'), [tr('בניין')]: tr('איזה בניין? (למשל: בניין A)'), [tr('קומה')]: tr('איזו קומה? (למשל: מרתף 1-, קומה 3)'), [tr('חדר / אזור')]: tr('איזה חדר / אזור? (למשל: חדר חשמל, לובי)') };
  return H[k] || (k ? tr('הכניסו {0}…', k) : tr('הכניסו ערך…'));
}

// עריכת רשימת הסטטוסים: שם, צבע, הוספה, מחיקה וסדר
async function editStatuses() {
  const list = STATUS().map((s) => [...s]);
  const box = h('div', { class: 'exc-stedit' });
  const paint = () => box.replaceChildren(...list.map((s, i) => {
    const name = h('input', { type: 'text', value: s[1], placeholder: tr('שם הסטטוס'), oninput: () => { s[1] = name.value; } });
    const col = h('input', { type: 'color', value: s[2], 'aria-label': tr('צבע'), oninput: () => { s[2] = col.value; } });
    return h('div', { class: 'exc-frow' }, col, name,
      h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': tr('למעלה'), title: tr('למעלה'), disabled: i === 0, onclick: () => { list.splice(i - 1, 0, list.splice(i, 1)[0]); paint(); } }, icon('up', 16)),
      h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': tr('מחק'), title: tr('מחק'), disabled: list.length < 2, onclick: () => { list.splice(i, 1); paint(); } }, icon('trash', 16)));
  }));
  paint();
  const body = h('div', { class: 'form' }, box,
    h('div', { class: 'row wrap' },
      h('button', { type: 'button', class: 'btn sm', onclick: () => { list.push(['s' + uid().slice(0, 6), '', '#607d8b']); paint(); box.lastChild?.querySelector('input[type=text]')?.focus(); } }, icon('plus', 16), tr('הוסף סטטוס')),
      h('button', { type: 'button', class: 'btn sm', onclick: () => { list.splice(0, list.length, ...EXC_ST_DEF.map(([k, c]) => [k, ST_NAMES()[k], c])); paint(); } }, tr('שחזר ברירת מחדל'))),
    h('p', { class: 'hint' }, tr('חריג שהסטטוס שלו נמחק יוצג עם הסטטוס הראשון ברשימה.')));
  const r = await UI.modal({ title: tr('עריכת סטטוסים'), body, buttons: [{ text: tr('ביטול'), value: null }, { text: tr('שמור'), kind: 'primary', value: 'save' }] });
  if (r !== 'save') return false;
  prefs.excSt = list.map((s) => [s[0], s[1].trim() || ST_NAMES()[s[0]] || '?', s[2]]); savePrefs();
  return true;
}

// ---------- חלון פרטי חריג ----------
// מחזיר { exc, target } לשמירה, 'delete', או null (ביטול). הכל אופציונלי.
export async function excDialog(it, { readOnly = false, targets = null, isNew = false } = {}) {
  const e = { title: '', desc: '', status: STATUS()[0][0], fields: [], ...(it.exc || {}) };
  const plan = S.P.plans.get(it.planId), ver = S.P.versions.get(it.versionId);
  const title = h('input', { type: 'text', value: e.title || '', placeholder: tr('מה השתנה? (למשל: נקודת חשמל נוספה / הוזזה)'), disabled: readOnly });
  const desc = h('textarea', { rows: 3, value: e.desc || '', placeholder: tr('תיאור חופשי, כמויות, הערות לפיקוח…'), disabled: readOnly });
  let status = e.status || STATUS()[0][0];
  const stRow = h('div', { class: 'exc-status' });
  const paintSt = () => stRow.replaceChildren(...STATUS().map(([k, l, c]) => h('button', {
    type: 'button', class: 'exc-st' + (k === status ? ' on' : ''), style: `--c:${c}`, disabled: readOnly, onclick: () => { status = k; paintSt(); },
  }, l)), ...(readOnly ? [] : [h('button', { type: 'button', class: 'icon-btn sm', title: tr('עריכת סטטוסים'), 'aria-label': tr('עריכת סטטוסים'), onclick: async () => { if (await editStatuses()) paintSt(); } }, icon('edit', 16))]));
  paintSt();
  const fieldsBox = h('div', { class: 'exc-fields' });
  const rows = [];
  const addRow = (k = '', v = '', focus = false) => {
    const kIn = h('input', { type: 'text', class: 'exc-k', value: k, placeholder: tr('שם השדה'), disabled: readOnly });
    const vIn = h('input', { type: 'text', class: 'exc-v', value: v, placeholder: valHint(k), disabled: readOnly });
    kIn.addEventListener('input', () => { vIn.placeholder = valHint(kIn.value); });
    const r = { kIn, vIn };
    r.el = h('div', { class: 'exc-frow' }, kIn, vIn, readOnly ? null : h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': tr('הסר שדה'), title: tr('הסר שדה'), onclick: () => { r.el.remove(); rows.splice(rows.indexOf(r), 1); } }, icon('x', 16)));
    rows.push(r); fieldsBox.append(r.el);
    if (focus) kIn.focus();
  };
  (e.fields && e.fields.length ? e.fields : (isNew ? defaultFields(plan) : [])).forEach((f) => addRow(f.k, f.v));
  const collect = () => rows.map((r) => ({ k: r.kIn.value.trim(), v: r.vIn.value.trim() })).filter((f) => f.k || f.v);
  let target = targets ? targets[0].id : null;
  const tgtRow = targets && targets.length > 1 ? h('div', { class: 'exc-target' }, h('span', {}, tr('לשמור על:')),
    ...targets.map((t) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'exc-tgt', checked: t.id === target, onchange: () => { target = t.id; } }), t.label))) : null;
  const info = [plan ? dn(plan.name) : '', ver ? 'V' + S.verNo(ver) : '', it.page ? tr('עמוד {0}', it.page) : '', e.created ? fmtDate(e.created) : ''].filter(Boolean).join(' · ');
  const body = h('div', { class: 'form exc-form' },
    h('label', {}, tr('כותרת')), title,
    h('label', {}, tr('סטטוס')), stRow,
    h('label', {}, tr('תיאור')), desc,
    h('label', {}, tr('פרטים (אפשר להוסיף, לשנות ולמחוק שדות)')), fieldsBox,
    readOnly ? null : h('div', { class: 'row wrap' },
      h('button', { type: 'button', class: 'btn sm', onclick: () => addRow('', '', true) }, icon('plus', 16), tr('הוסף שדה')),
      h('button', { type: 'button', class: 'btn sm', title: tr('שמות השדות האלה יופיעו אוטומטית בכל חריג חדש'), onclick: () => { saveTemplate(collect().map((f) => f.k).filter(Boolean)); UI.toast(tr('שמות השדות נשמרו כתבנית לחריגים הבאים')); } }, tr('שמור שדות כתבנית'))),
    tgtRow,
    h('small', { class: 'hint' }, info),
    readOnly ? null : h('p', { class: 'hint' }, tr('כל השדות לא חובה. אפשר לשמור גם בלי למלא כלום ולהשלים אחר כך ממסך החריגים.')));
  const r = await UI.modal({
    title: (isNew ? tr('חריג חדש') : tr('חריג')) + (e.no ? ' #' + e.no : ''), body, wide: true,
    buttons: readOnly ? [{ text: tr('סגור'), value: null }] : [
      ...(isNew ? [] : [{ text: tr('מחק חריג'), kind: 'danger', value: 'delete' }]),
      { text: isNew ? tr('בטל סימון') : tr('ביטול'), value: isNew ? 'delete' : null },
      { text: tr('שמור'), kind: 'primary', value: 'save' },
    ],
  });
  if (r === 'delete') return 'delete';
  if (r !== 'save') return isNew ? { exc: { ...e, status, created: e.created || Date.now(), updated: Date.now() }, target } : null; // חריג חדש שנסגר ב-X: נשמר בלי פרטים
  return { exc: { ...e, title: title.value.trim(), desc: desc.value.trim(), status, fields: collect(), created: e.created || Date.now(), updated: Date.now() }, target };
}

// ---------- ציור (markup.js) ----------
export function excLabel(it) {
  const e = it.exc || {};
  const t = (e.title || '').trim();
  return '#' + (e.no || '?') + (t ? ' ' + (t.length > 34 ? t.slice(0, 34) + '…' : t) : '');
}

// ---------- רינדור קטע מהתוכנית (לרשימה ולדוח) ----------
const docs = new Map();
async function docFor(vid) {
  if (!docs.has(vid)) docs.set(vid, (async () => { const b = await S.getFileBlob(vid); if (!b) throw new Error('missing'); return openPdf(b); })());
  return docs.get(vid);
}
export function releaseDocs() { for (const p of docs.values()) p.then((d) => destroyDoc(d)).catch(() => {}); docs.clear(); }

// box: [x0,y0,x1,y1] בקואורדינטות העמוד. ctxMul: כמה הקשר מסביב. maxW/maxH בפיקסלים
async function renderCrop(it, { maxW = 900, maxH = 640, ctxMul = 3, overview = false, others = [] } = {}) {
  const doc = await docFor(it.versionId);
  const page = await doc.getPage(clamp(it.page || 1, 1, doc.numPages));
  const vp1 = page.getViewport({ scale: 1, rotation: page.rotate || 0 });
  const xs = it.pts.map((p) => p.x), ys = it.pts.map((p) => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (overview) { x0 = 0; y0 = 0; x1 = vp1.width; y1 = vp1.height; } else {
    const w = Math.max(x1 - x0, vp1.width * 0.03), hh = Math.max(y1 - y0, vp1.height * 0.03), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    let cw = Math.max(w * ctxMul, vp1.width * 0.22), ch = Math.max(hh * ctxMul, vp1.height * 0.22);
    const ar = maxW / maxH; if (cw / ch < ar) cw = ch * ar; else ch = cw / ar;
    x0 = Math.max(0, cx - cw / 2); y0 = Math.max(0, cy - ch / 2); x1 = Math.min(vp1.width, x0 + cw); y1 = Math.min(vp1.height, y0 + ch);
    x0 = Math.max(0, x1 - cw); y0 = Math.max(0, y1 - ch);
  }
  const k = Math.min(maxW / (x1 - x0), maxH / (y1 - y0), 5);
  const W = Math.max(1, Math.round((x1 - x0) * k)), H = Math.max(1, Math.round((y1 - y0) * k));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  const vp = page.getViewport({ scale: k, rotation: page.rotate || 0 });
  await page.render({ canvasContext: x, viewport: vp, transform: [1, 0, 0, 1, -x0 * k, -y0 * k] }).promise;
  const box = (o, main) => {
    const ox = o.pts.map((p) => p.x), oy = o.pts.map((p) => p.y);
    const bx = (Math.min(...ox) - x0) * k, by = (Math.min(...oy) - y0) * k, bw = (Math.max(...ox) - Math.min(...ox)) * k, bh = (Math.max(...oy) - Math.min(...oy)) * k;
    const lw = Math.max(2, Math.min(W, H) * (overview ? 0.006 : 0.004));
    x.save();
    x.strokeStyle = main ? EXC_COLOR : 'rgba(213,0,0,.45)'; x.lineWidth = lw * (main ? 1.4 : 1); x.setLineDash([lw * 3, lw * 1.6]);
    x.fillStyle = main ? 'rgba(213,0,0,.08)' : 'rgba(213,0,0,.04)';
    const pad = overview && main ? lw * 3 : 0;
    x.fillRect(bx - pad, by - pad, bw + pad * 2, bh + pad * 2); x.strokeRect(bx - pad, by - pad, bw + pad * 2, bh + pad * 2);
    x.setLineDash([]);
    const fs = Math.max(12, Math.round(Math.min(W, H) * (overview ? 0.035 : 0.04)));
    x.font = `700 ${fs}px system-ui, Arial, sans-serif`;
    const lbl = '#' + (o.exc.no || '?'), tw = x.measureText(lbl).width;
    const ly = by - pad - fs * 1.4 < 0 ? by + bh + pad + 2 : by - pad - fs * 1.4;
    x.fillStyle = main ? statusOf(o.exc.status)[2] : 'rgba(120,120,120,.8)'; x.fillRect(bx - pad, ly, tw + fs * 0.8, fs * 1.35);
    x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.direction = 'ltr'; x.textAlign = 'left'; x.fillText(lbl, bx - pad + fs * 0.4, ly + fs * 0.7);
    x.restore();
  };
  others.filter((o) => o.id !== it.id && o.versionId === it.versionId && o.page === it.page).forEach((o) => box(o, false));
  box(it, true);
  return c;
}

// ---------- דוח PDF ----------
const A4 = { w: 595.28, h: 841.89 };
function wrap(x, text, maxW) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/)) {
      const t = line ? line + ' ' + w : w;
      if (x.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
    }
    out.push(line);
  }
  return out;
}
// שם היוצר כפי שמופיע באפליקציה (שם המשתמש בפרופיל), גם כשזה המשתמש הנוכחי (ולא "אני")
async function nameOfOwner(id) {
  const me = cloud.profile;
  if (!id || (me && id === me.id)) return me ? (me.display_name || me.email || '') : '';
  try { const m = await import('./item-share-ui.js'); await m.getPeople(); return m.nameOf(id); } catch { return ''; }
}

// ---------- אפשרויות הדוח (נשמרות במכשיר) ----------
const repOpt = () => ({ ov: true, tb: true, links: true, ...(prefs.excRep || {}) });
export async function reportOptions() {
  const o = repOpt();
  const ck = (k, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: o[k], onchange: (e) => { o[k] = e.target.checked; } }), label);
  const body = h('div', { class: 'form' },
    ck('ov', tr('מבט כללי על כל התוכנית (עם מיקום החריג)')),
    ck('tb', tr('חלון פרטי התוכנית (טבלת הכותרת: יועץ, סטטוס, מס׳ גליון, תאריך…)')),
    ck('links', tr('חריג לחיץ בדוח: פותח את התוכנית באפליקציה על החריג')),
    h('p', { class: 'hint' }, tr('את מיקום טבלת הכותרת אפשר לקבוע בתוכנית: כלי "אזור" ← סמנו את הטבלה ← "טבלת כותרת לדוח". בלי זה נלקח אזור אוטומטי.')),
    h('button', { type: 'button', class: 'btn sm', onclick: () => editStatuses() }, icon('edit', 16), tr('עריכת סטטוסים')));
  const r = await UI.modal({ title: tr('הגדרות דוח חריגים'), body, buttons: [{ text: tr('ביטול'), value: null }, { text: tr('שמור'), kind: 'primary', value: 'save' }] });
  if (r === 'save') { prefs.excRep = o; savePrefs(); }
}

// ---------- טבלת הכותרת של התוכנית (לחלון הקטן בדוח) ----------
// נשמרת לכל תוכנית (או כברירת מחדל לכל התוכניות) כמלבן יחסי 0..1 של העמוד. בלי הגדרה: חיפוש מילים אופייניות בטקסט, ואחרת הפינה הימנית-תחתונה
const TB_KEY = 'plans.tbRect';
const tbAll = () => { try { return JSON.parse(localStorage.getItem(TB_KEY) || '{}') || {}; } catch { return {}; } };
export function setTitleBlock(planId, rect, all = false) {
  const m = tbAll(); m[all ? '*' : planId] = rect.map((v) => +clamp(v, 0, 1).toFixed(4));
  try { localStorage.setItem(TB_KEY, JSON.stringify(m)); } catch { /* ignore */ }
}
const TB_RE = /קנ["״']?מ|קנה מידה|מהדור|גליון|גיליון|שרטט|תכנן|אישר|סטטוס|מס['׳]? תכנית|scale|revision|drawn|sheet|layout|project n/i;
async function titleBlockRect(it, page, vp1) {
  const m = tbAll(), n = m[it.planId] || m['*'];
  if (n) return [n[0] * vp1.width, n[1] * vp1.height, n[2] * vp1.width, n[3] * vp1.height];
  try {
    const tc = await page.getTextContent();
    const hits = [];
    for (const t of tc.items) {
      if (!t.str || !TB_RE.test(t.str)) continue;
      for (const dx of [0, t.width || 0]) { const [x, y] = vp1.convertToViewportPoint(t.transform[4] + dx, t.transform[5]); hits.push({ x, y }); } // תחילת המילה וסופה
    }
    if (hits.length >= 4) {
      const xs = hits.map((p) => p.x), ys = hits.map((p) => p.y);
      const pw = vp1.width, ph = vp1.height, mx = pw * 0.05, my = ph * 0.06;
      const r = [Math.max(0, Math.min(...xs) - mx), Math.max(0, Math.min(...ys) - my), Math.min(pw, Math.max(...xs) + mx), Math.min(ph, Math.max(...ys) + my)];
      if (r[2] - r[0] < pw * 0.45 && r[3] - r[1] < ph * 0.9) return r;
    }
  } catch { /* ignore */ }
  return [vp1.width * 0.86, vp1.height * 0.45, vp1.width, vp1.height];
}
async function renderTitleBlock(it, maxW, maxH) {
  const doc = await docFor(it.versionId);
  const page = await doc.getPage(clamp(it.page || 1, 1, doc.numPages));
  const vp1 = page.getViewport({ scale: 1, rotation: page.rotate || 0 });
  const [x0, y0, x1, y1] = await titleBlockRect(it, page, vp1);
  const k = Math.min(maxW / (x1 - x0), maxH / (y1 - y0), 8);
  const W = Math.max(1, Math.round((x1 - x0) * k)), H = Math.max(1, Math.round((y1 - y0) * k));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  await page.render({ canvasContext: x, viewport: page.getViewport({ scale: k, rotation: page.rotate || 0 }), transform: [1, 0, 0, 1, -x0 * k, -y0 * k] }).promise;
  return c;
}
// קישור לחריג באפליקציה (נפתח על התוכנית, הגרסה והעמוד, עם החריג מסומן)
const excUrl = (it) => location.origin + location.pathname + `#/p/${it.planId}?v=${it.versionId}&page=${it.page}&sel=${it.id}`;

export async function buildReport(items, { title = tr('דוח חריגים'), onProgress = () => {} } = {}) {
  const { jpegsToPdf } = await import('./viewer-print.js');
  const PX = 1240, PY = Math.round(PX * A4.h / A4.w), M = 64;
  const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
  const pages = [];
  const mk = () => { const c = document.createElement('canvas'); c.width = PX; c.height = PY; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, PX, PY); x.direction = rtl ? 'rtl' : 'ltr'; x.textAlign = rtl ? 'right' : 'left'; x.textBaseline = 'top'; return { c, x }; };
  const TX = rtl ? PX - M : M;
  const header = (x, n, N) => {
    x.fillStyle = '#1c3d73'; x.fillRect(0, 0, PX, 92);
    x.fillStyle = '#fff'; x.font = '700 34px system-ui, Arial, sans-serif'; x.fillText(title, TX, 18);
    x.font = '400 22px system-ui, Arial, sans-serif';
    x.fillText(`${dn(S.P.project?.name || '')} · ${new Date().toLocaleDateString(LOCALE)} · ${tr('עמוד {0} מתוך {1}', n, N)}`, TX, 58);
  };
  const toJpeg = async (c) => new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88))).arrayBuffer());
  const sorted = [...items], o = repOpt();
  const N = sorted.length + 1;
  // עמוד ראשון: טבלת סיכום
  {
    const { c, x } = mk(); header(x, 1, N);
    let y = 130;
    x.fillStyle = '#111'; x.font = '700 26px system-ui, Arial, sans-serif'; x.fillText(tr('סיכום: {0} חריגים', sorted.length), TX, y); y += 50;
    x.font = '400 21px system-ui, Arial, sans-serif';
    const links = [];
    for (const it of sorted) {
      if (y > PY - 80) { x.fillText('…', TX, y); break; }
      const e = it.exc, p = S.P.plans.get(it.planId), st = statusOf(e.status);
      const loc = (e.fields || []).filter((f) => f.v && f.k !== tr('תוכנית')).map((f) => f.v).join(' · ');
      x.fillStyle = st[2]; x.fillText(`#${e.no || '?'} · ${st[1]}`, TX, y);
      x.fillStyle = '#111';
      const line = `${e.title || tr('(ללא כותרת)')} — ${dn(p?.name || '')}${loc ? ' · ' + loc : ''}`;
      x.fillText(wrap(x, line, PX - M * 2 - 260)[0], rtl ? TX - 250 : TX + 250, y, PX - M * 2 - 260);
      if (o.links) links.push({ x: M, y: y - 6, w: PX - M * 2, h: 36, url: excUrl(it) });
      y += 36; x.fillStyle = '#e0e0e0'; x.fillRect(M, y - 8, PX - M * 2, 1);
    }
    pages.push({ jpeg: await toJpeg(c), W: PX, H: PY, wPt: A4.w, hPt: A4.h, links });
  }
  for (let i = 0; i < sorted.length; i++) {
    const it = sorted[i], e = it.exc, p = S.P.plans.get(it.planId), v = S.P.versions.get(it.versionId), st = statusOf(e.status);
    onProgress(i / sorted.length, i + 1, sorted.length);
    const { c, x } = mk(); header(x, i + 2, N);
    let y = 120;
    const imgs = [], links = [], HQ = 3; // תמונות קטנות נשמרות גם ברזולוציה גבוהה (חדות בהגדלה ב-PDF)
    const hq = async (cv, dx, dy) => { const w = cv.width / HQ, hh = cv.height / HQ; x.drawImage(cv, dx, dy, w, hh); imgs.push({ jpeg: await toJpeg(cv), W: cv.width, H: cv.height, x: dx, y: dy, w, h: hh }); };
    let tb = null, RW = 0;
    if (o.tb) {
      try { tb = await renderTitleBlock(it, 300 * HQ, 330 * HQ); RW = tb.width / HQ + 24; } catch (err) { console.warn('exc title block', err); }
    }
    x.fillStyle = st[2]; x.font = '700 24px system-ui, Arial, sans-serif';
    const chip = st[1], cw = x.measureText(chip).width + 28;
    x.fillRect(rtl ? M : PX - M - cw, y, cw, 40); x.fillStyle = '#fff'; x.textAlign = 'center'; x.fillText(chip, rtl ? M + cw / 2 : PX - M - cw / 2, y + 8); x.textAlign = rtl ? 'right' : 'left';
    x.fillStyle = '#111'; x.font = '700 32px system-ui, Arial, sans-serif';
    for (const ln of wrap(x, `${tr('חריג')} #${e.no || '?'}${e.title ? ' – ' + e.title : ''}`, PX - M * 2 - Math.max(cw + 20, RW)).slice(0, 2)) { x.fillText(ln, TX, y); y += 42; }
    let tbBottom = 0;
    if (tb) {
      const tx = rtl ? M : PX - M - tb.width / HQ, ty = 172;
      await hq(tb, tx, ty); x.strokeStyle = '#1c3d73'; x.lineWidth = 2; x.strokeRect(tx, ty, tb.width / HQ, tb.height / HQ);
      tbBottom = ty + tb.height / HQ; tb.width = tb.height = 0;
    }
    y += 6;
    x.font = '400 22px system-ui, Arial, sans-serif';
    const kv = [
      [tr('תוכנית'), `${dn(p?.name || '')}${v ? '  ·  V' + S.verNo(v) + ' (' + fmtDate(v.date) + ')' : ''}  ·  ${tr('עמוד {0}', it.page)}`],
      [tr('מיקום באפליקציה'), p ? S.planPathText(p) : ''],
      ...(e.fields || []).filter((f) => f.v && f.k !== tr('תוכנית')).map((f) => [f.k || '', f.v]),
      [tr('נוצר'), [e.created ? fmtDate(e.created) : '', await nameOfOwner(it.ownerId)].filter(Boolean).join(' · ')],
    ].filter((r) => r[1]);
    for (const [k, val] of kv) {
      x.fillStyle = '#555'; x.fillText(k + ':', TX, y);
      x.fillStyle = '#111'; const lines = wrap(x, val, PX - M * 2 - 200 - RW);
      lines.slice(0, 2).forEach((ln, j) => x.fillText(ln, rtl ? TX - 190 : TX + 190, y + j * 30));
      y += 30 * Math.min(2, lines.length) + 4;
    }
    if (e.desc) {
      y += 6; x.fillStyle = '#555'; x.fillText(tr('תיאור') + ':', TX, y); y += 30; x.fillStyle = '#111';
      for (const ln of wrap(x, e.desc, PX - M * 2 - RW).slice(0, 6)) { x.fillText(ln, TX, y); y += 30; }
    }
    y = Math.max(y, tbBottom) + 12;
    // תמונות: הגדלה סביב החריג + מבט כללי על העמוד
    const room = PY - y - 60, ovW = 360;
    try {
      const crop = await renderCrop(it, { maxW: PX - M * 2, maxH: Math.max(300, room - 20), others: sorted });
      x.drawImage(crop, (PX - crop.width) / 2, y); x.strokeStyle = '#999'; x.lineWidth = 2; x.strokeRect((PX - crop.width) / 2, y, crop.width, crop.height);
      if (o.links) links.push({ x: (PX - crop.width) / 2, y, w: crop.width, h: crop.height, url: excUrl(it) }, { x: M, y: 112, w: PX - M * 2, h: 56, url: excUrl(it) });
      if (o.ov) {
        const ov = await renderCrop(it, { maxW: ovW * HQ, maxH: ovW * HQ, overview: true });
        const ow = ov.width / HQ, oh = ov.height / HQ, ox = rtl ? M : PX - M - ow, oy = y + crop.height - oh;
        x.fillStyle = '#fff'; x.fillRect(ox - 6, oy - 6, ow + 12, oh + 12);
        await hq(ov, ox, oy); x.strokeStyle = '#1c3d73'; x.lineWidth = 3; x.strokeRect(ox, oy, ow, oh);
        ov.width = ov.height = 0;
      }
      crop.width = crop.height = 0;
    } catch (err) { console.warn('exc crop', err); x.fillStyle = '#c62828'; x.fillText(tr('לא ניתן להציג את התוכנית (הקובץ לא הורד למכשיר?)'), TX, y); }
    pages.push({ jpeg: await toJpeg(c), W: PX, H: PY, wPt: A4.w, hPt: A4.h, imgs, links });
    c.width = c.height = 0;
  }
  return jpegsToPdf(pages);
}

export function buildCsv(items) {
  const keys = []; items.forEach((it) => (it.exc.fields || []).forEach((f) => { if (f.k && !keys.includes(f.k)) keys.push(f.k); }));
  const head = ['#', tr('כותרת'), tr('סטטוס'), tr('תיאור'), tr('תוכנית'), tr('גרסה'), tr('עמוד'), tr('מיקום באפליקציה'), ...keys, tr('נוצר')];
  const q = (s) => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const rows = items.map((it) => {
    const e = it.exc, p = S.P.plans.get(it.planId), v = S.P.versions.get(it.versionId);
    const fm = Object.fromEntries((e.fields || []).map((f) => [f.k, f.v]));
    return [e.no, e.title, statusOf(e.status)[1], e.desc, dn(p?.name || ''), v ? 'V' + S.verNo(v) : '', it.page, p ? S.planPathText(p) : '', ...keys.map((k) => fm[k] || ''), e.created ? fmtDate(e.created) : ''].map(q).join(',');
  });
  return new Blob(['\ufeff' + [head.map(q).join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

async function makeReport(items, title) {
  if (!items.length) { UI.toast(tr('לא נבחרו חריגים')); return null; }
  const pb = UI.progressBox(tr('מכין דוח חריגים…'));
  try {
    const blob = await buildReport(items, { title, onProgress: (f, i, n) => pb.set(tr('מכין חריג {0} מתוך {1}…', i, n), f) });
    pb.close();
    return new File([blob], safeName(title + ' ' + new Date().toISOString().slice(0, 10)) + '.pdf', { type: 'application/pdf' });
  } catch (e) { pb.close(); console.error(e); UI.alertBox(tr('לא הצלחנו ליצור את הדוח: ') + (e.message || e), { title: tr('שגיאה') }); return null; }
}

function printFile(file) {
  const url = URL.createObjectURL(file);
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:2px;height:2px;border:0;opacity:0;pointer-events:none;';
  let done = false;
  fr.onload = () => setTimeout(() => { if (done) return; done = true; try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch { downloadBlob(file, file.name); UI.toast(tr('ההדפסה הישירה לא זמינה. ה-PDF ירד לתיקיית ההורדות – פתחו אותו והדפיסו'), { ms: 7000 }); } }, 400);
  fr.src = url; document.body.append(fr);
  setTimeout(() => { if (!done) { done = true; downloadBlob(file, file.name); UI.toast(tr('ההדפסה הישירה לא זמינה. ה-PDF ירד לתיקיית ההורדות – פתחו אותו והדפיסו'), { ms: 7000 }); } }, 20000);
  setTimeout(() => { fr.remove(); URL.revokeObjectURL(url); }, 15 * 60 * 1000);
}

// ייצוא: action = 'send' | 'print' | 'pdf' | 'csv'
export async function exportExc(items, action, title = tr('דוח חריגים')) {
  items = [...items].sort((a, b) => (a.exc.no || 0) - (b.exc.no || 0));
  if (action === 'csv') { const b = buildCsv(items); const f = new File([b], safeName(title) + '.csv', { type: b.type }); return sendDialog([f], { subject: title, title: tr('ייצוא לאקסל') }); }
  const file = await makeReport(items, title);
  if (!file) return;
  if (action === 'print') { printFile(file); return; }
  if (action === 'pdf') { downloadBlob(file, file.name); UI.toast(tr('הקובץ נשמר (') + file.name + ')'); return; }
  const lines = items.map((it) => `#${it.exc.no} ${it.exc.title || ''} – ${dn(S.P.plans.get(it.planId)?.name || '')} (${statusOf(it.exc.status)[1]})`);
  await sendDialog([file], { subject: title, text: lines.join('\n'), title: tr('שליחת חריגים') });
}

// בחירה מרשימה קצרה (מחזיר null בסגירה)
function pickFrom(title, opts, hint) {
  let m;
  const body = h('div', { class: 'stack' }, hint ? h('p', { class: 'hint' }, hint) : null, ...opts.map(([v, l]) => h('button', { class: 'btn block', onclick: () => m.close(v) }, l)));
  m = UI.openModal({ title, body, buttons: [{ text: tr('ביטול'), value: null }] });
  return m.promise.then((v) => v ?? null);
}

// ---------- מסך החריגים ----------
const SORTS = () => [['loc', tr('לפי מיקום (תיקייה / תוכנית)')], ['no', tr('לפי מספר')], ['status', tr('לפי סטטוס')], ['date', tr('לפי תאריך (חדש קודם)')]];
export async function exceptionsScreen({ planId = null } = {}) {
  if (!canExc()) { UI.toast(tr('אין לך הרשאה לחריגים. המנהל יכול להוסיף אותה בניהול עובדים.'), { type: 'error' }); return; }
  const edit = canExcEdit();
  const st = { q: '', status: '', sort: localStorage.getItem('plans.excSort') || 'loc', sel: new Set(), plan: planId, thumbs: true };
  let all = [];
  const listEl = h('div', { class: 'exc-list' });
  const countEl = h('b', { class: 'exc-count' });
  const q = h('input', { type: 'search', placeholder: tr('חיפוש בחריגים (כותרת, תיאור, שדות, תוכנית)…'), oninput: () => { st.q = q.value.trim().toLowerCase(); render(); } });
  const stSel = h('select', { onchange: () => { st.status = stSel.value; render(); } }, h('option', { value: '' }, tr('כל הסטטוסים')), ...STATUS().map(([k, l]) => h('option', { value: k }, l)));
  const sortSel = h('select', { onchange: () => { st.sort = sortSel.value; try { localStorage.setItem('plans.excSort', st.sort); } catch { /* ignore */ } render(); } }, ...SORTS().map(([k, l]) => h('option', { value: k }, l)));
  sortSel.value = st.sort;
  const planChip = h('span', { class: 'exc-planchip' });
  const thumbCb = h('input', { type: 'checkbox', checked: true, onchange: () => { st.thumbs = thumbCb.checked; render(); } });
  const selBar = h('div', { class: 'exc-selbar' });

  const io = new IntersectionObserver((ents) => {
    for (const en of ents) {
      if (!en.isIntersecting) continue;
      const box = en.target; io.unobserve(box);
      const it = all.find((x) => x.id === box.dataset.id); if (!it) continue;
      renderCrop(it, { maxW: 240, maxH: 160, ctxMul: 4 }).then((c) => { c.className = 'exc-thumb-c'; box.replaceChildren(c); }).catch(() => { box.replaceChildren(icon('file', 22)); });
    }
  }, { rootMargin: '200px' });

  const reload = async () => { all = await listAll(); render(); };
  const filtered = () => all.filter((it) => {
    const e = it.exc;
    if (st.plan && it.planId !== st.plan) return false;
    if (st.status && (e.status || 'open') !== st.status) return false;
    if (!st.q) return true;
    const p = S.P.plans.get(it.planId);
    const hay = [e.no, e.title, e.desc, ...(e.fields || []).flatMap((f) => [f.k, f.v]), p ? dn(p.name) : '', p ? S.planPathText(p) : ''].join(' ').toLowerCase();
    return hay.includes(st.q);
  });
  const locKey = (it) => { const p = S.P.plans.get(it.planId); return p ? S.planPathText(p) : ''; };
  const sorter = {
    loc: (a, b) => natural(locKey(a), locKey(b)) || natural(dn(S.P.plans.get(a.planId)?.name || ''), dn(S.P.plans.get(b.planId)?.name || '')) || (a.exc.no || 0) - (b.exc.no || 0),
    no: (a, b) => (a.exc.no || 0) - (b.exc.no || 0),
    status: (a, b) => STATUS().findIndex((s) => s[0] === (a.exc.status || 'open')) - STATUS().findIndex((s) => s[0] === (b.exc.status || 'open')) || (a.exc.no || 0) - (b.exc.no || 0),
    date: (a, b) => (b.exc.created || 0) - (a.exc.created || 0),
  };
  const selected = () => all.filter((it) => st.sel.has(it.id));

  async function saveExc(it, exc) {
    const cur = await db.get('markups', it.id); if (!cur) return;
    cur.exc = exc;
    await S.putItem('markups', cur); S.emitItems([cur.versionId]);
  }
  async function delExc(list) {
    for (const it of list) { await S.delItem('markups', it.id); st.sel.delete(it.id); }
    S.emitItems([...new Set(list.map((x) => x.versionId))]);
  }
  const openOnPlan = (it) => { m.close(); location.hash = `#/p/${it.planId}?v=${it.versionId}&page=${it.page}&sel=${it.id}`; };
  const editOne = async (it) => {
    const r = await excDialog(it, { readOnly: !edit });
    if (r === 'delete') { if (await UI.confirmBox(tr('למחוק את חריג #{0}?', it.exc.no), { danger: true, okText: tr('מחק') })) { await delExc([it]); await reload(); } return; }
    if (r && r.exc) { await saveExc(it, r.exc); await reload(); }
  };
  const rowMenu = (it, anchor) => UI.menu(anchor, [
    { label: tr('הצג על התוכנית'), icon: 'eye', onClick: () => openOnPlan(it) },
    { label: edit ? tr('ערוך פרטים') : tr('פרטים'), icon: 'edit', onClick: () => editOne(it) },
    { label: tr('שלח (מייל / וואטסאפ)'), icon: 'send', onClick: () => exportExc([it], 'send', tr('חריג #{0}', it.exc.no) + (it.exc.title ? ' – ' + it.exc.title : '')) },
    { label: tr('הדפס'), icon: 'print', onClick: () => exportExc([it], 'print', tr('חריג #{0}', it.exc.no)) },
    ...(edit ? [
      { label: tr('העבר לגרסה אחרת של התוכנית…'), icon: 'swap', onClick: () => moveVersion([it]) },
      { divider: true },
      { label: tr('מחק'), icon: 'trash', danger: true, onClick: async () => { if (await UI.confirmBox(tr('למחוק את חריג #{0}?', it.exc.no), { danger: true, okText: tr('מחק') })) { await delExc([it]); await reload(); } } },
    ] : []),
  ]);
  async function moveVersion(list) {
    const plans = new Set(list.map((x) => x.planId));
    if (plans.size !== 1) { UI.toast(tr('אפשר להעביר בבת אחת רק חריגים של אותה תוכנית')); return; }
    const pid = [...plans][0];
    const vs = [...S.versionsOf(pid)].sort((a, b) => S.verNo(b) - S.verNo(a));
    const r = await pickFrom(tr('להעביר לאיזו גרסה?'), vs.map((v) => [v.id, `V${S.verNo(v)} – ${fmtDate(v.date)}${v.id === S.P.plans.get(pid)?.currentVersionId ? ' · ' + tr('נוכחית') : ''}`]), tr('המיקום על הדף נשמר. מתאים כשהועלתה גרסה חדשה והחריג צריך להופיע עליה.'));
    if (!r) return;
    for (const it of list) { const cur = await db.get('markups', it.id); if (!cur || cur.versionId === r) continue; await S.delItem('markups', cur.id); const nv = { ...cur, id: uid(), versionId: r }; delete nv._s; delete nv._srv; delete nv._rev; delete nv.ownerId; await S.putItem('markups', nv); }
    S.emitItems([r, ...list.map((x) => x.versionId)]);
    UI.toast(tr('הועבר')); await reload();
  }
  async function bulkStatus(list) {
    const r = await pickFrom(tr('סטטוס חדש ל-{0} חריגים', list.length), STATUS().map(([k, l]) => [k, l]));
    if (!r) return;
    for (const it of list) await saveExc(it, { ...it.exc, status: r, updated: Date.now() });
    UI.toast(tr('הסטטוס עודכן')); await reload();
  }
  function paintSelBar() {
    const n = st.sel.size;
    selBar.classList.toggle('on', n > 0);
    selBar.replaceChildren(n ? h('b', {}, tr('{0} נבחרו', n)) : h('small', { class: 'hint' }, tr('סמנו חריגים (או קבוצה שלמה) כדי לשלוח, להדפיס, לשנות סטטוס או למחוק כמה בבת אחת')),
      ...(n ? [
        h('button', { class: 'btn sm primary', onclick: () => exportExc(selected(), 'send') }, icon('send', 16), tr('שלח')),
        h('button', { class: 'btn sm', onclick: () => exportExc(selected(), 'print') }, icon('print', 16), tr('הדפס')),
        h('button', { class: 'btn sm', onclick: () => exportExc(selected(), 'pdf') }, icon('download', 16), 'PDF'),
        h('button', { class: 'btn sm', onclick: () => exportExc(selected(), 'csv') }, icon('download', 16), tr('אקסל')),
        h('button', { class: 'btn sm', title: tr('הגדרות דוח חריגים'), onclick: () => reportOptions() }, icon('settings', 16), tr('הגדרות דוח')),
        ...(edit ? [
          h('button', { class: 'btn sm', onclick: () => bulkStatus(selected()) }, tr('שנה סטטוס')),
          h('button', { class: 'btn sm', onclick: () => moveVersion(selected()) }, icon('swap', 16), tr('העבר לגרסה')),
          h('button', { class: 'btn sm danger', onclick: async () => { const l = selected(); if (await UI.confirmBox(tr('למחוק {0} חריגים?', l.length), { danger: true, okText: tr('מחק') })) { await delExc(l); await reload(); } } }, icon('trash', 16), tr('מחק')),
        ] : []),
        h('button', { class: 'btn sm', onclick: () => { st.sel.clear(); render(); } }, tr('נקה בחירה')),
      ] : []));
  }
  function render() {
    const list = filtered().sort(sorter[st.sort] || sorter.loc);
    countEl.textContent = tr('{0} חריגים', list.length) + (list.length !== all.length ? tr(' (מתוך {0})', all.length) : '');
    const p0 = st.plan && S.P.plans.get(st.plan);
    planChip.replaceChildren(...(p0 ? [h('span', {}, tr('תוכנית: {0}', dn(p0.name))), h('button', { class: 'icon-btn sm', 'aria-label': tr('הצג את כל החריגים'), onclick: () => { st.plan = null; render(); } }, icon('x', 14))] : []));
    listEl.replaceChildren();
    if (!list.length) {
      listEl.append(h('div', { class: 'empty exc-empty' }, icon('flag', 36), h('p', {}, all.length ? tr('אין חריגים שמתאימים לסינון') : tr('עדיין אין חריגים. בתוכנית: בחרו בסרגל הכלים "חריג" (או "סמן חריג" בהשוואה) וגררו מלבן סביב האביזר.'))));
      paintSelBar(); return;
    }
    // קבוצות: לפי מיקום → תוכנית; במיונים אחרים – רשימה אחת
    const groups = new Map();
    for (const it of list) {
      const k = st.sort === 'loc' ? it.planId : '_';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    }
    for (const [k, items] of groups) {
      const allSel = items.every((x) => st.sel.has(x.id));
      if (k !== '_') {
        const p = S.P.plans.get(k);
        const gcb = h('input', { type: 'checkbox', checked: allSel, 'aria-label': tr('בחר את כל החריגים בתוכנית'), onchange: () => { items.forEach((x) => (gcb.checked ? st.sel.add(x.id) : st.sel.delete(x.id))); render(); } });
        listEl.append(h('div', { class: 'exc-group' }, gcb,
          h('div', { class: 'exc-gname' }, h('small', {}, p ? S.planPathText(p) : ''), h('b', { dir: 'auto' }, p ? dn(p.name) : '?')),
          h('span', { class: 'chip' }, String(items.length)),
          h('button', { class: 'btn sm', onclick: () => { m.close(); location.hash = `#/p/${k}`; } }, icon('external', 15), tr('פתח תוכנית'))));
      }
      for (const it of items) {
        const e = it.exc, s0 = statusOf(e.status), v = S.P.versions.get(it.versionId), p = S.P.plans.get(it.planId);
        const cb = h('input', { type: 'checkbox', checked: st.sel.has(it.id), onclick: (ev) => ev.stopPropagation(), onchange: () => { if (cb.checked) st.sel.add(it.id); else st.sel.delete(it.id); paintSelBar(); } });
        const thumb = st.thumbs ? h('div', { class: 'exc-thumb', 'data-id': it.id }, icon('file', 20)) : null;
        const fields = (e.fields || []).filter((f) => f.v && f.k !== tr('תוכנית')).map((f) => `${f.k}: ${f.v}`).join(' · ');
        const row = h('div', { class: 'exc-row', onclick: () => openOnPlan(it) },
          cb, thumb,
          h('div', { class: 'exc-main' },
            h('div', { class: 'exc-t' }, h('b', {}, '#' + (e.no || '?')), h('span', { class: 'exc-stchip', style: { background: s0[2] } }, s0[1]), h('span', { dir: 'auto' }, e.title || tr('(ללא כותרת)'))),
            fields ? h('small', { dir: 'auto' }, fields) : null,
            e.desc ? h('small', { class: 'exc-desc', dir: 'auto' }, e.desc) : null,
            h('small', { class: 'hint' }, [st.sort !== 'loc' && p ? dn(p.name) : '', v ? 'V' + S.verNo(v) : '', tr('עמוד {0}', it.page), e.created ? fmtDate(e.created) : ''].filter(Boolean).join(' · '))),
          h('div', { class: 'exc-acts' },
            edit ? h('button', { class: 'icon-btn sm', 'aria-label': tr('ערוך פרטים'), title: tr('ערוך פרטים'), onclick: (ev) => { ev.stopPropagation(); editOne(it); } }, icon('edit', 18)) : null,
            h('button', { class: 'icon-btn sm', 'aria-label': tr('עוד'), onclick: (ev) => { ev.stopPropagation(); rowMenu(it, ev.currentTarget); } }, icon('more', 18))));
        listEl.append(row);
        if (thumb) io.observe(thumb);
      }
    }
    paintSelBar();
  }
  const allBtn = h('button', { class: 'btn sm', onclick: () => { const l = filtered(); const every = l.every((x) => st.sel.has(x.id)); l.forEach((x) => (every ? st.sel.delete(x.id) : st.sel.add(x.id))); render(); } }, tr('בחר הכל / בטל'));
  const body = h('div', { class: 'exc-screen' },
    h('div', { class: 'exc-tools' }, h('div', { class: 'search-wrap' }, icon('search', 18), q), stSel, sortSel, h('label', { class: 'check' }, thumbCb, tr('תמונות')), allBtn),
    h('div', { class: 'exc-sub' }, countEl, planChip,
      h('button', { class: 'btn sm', onclick: () => exportExc(filtered().sort(sorter[st.sort]), 'send') }, icon('send', 16), tr('שלח את כל המוצגים')),
      h('button', { class: 'btn sm', onclick: () => exportExc(filtered().sort(sorter[st.sort]), 'print') }, icon('print', 16), tr('הדפס הכל'))),
    selBar, listEl);
  const m = UI.openModal({ title: tr('חריגים'), body, wide: true, className: 'exc-modal', buttons: [] });
  m.promise.then(() => { io.disconnect(); releaseDocs(); });
  await reload();
  return m.promise;
}
