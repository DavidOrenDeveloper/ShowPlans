import { t as tr, LOCALE } from './i18n.js';
import { excStColor } from './prefs.js';
// סימונים, מדידות וקישורים: ציור SVG, גיאומטריה ובדיקת פגיעה.
// כל הקואורדינטות ביחידות של עמוד ה-PDF (נקודות, 1/72 אינץ') – בלתי תלויות בזום.

export const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  kids.forEach((k) => e.append(k));
  return e;
}

export const LAYER_OF = {
  pen: 'markups', polyline: 'markups', arrow: 'markups', line: 'markups', rect: 'markups', ellipse: 'markups', text: 'markups', highlight: 'markups',
  measure: 'measurements', area: 'measurements', path: 'measurements', circle: 'measurements', link: 'links',
};
export const RECT_TYPES = new Set(['rect', 'ellipse', 'highlight', 'link']);

export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function pathLength(pts, closed = false) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
  if (closed && pts.length > 2) l += dist(pts[pts.length - 1], pts[0]);
  return l;
}

// ---------- מדידות: סוגים וכלים ----------
export const MEAS_TYPES = new Set(['measure', 'area', 'path', 'circle']); // סוגי פריטים שהם מדידה
export const isMeas = (t) => MEAS_TYPES.has(t);
export const MEAS_TOOLS = new Set(['measure', 'area', 'path', 'arc', 'circle']); // כלים (הכלי "קשת" יוצר פריט מסוג path)

// ---------- מסלול מעורב: קטעים ישרים + קשתות ----------
// pts = רשימת נקודות. נקודה עם m:true היא נקודה על קשת: הקשת עוברת מהנקודה שלפניה, דרך הנקודה הזו, עד הנקודה שאחריה.
export function arcFrom3(a, m, b) {
  const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
  if (Math.abs(d) < 1e-9) return null; // שלוש נקודות על קו אחד
  const a2 = a.x * a.x + a.y * a.y, m2 = m.x * m.x + m.y * m.y, b2 = b.x * b.x + b.y * b.y;
  const cx = (a2 * (m.y - b.y) + m2 * (b.y - a.y) + b2 * (a.y - m.y)) / d;
  const cy = (a2 * (b.x - m.x) + m2 * (a.x - b.x) + b2 * (m.x - a.x)) / d;
  const r = Math.hypot(a.x - cx, a.y - cy);
  const sweep = (m.x - a.x) * (b.y - m.y) - (m.y - a.y) * (b.x - m.x) > 0 ? 1 : 0;
  const ta = Math.atan2(a.y - cy, a.x - cx), tb = Math.atan2(b.y - cy, b.x - cx), TAU = Math.PI * 2;
  const span = ((((sweep ? tb - ta : ta - tb) % TAU) + TAU) % TAU) || TAU;
  return { cx, cy, r, ta, span, sweep, large: span > Math.PI ? 1 : 0, len: r * span };
}
export function pathSegs(pts) {
  const out = [];
  let i = 1;
  while (i < pts.length) {
    const a = pts[i - 1], q = pts[i];
    if (q.m && i + 1 < pts.length) {
      const b = pts[i + 1], arc = arcFrom3(a, q, b);
      if (arc && isFinite(arc.r) && arc.r < 1e7) out.push({ k: 'A', a, b, arc });
      else { out.push({ k: 'L', a, b: q }); out.push({ k: 'L', a: q, b }); }
      i += 2;
    } else { out.push({ k: 'L', a, b: q }); i += 1; }
  }
  return out;
}
export const segLen = (s) => (s.k === 'A' ? s.arc.len : Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y));
export const pathLen = (pts) => pathSegs(pts).reduce((n, s) => n + segLen(s), 0);
export const arcPoint = (A, t) => { const th = A.ta + (A.sweep ? 1 : -1) * A.span * t; return { x: A.cx + A.r * Math.cos(th), y: A.cy + A.r * Math.sin(th) }; };
// קירוב המסלול בקו שבור (לבדיקת פגיעה ולתיבת הבחירה)
export function pathSample(pts) {
  const out = [pts[0]];
  for (const s of pathSegs(pts)) {
    if (s.k === 'A') { const n = Math.max(8, Math.ceil(24 * s.arc.span / Math.PI)); for (let j = 1; j < n; j++) out.push(arcPoint(s.arc, j / n)); }
    out.push(s.b);
  }
  return out;
}
export function pathD(pts) {
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (const s of pathSegs(pts)) d += s.k === 'A' ? ` A${+s.arc.r.toFixed(4)} ${+s.arc.r.toFixed(4)} 0 ${s.arc.large} ${s.arc.sweep} ${s.b.x} ${s.b.y}` : ` L${s.b.x} ${s.b.y}`;
  return d;
}
// הערך של מדידה במטרים (אורך / היקף) או במ"ר (שטח). mpu = מטרים ליחידת עמוד
export function measureValue(it, mpu) {
  switch (it.type) {
    case 'area': return polyArea(it.pts) * mpu * mpu;
    case 'polyline': return pathLength(it.pts, it.closed) * mpu;
    case 'path': return pathLen(it.pts) * mpu;
    case 'circle': return 2 * Math.PI * dist(it.pts[0], it.pts[1]) * mpu;
    default: return dist(it.pts[0], it.pts[1]) * mpu;
  }
}

export function distSeg(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
export function inPoly(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
export function polyArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
}
export function bbox(pts) {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
export function corners(pts) {
  const b = bbox(pts);
  return [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
}

// ---------- סיבוב סימונים ----------
// קו / חץ / קו נקודות: הסיבוב "נאפה" לתוך הנקודות. מלבן / עיגול / הדגשה / טקסט: נשמר כזווית it.rot (מעלות, חיובי = עם כיוון השעון).
// ציר הסיבוב: מלבן/עיגול/הדגשה – המרכז; טקסט – הפינה העליונה של התיבה (pts[0]), כדי שעריכת טקסט לא תזיז אותו. סיבוב מהידית תמיד סביב המרכז הנראה.
export const ROT_TYPES = new Set(['line', 'arrow', 'polyline', 'rect', 'ellipse', 'text', 'highlight']);
export const BOX_ROT = new Set(['rect', 'ellipse', 'highlight', 'text']);
export const canRotate = (it) => !!it && ROT_TYPES.has(it.type);
export const itemRot = (it) => (BOX_ROT.has(it.type) && it.rot ? +it.rot : 0);
export function rotPt(p, c, deg) {
  const r = (deg * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r), dx = p.x - c.x, dy = p.y - c.y;
  return { x: c.x + dx * cs - dy * sn, y: c.y + dx * sn + dy * cs };
}
export const normDeg = (a) => { a = (((a % 360) + 360) % 360); if (a > 180) a -= 360; return Math.round(a * 100) / 100; };
export function rotPivot(it) {
  if (it.type === 'text') return it.pts[0];
  const b = bbox(it.pts); return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
}
// המרכז הנראה של הסימון (סביבו מסובבים בידית)
export function rotCenter(it) {
  if (it.type === 'text') { const b = textBox(it); return rotPt({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, it.pts[0], itemRot(it)); }
  const b = bbox(it.pts); return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
}
// הזווית שמוצגת למשתמש: צורה עם זווית – הזווית שלה; קו – כיוון הקו מההתחלה לסוף (במעלות, ביחס למסך; viewRot = סיבוב התצוגה)
export function itemAngle(it, viewRot = 0) {
  if (BOX_ROT.has(it.type)) return normDeg(it.rot || 0);
  const a = it.pts[0], b = it.pts[it.pts.length - 1];
  return normDeg((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + viewRot);
}
const r2 = (q) => ({ ...q, x: +q.x.toFixed(2), y: +q.y.toFixed(2) });
// סיבוב ב-delta מעלות סביב המרכז הנראה. מחזיר את השדות החדשים (pts, rot)
export function rotateItem(before, delta) {
  const c = rotCenter(before);
  if (BOX_ROT.has(before.type)) {
    const rot = normDeg((before.rot || 0) + delta);
    const pts = before.type === 'text' ? [r2(rotPt(before.pts[0], c, delta))] : before.pts.map(r2);
    return { rot, pts };
  }
  return { pts: before.pts.map((q) => ({ ...r2(rotPt(q, c, delta)), ...(q.m ? { m: true } : {}) })) };
}
// ידית הסיבוב: מעל הסימון (במערכת הצירים שלו). sc = פיקסלים ליחידת עמוד
export function rotHandle(it, sc) {
  if (THIN.has(it.type)) { // קו / חץ / עט: הידית יוצאת מהנקודה הגבוהה ביותר של הקו עצמו (המסגרת צמודה לקו)
    const q = it.type === 'line' || it.type === 'arrow' ? { x: (it.pts[0].x + it.pts[1].x) / 2, y: (it.pts[0].y + it.pts[1].y) / 2 } : it.pts.reduce((a, b) => (b.y < a.y ? b : a));
    const R = frameR(it) + 9 / sc;
    if (q.m === undefined && (it.type === 'line' || it.type === 'arrow')) { // ניצב לקו, לצד העליון
      const [a, b] = it.pts, l = dist(a, b) || 1; let nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l;
      if (ny > 0 || (ny === 0 && nx < 0)) { nx = -nx; ny = -ny; }
      return { base: { x: q.x + nx * R, y: q.y + ny * R }, x: q.x + nx * (R + 26 / sc), y: q.y + ny * (R + 26 / sc) };
    }
    return { base: { x: q.x, y: q.y - R }, x: q.x, y: q.y - R - 26 / sc };
  }
  const b = rawBounds(it), off = 34 / sc, cx = (b.x0 + b.x1) / 2;
  const base = { x: cx, y: b.y0 - 7 / sc }, hd = { x: cx, y: b.y0 - off };
  const R = itemRot(it);
  if (!R) return { base, x: hd.x, y: hd.y };
  const c = rotPivot(it), q = rotPt(hd, c, R);
  return { base: rotPt(base, c, R), x: q.x, y: q.y };
}

// ---------- מסגרת הבחירה ----------
// צמודה לסימון, וכל השטח שלה תופס אותו: קו/חץ/מדידה = מלבן צר לאורך הקו; עט/מסלול = רצועה לאורך הקו; צורה סגורה = המלבן שלה
const THIN = new Set(['line', 'arrow', 'pen', 'polyline']);
function frameR(it) { // חצי הרוחב של הסימון עצמו (כולל ראש החץ, הקצוות וסימני המדידה)
  const w = isNoStroke(it) ? 0 : it.width || 0;
  if (it.type === 'arrow') return Math.max(w / 2, Math.min(dist(it.pts[0], it.pts[1]) * 0.6, w * 5) * 0.5);
  if (it.type === 'measure') return w * 3.5;
  if (it.type === 'path' || it.type === 'area') return w * 1.2;
  return it.ls || it.le ? Math.max(w / 2, endSize(w) * 0.6) : w / 2;
}
// pad = מרווח ביחידות עמוד. מחזיר { poly } או { tube, R, closed }
export function selFrame(it, pad) {
  const R = frameR(it) + pad, p = it.pts;
  if (it.type === 'line' || it.type === 'arrow' || it.type === 'measure') {
    const [a, b] = p, l = dist(a, b) || 1, ux = (b.x - a.x) / l, uy = (b.y - a.y) / l, e = pad + (it.width || 0) / 2;
    const q = (o, s, t) => ({ x: o.x + ux * s - uy * t, y: o.y + uy * s + ux * t });
    return { poly: [q(a, -e, -R), q(b, e, -R), q(b, e, R), q(a, -e, R)] };
  }
  if (it.type === 'pen' || it.type === 'polyline') return { tube: p, R, closed: !!it.closed };
  if (it.type === 'path') return { tube: pathSample(p), R };
  if (it.type === 'area') return { tube: p, R, closed: true };
  return { poly: rotCorners(it, pad + (it.type === 'text' || it.type === 'highlight' ? 0 : (it.width || 0) / 2)) };
}
export function inFrame(fr, p) {
  if (fr.poly) return inPoly(p, fr.poly);
  const q = fr.tube;
  if (fr.closed && q.length > 2 && inPoly(p, q)) return true;
  for (let i = 1; i < q.length + (fr.closed ? 1 : 0); i++) if (distSeg(p, q[i - 1], q[i % q.length]) <= fr.R) return true;
  return false;
}
let frameNo = 0;
// ציור המסגרת. fill = השטח תופס את הסימון (גוון קל)
export function frameEls(fr, sc, { grab = false, color = '#1d4e89' } = {}) {
  const lw = 1.5 / sc, tint = grab ? 0.07 : 0;
  if (fr.poly) return [svg('polygon', { points: fr.poly.map((q) => `${q.x},${q.y}`).join(' '), fill: color, 'fill-opacity': tint, stroke: color, 'stroke-width': lw, 'stroke-dasharray': `${5 / sc} ${4 / sc}`, 'data-frame': 1 })];
  const d = 'M' + fr.tube.map((q) => `${q.x} ${q.y}`).join(' L') + (fr.closed ? ' Z' : ''), id = 'selm' + (++frameNo), b = bbox(fr.tube), m = fr.R * 2;
  const box = { x: b.x0 - m, y: b.y0 - m, width: b.x1 - b.x0 + 2 * m, height: b.y1 - b.y0 + 2 * m };
  const band = (w, c, o = 1) => svg('path', { d, stroke: c, 'stroke-width': w, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', fill: fr.closed ? c : 'none', opacity: o });
  const mask = svg('mask', { id, maskUnits: 'userSpaceOnUse', ...box }, svg('rect', { ...box, fill: '#fff' }), band(Math.max(0, fr.R * 2 - lw * 2), '#000'));
  const line = band(fr.R * 2, color, 0.75); line.setAttribute('mask', `url(#${id})`); line.setAttribute('data-frame', 1);
  return [mask, line, ...(tint ? [band(fr.R * 2, color, tint)] : [])];
}

// ---------- קצוות לקו (חץ, עיגול, ריבוע…) כמו ב-Foxit ----------
// it.ls = קצה בהתחלה, it.le = קצה בסוף. ריק = בלי.
export const ENDS = ['', 'arrow', 'arrowc', 'circle', 'square', 'diamond', 'bar', 'slash'];
export const END_TYPES = new Set(['line', 'polyline', 'pen']);
export const canEnds = (it) => !!it && END_TYPES.has(it.type) && !(it.type === 'polyline' && it.closed);
export const endSize = (w) => Math.max(w * 5, 1e-6);
// tip + כיוון החוצה (u) של קצה המסלול; L = כמה להתרחק לאחור כדי לקבוע כיוון יציב (בעט – בגלל רעד היד)
function endDir(pts, atEnd, L) {
  const n = pts.length, tip = atEnd ? pts[n - 1] : pts[0];
  let from = null;
  for (let k = 1; k < n; k++) { const q = atEnd ? pts[n - 1 - k] : pts[k]; if (dist(q, tip) > 1e-9) from = q; if (from && dist(q, tip) >= L) break; }
  if (!from) return null;
  const d = dist(from, tip);
  return { tip, ux: (tip.x - from.x) / d, uy: (tip.y - from.y) / d };
}
// קיצור הקו בקצה (כדי שקצה הקו לא יבלוט מתוך חץ מלא)
function trimTail(p, t) {
  let acc = 0;
  for (let i = p.length - 1; i > 0; i--) {
    const a = p[i - 1], b = p[i], l = dist(a, b);
    if (acc + l >= t) { const r = (t - acc) / (l || 1); return [...p.slice(0, i), { x: b.x + (a.x - b.x) * r, y: b.y + (a.y - b.y) * r }]; }
    acc += l;
  }
  return [p[0], p[0]];
}
export function endMarkerEls(kind, e, s, col, w, op = 1) {
  const { tip, ux, uy } = e, nx = -uy, ny = ux;
  const P = (a, b) => `${+(tip.x + ux * a + nx * b).toFixed(4)},${+(tip.y + uy * a + ny * b).toFixed(4)}`;
  const xy = (a, b) => ({ x: tip.x + ux * a + nx * b, y: tip.y + uy * a + ny * b });
  const st = { stroke: col, 'stroke-width': w, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-opacity': op };
  const fl = { fill: col, 'fill-opacity': op, stroke: col, 'stroke-width': w * 0.3, 'stroke-linejoin': 'round', 'stroke-opacity': op };
  const ln = (a, b) => svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...st });
  switch (kind) {
    case 'arrow': return [svg('polyline', { points: `${P(-s, s * 0.5)} ${P(0, 0)} ${P(-s, -s * 0.5)}`, ...st })];
    case 'arrowc': return [svg('polygon', { points: `${P(0, 0)} ${P(-s, s * 0.5)} ${P(-s, -s * 0.5)}`, ...fl })];
    case 'circle': return [svg('circle', { cx: tip.x, cy: tip.y, r: s * 0.36, ...fl })];
    case 'square': { const k = s * 0.34; return [svg('polygon', { points: `${P(k, k)} ${P(k, -k)} ${P(-k, -k)} ${P(-k, k)}`, ...fl })]; }
    case 'diamond': return [svg('polygon', { points: `${P(s * 0.5, 0)} ${P(0, s * 0.34)} ${P(-s * 0.5, 0)} ${P(0, -s * 0.34)}`, ...fl })];
    case 'bar': return [ln(xy(0, s * 0.6), xy(0, -s * 0.6))];
    case 'slash': return [ln(xy(s * 0.35, s * 0.6), xy(-s * 0.35, -s * 0.6))];
    default: return [];
  }
}
// מחזיר { pts: נקודות הקו אחרי קיצור, els: צורות הקצוות }
function withEnds(it, pts, col, w, op) {
  if (!(it.ls || it.le) || pts.length < 2 || col === 'none') return { pts, els: [] };
  let total = 0; for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1], pts[i]);
  const s = Math.min(endSize(w), total * 0.45), L = it.type === 'pen' ? s * 1.2 : 0;
  const els = []; let out = pts;
  const e0 = it.ls ? endDir(pts, false, L) : null, e1 = it.le ? endDir(pts, true, L) : null;
  if (e1) { els.push(...endMarkerEls(it.le, e1, s, col, w, op)); if (it.le === 'arrowc') out = trimTail(out, s * 0.8); }
  if (e0) { els.push(...endMarkerEls(it.ls, e0, s, col, w, op)); if (it.ls === 'arrowc') out = trimTail(out.slice().reverse(), s * 0.8).reverse(); }
  return { pts: out, els };
}

// ---------- מידות ----------
export const PAPER = [['A0', 841, 1189], ['A1', 594, 841], ['A2', 420, 594], ['A3', 297, 420], ['A4', 210, 297]];
export function paperName(wPt, hPt) {
  const w = (wPt * 25.4) / 72, h = (hPt * 25.4) / 72;
  const [s, l] = w < h ? [w, h] : [h, w];
  for (const [n, a, b] of PAPER) if (Math.abs(s - a) < 4 && Math.abs(l - b) < 4) return n;
  return null;
}
// מטרים אמיתיים ליחידת עמוד אחת, עבור סקאלה 1:N (בהנחה שה-PDF בגודל הדף המקורי)
export const mpuFromRatio = (n) => (n * 0.0254) / 72;

export function fmtLen(m, unit) {
  if (unit === 'mm') return tr('{0} מ״מ', Math.round(m * 1000).toLocaleString(LOCALE));
  if (unit === 'cm') return tr('{0} ס״מ', (m * 100).toLocaleString(LOCALE, { maximumFractionDigits: 1 }));
  return tr('{0} מ׳', m.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
}
export function fmtArea(m2, unit) {
  if (unit === 'mm') return tr('{0} מ״מ²', Math.round(m2 * 1e6).toLocaleString(LOCALE));
  if (unit === 'cm') return tr('{0} ס״מ²', Math.round(m2 * 1e4).toLocaleString(LOCALE));
  return tr('{0} מ״ר', m2.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
}
export function measureText(it, cal, unit) {
  if (!cal || !cal.mpu) return tr('נדרש כיול');
  if (it.type === 'area') return fmtArea(polyArea(it.pts) * cal.mpu * cal.mpu, unit);
  if (it.type === 'polyline') return fmtLen(pathLength(it.pts, it.closed) * cal.mpu, unit);
  if (it.type === 'path') return fmtLen(pathLen(it.pts) * cal.mpu, unit);
  if (it.type === 'circle') return '\u2300 ' + fmtLen(2 * dist(it.pts[0], it.pts[1]) * cal.mpu, unit); // ⌀ קוטר
  return fmtLen(dist(it.pts[0], it.pts[1]) * cal.mpu, unit);
}
// מעגל: שורה שנייה עם ההיקף והשטח
export function circleSub(it, cal, unit) {
  if (!cal || !cal.mpu) return '';
  const r = dist(it.pts[0], it.pts[1]) * cal.mpu;
  return tr('היקף {0} · שטח {1}', fmtLen(2 * Math.PI * r, unit), fmtArea(Math.PI * r * r, unit));
}

export function measureLabel(it, cal, unit) { const v = measureText(it, cal, unit); return it.title ? it.title + ': ' + v : v; }

// ---------- טקסט ----------
// כיוון לפי התו ה"חזק" הראשון (כמו dir=auto): שורה שמתחילה באנגלית נשארת LTR גם אם יש בה מילה בעברית, והסוגריים נשארים במקומם
export const isRTL = (s) => { const m = /[A-Za-z\u00C0-\u024F\u0590-\u05FF\u0600-\u06FF]/.exec(s || ''); return !!m && /[\u0590-\u05FF\u0600-\u06FF]/.test(m[0]); };
// עיצוב חלקי בתוך טקסט (מודגש/נטוי/קו תחתון/קו חוצה): it.fm = מחרוזת הקסה, תו לכל תו בטקסט. ביטים: 1 מודגש, 2 נטוי, 4 קו תחתון, 8 קו חוצה
export const FM = { bold: 1, italic: 2, underline: 4, strike: 8 };
export const fmAt = (it, i) => (it.fm ? parseInt(it.fm[i], 16) || 0 : 0);
export function setFm(it, fm) { if (fm && /[1-9a-f]/.test(fm)) it.fm = fm; else delete it.fm; }
export function setAllFm(it, bit, on) {
  const t = String(it.text || ''); let out = '';
  for (let i = 0; i < t.length; i++) { const c = fmAt(it, i); out += (on ? c | bit : c & ~bit).toString(16); }
  setFm(it, out);
}
export function allFm(it, bit) {
  const t = String(it.text || ''); let n = 0;
  for (let i = 0; i < t.length; i++) { if (t[i] === '\n') continue; n++; if (!(fmAt(it, i) & bit)) return false; }
  return n > 0;
}
// עריכת הטקסט בשדה רגיל: מעדכנים את העיצוב החלקי כך שיישאר צמוד לאותיות (הוספה יורשת את העיצוב של התו שלפניה)
export function remask(it, nt) {
  const old = String(it.text || ''), fm = it.fm; it.text = nt;
  if (it.pf) { // רשימות ויישור לפי שורה: מוסיפים/מסירים שורות באותו מקום שבו הטקסט השתנה
    const oc = old.split('\n').length, nc = nt.split('\n').length;
    if (oc !== nc) {
      let q = 0; while (q < old.length && q < nt.length && old[q] === nt[q]) q++;
      const at = nt.slice(0, q).split('\n').length - 1, arr = pfList(it, oc);
      if (nc > oc) arr.splice(at + 1, 0, ...Array(nc - oc).fill(arr[at] || { l: '', a: '' })); else arr.splice(at + 1, oc - nc);
      pfStore(it, arr);
    }
  }
  if (!fm) return;
  let pre = 0; while (pre < old.length && pre < nt.length && old[pre] === nt[pre]) pre++;
  let suf = 0; while (suf < old.length - pre && suf < nt.length - pre && old[old.length - 1 - suf] === nt[nt.length - 1 - suf]) suf++;
  const mid = nt.length - pre - suf, fill = pre > 0 ? fm[pre - 1] : (fm[pre] || '0');
  setFm(it, fm.slice(0, pre) + fill.repeat(Math.max(0, mid)) + fm.slice(old.length - suf));
}
// פסקאות: it.pf = מערך של מחרוזות בנות 2 תווים לכל שורה (רשימה: b נקודות / n מספרים, יישור: l שמאל / c מרכז / r ימין; '-' = ברירת מחדל)
export const pfList = (it, n) => Array.from({ length: n }, (_, i) => { const x = it.pf && it.pf[i]; return { l: x && x[0] !== '-' ? x[0] : '', a: x && x[1] !== '-' ? x[1] : '' }; });
export function pfStore(it, arr) { const o = arr.map((x) => (x.l || '-') + (x.a || '-')); if (o.some((x) => x !== '--')) it.pf = o; else delete it.pf; }
export const LIST_INDENT = 1.2; // הזחת שורות ברשימה (ביחידות גודל גופן), כמו בוורד
export const lineCount = (it) => String(it.text || '').split('\n').length;
// התחילית של כל שורה ברשימה ("• " או "1. "), מספור רץ ברצף שורות ממוספרות
export function linePrefixes(it) {
  const arr = pfList(it, lineCount(it)); let k = 0;
  return arr.map((x) => { if (x.l === 'n') { k++; return k + '. '; } k = 0; return x.l === 'b' ? '\u2022 ' : ''; });
}
const decoOf = (m) => [m & 4 ? 'underline' : '', m & 8 ? 'line-through' : ''].join(' ').trim() || 'none';
// רוחב אמיתי של שורה (מדידת גופן), ביחידות גודל גופן
const TXT_FONT = 'system-ui, Arial, sans-serif';
let mctx = null; const wCache = new Map();
function runW(s, m) {
  const k = (m & 3) + s;
  let v = wCache.get(k);
  if (v === undefined) {
    if (!mctx) mctx = document.createElement('canvas').getContext('2d');
    mctx.font = `${m & 2 ? 'italic ' : ''}${m & 1 ? 700 : 400} 100px ${TXT_FONT}`;
    v = mctx.measureText(s).width / 100;
    if (wCache.size > 800) wCache.clear();
    wCache.set(k, v);
  }
  return v;
}
// פריסת השורות: לכל שורה כיוון, נקודת עיגון ותחום אמיתי. it.mb = הפריט נוצר/נערך עם מידות אמיתיות.
// טקסטים ישנים עוגנו לפי רוחב משוער, ולכן העוגן שלהם נשאר (כדי שלא יזוזו על התוכנית) ורק המסגרת והרקע צמודים לטקסט
export function textLines(it) {
  const lines = String(it.text || '').split('\n'), fs = it.fontSize, X = it.pts[0].x;
  const pre = it.pf ? linePrefixes(it) : null, pfl = it.pf ? pfList(it, lines.length) : null;
  let off = 0, est = 1, act = 0, prevRtl = null;
  const out = lines.map((ln, i) => {
    const p = pre ? pre[i] : '', ind = p ? LIST_INDENT : 0;
    let w = p ? runW(p, 0) : 0, e = p.length * 0.58 + ind;
    for (let j = 0; j < ln.length;) { const m = fmAt(it, off + j); let k = j + 1; while (k < ln.length && fmAt(it, off + k) === m) k++; w += runW(ln.slice(j, k), m); e += (k - j) * (0.58 + (m & 1 ? 0.07 : 0)); j = k; }
    const rtl = /[A-Za-z\u00C0-\u024F\u0590-\u05FF\u0600-\u06FF]/.test(ln) ? isRTL(ln) : (prevRtl == null ? isRTL(ln) : prevRtl); // שורה ריקה/ללא אותיות יורשת את הכיוון של השורה שמעליה
    prevRtl = rtl;
    const o = { ln, off, pre: p, ind, w, rtl, al: pfl ? pfl[i].a : '' };
    off += ln.length + 1; est = Math.max(est, e); act = Math.max(act, w + ind);
    return o;
  });
  const W = (it.mb ? Math.max(act, 0.6) : est) * fs, X1 = X + W;
  let x0 = Infinity, x1 = -Infinity;
  for (const o of out) {
    const right = o.al ? o.al === 'r' : o.rtl, w = o.w * fs;
    if (o.al === 'c') { o.x = (X + X1) / 2; o.anchor = 'middle'; o.x0 = o.x - w / 2; }
    else { o.x = right ? X1 - o.ind * fs : X + o.ind * fs; o.anchor = right === o.rtl ? 'start' : 'end'; o.x0 = right ? o.x - w : o.x; }
    if (o.ln || o.pre) { x0 = Math.min(x0, o.x0 - (right ? 0 : o.ind * fs)); x1 = Math.max(x1, o.x0 + w + (right ? o.ind * fs : 0)); }
  }
  if (!(x1 > x0)) { x0 = X; x1 = X + 0.6 * fs; }
  return { lines: out, x0, x1, y0: it.pts[0].y, y1: it.pts[0].y + lines.length * fs * 1.25 };
}
export function textBox(it) { const { x0, y0, x1, y1 } = textLines(it); return { x0, y0, x1, y1 }; }
// מעבר של טקסט ישן למידות אמיתיות (כשעורכים אותו), בלי שיזוז על התוכנית
export function textExact(it) {
  if (it.mb) return;
  const R = itemRot(it), o = it.pts[0], q = { x: textBox(it).x0, y: o.y };
  it.pts = [r2(R ? rotPt(q, o, R) : q)]; it.mb = 1;
}
function label(text, x, y, fs, { anchor = 'middle', fill = '#111', rtl = false } = {}) {
  const t = svg('text', {
    x, y, 'font-size': fs, 'text-anchor': anchor, fill, 'font-family': 'system-ui, Arial, sans-serif', 'font-weight': 600,
    stroke: '#fff', 'stroke-width': fs * 0.22, 'paint-order': 'stroke', 'stroke-linejoin': 'round', direction: rtl ? 'rtl' : 'ltr',
  });
  t.textContent = text;
  return t;
}

// חריג (exceptions.js): מלבן מקווקו (קו, מילוי ושקיפות לפי העיצוב של הפריט) + תווית (אפשר להסתיר, גודל וצבע לבחירה; ברירת מחדל: צבע הסטטוס)
function drawExc(g, it, r, w) {
  const col = isNoStroke(it) ? 'none' : it.color, e = it.exc || {}, op = it.op == null ? 1 : it.op;
  const fill = it.fill === undefined ? (col === 'none' ? '#d50000' : col) : hasFill(it) ? it.fill : 'none'; // פריט ישן (בלי fill): גוון קל בצבע הקו
  const fOp = it.fill === undefined ? 0.07 : it.fillOp == null ? 0.3 : it.fillOp;
  g.append(svg('rect', { x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0, fill, 'fill-opacity': fOp, stroke: col, 'stroke-width': col === 'none' ? 0 : w, 'stroke-opacity': op, 'stroke-dasharray': `${w * 4} ${w * 2.2}`, 'stroke-linejoin': 'round' }));
  if (it.lbl === false) return;
  const fs = it.fontSize || w * 6;
  const t0 = String(e.title || '').trim();
  const txt = '#' + (e.no || '?') + (t0 ? ' ' + (t0.length > 30 ? t0.slice(0, 30) + '…' : t0) : '');
  const tw = fs * 0.58 * txt.length + fs * 0.8, th = fs * 1.45;
  const y = r.y0 - th - w * 0.5 < 0 ? r.y1 + w * 0.5 : r.y0 - th - w * 0.5;
  g.append(svg('rect', { x: r.x0 - w * 0.5, y, width: tw, height: th, rx: fs * 0.25, fill: it.lcolor || excStColor(e.status), opacity: 0.95 * op }));
  const t = svg('text', { x: r.x0 - w * 0.5 + fs * 0.4, y: y + th * 0.72, 'font-size': fs, fill: '#fff', 'fill-opacity': op, 'font-weight': 700, 'font-family': 'system-ui, Arial, sans-serif', direction: 'ltr', 'unicode-bidi': 'plaintext' });
  t.textContent = txt;
  g.append(t);
}

// cx: { cal, unit, planName(target) }
// שדות עיצוב (כולם אופציונליים, כדי לשמור תאימות לפריטים ישנים):
//   color – צבע קו (או 'none' ללא קו) · width – עובי · op – שקיפות קו/טקסט (0..1)
//   fill – צבע מילוי (null = ללא) · fillOp – שקיפות מילוי (0..1)
export const isNoStroke = (it) => !it.color || it.color === 'none';
export const hasFill = (it) => !!it.fill && it.fill !== 'none';

export function drawItem(it, cx) {
  const g = svg('g', { 'data-id': it.id });
  const col = isNoStroke(it) ? 'none' : it.color, w = it.width, p = it.pts;
  const a = p[0], b = p[1];
  const op0 = it.op == null ? 1 : it.op;
  // סימון שמורכב מכמה צורות (חץ, קו עם קצוות, מדידה): השקיפות חלה על כולו יחד, כדי שלא יראו חפיפה בין הקו למשולש
  const mOp = (isMeas(it.type) || it.type === 'link' || it.type === 'arrow' || !!(it.ls || it.le)) && op0 < 1;
  const op = mOp ? 1 : op0;
  const stroke = { stroke: col, 'stroke-width': col === 'none' ? 0 : w, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-opacity': op };
  const fillAttrs = hasFill(it) ? { fill: it.fill, 'fill-opacity': it.fillOp == null ? 0.3 : it.fillOp } : {};
  switch (it.type) {
    case 'line': {
      const E = withEnds(it, [a, b], col, w, stroke['stroke-opacity']), q0 = E.pts[0], q1 = E.pts[E.pts.length - 1];
      g.append(svg('line', { x1: q0.x, y1: q0.y, x2: q1.x, y2: q1.y, ...stroke }), ...E.els);
      break;
    }
    case 'arrow': {
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
      const hl = Math.min(len * 0.6, w * 5), hw = hl * 0.5;
      const bx = b.x - ux * hl, by = b.y - uy * hl;
      g.append(svg('line', { x1: a.x, y1: a.y, x2: bx + ux * hl * 0.2, y2: by + uy * hl * 0.2, ...stroke, 'stroke-linecap': 'butt' }), ...(col === 'none' ? [] : [svg('circle', { cx: a.x, cy: a.y, r: w / 2, fill: col })]));
      g.append(svg('polygon', { points: `${b.x},${b.y} ${bx - uy * hw},${by + ux * hw} ${bx + uy * hw},${by - ux * hw}`, fill: col, 'fill-opacity': op, stroke: col, 'stroke-width': w * 0.3, 'stroke-linejoin': 'round', 'stroke-opacity': op }));
      break;
    }
    case 'rect': {
      const r = bbox([a, b]);
      if (it.exc) { drawExc(g, it, r, w); break; } // חריג: מלבן מקווקו + תווית עם מספר וכותרת
      g.append(svg('rect', { x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0, ...stroke, ...fillAttrs }));
      break;
    }
    case 'ellipse': {
      const r = bbox([a, b]);
      g.append(svg('ellipse', { cx: (r.x0 + r.x1) / 2, cy: (r.y0 + r.y1) / 2, rx: (r.x1 - r.x0) / 2, ry: (r.y1 - r.y0) / 2, ...stroke, ...fillAttrs }));
      break;
    }
    case 'highlight': {
      const r = bbox([a, b]);
      g.append(svg('rect', { x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0, fill: it.color, 'fill-opacity': it.fillOp == null ? 0.35 : it.fillOp, stroke: 'none' }));
      break;
    }
    case 'pen': {
      const E = withEnds(it, p, col, w, stroke['stroke-opacity']);
      g.append(svg('path', { d: 'M' + E.pts.map((q) => `${q.x} ${q.y}`).join(' L'), ...stroke }), ...E.els);
      break;
    }
    case 'polyline': {
      const E = it.closed ? { pts: p, els: [] } : withEnds(it, p, col, w, stroke['stroke-opacity']);
      const d = 'M' + E.pts.map((q) => `${q.x} ${q.y}`).join(' L') + (it.closed && p.length > 2 ? ' Z' : '');
      g.append(svg('path', { d, ...stroke, ...(it.closed ? fillAttrs : {}) }), ...E.els);
      if (it.showLen && p.length >= 2) {
        const mid = p[Math.floor((p.length - 1) / 2)], nxt = p[Math.floor((p.length - 1) / 2) + 1] || mid;
        const fs = it.fontSize || it.width * 4;
        const lb = label(measureLabel(it, cx.cal, cx.unit), (mid.x + nxt.x) / 2, (mid.y + nxt.y) / 2 - fs * 0.5, fs, { fill: cx.cal ? (it.tcolor || '#111') : '#b71c1c' });
        if (op < 1) lb.setAttribute('opacity', op); // הכיתוב של קו נקודות עם אורך נעלם/מופיע יחד עם הקו
        g.append(lb);
      }
      break;
    }
    case 'text': {
      // כל שורה נבנית בנפרד עם הכיוון שלה (שורה בעברית מיושרת לימין התיבה, שורה באנגלית לשמאלה)
      const bx = textLines(it);
      if (it.bg) { // רקע לטקסט (כמו סימון צבע ברקע במעבד תמלילים)
        const pd = it.fontSize * 0.2;
        g.append(svg('rect', { x: bx.x0 - pd, y: bx.y0 - pd * 0.4, width: bx.x1 - bx.x0 + pd * 2, height: bx.y1 - bx.y0 + pd * 0.8, fill: it.bg, opacity: it.bgOp == null ? 1 : it.bgOp, rx: pd * 0.6 }));
      }
      const halo = it.halo && it.halo !== 'none' ? { stroke: it.halo, 'stroke-width': it.fontSize * (it.haloW == null ? 0.16 : it.haloW), 'paint-order': 'stroke', 'stroke-linejoin': 'round' } : {}; // הילה סביב האותיות: רק אם נבחרה
      bx.lines.forEach(({ ln, off: lineOff, pre, x, anchor, rtl }, i) => {
        const t = svg('text', {
          x, y: a.y + it.fontSize + i * it.fontSize * 1.25, 'font-size': it.fontSize, fill: it.color || '#111', opacity: op, 'font-family': 'system-ui, Arial, sans-serif', 'font-weight': 400,
          ...halo, direction: rtl ? 'rtl' : 'ltr', 'text-anchor': anchor, 'unicode-bidi': 'plaintext',
        });
        if (it.fm && ln) { // עיצוב חלקי: קטע נפרד לכל רצף עם אותו עיצוב
          if (pre) { const tp = svg('tspan', { 'font-weight': 400 }); tp.textContent = pre; t.append(tp); }
          let j = 0;
          while (j < ln.length) {
            const m = fmAt(it, lineOff + j); let k = j + 1;
            while (k < ln.length && fmAt(it, lineOff + k) === m) k++;
            const ts = svg('tspan', { 'font-weight': m & 1 ? 700 : 400, 'font-style': m & 2 ? 'italic' : 'normal', 'text-decoration': decoOf(m) });
            ts.textContent = ln.slice(j, k); t.append(ts); j = k;
          }
        } else t.textContent = (pre + ln) || ' ';
        g.append(t);
      });
      break;
    }
    case 'measure': {
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len, tk = w * 3;
      g.append(svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...stroke }));
      [a, b].forEach((q) => g.append(svg('line', { x1: q.x - nx * tk, y1: q.y - ny * tk, x2: q.x + nx * tk, y2: q.y + ny * tk, ...stroke })));
      const txt = measureLabel(it, cx.cal, cx.unit), off = tk + it.fontSize * 0.45 + Math.abs(nx) * String(txt).length * it.fontSize * 0.28; // מרחק קבוע מהקו (לא בורח כשמגדילים)
      g.append(label(txt, (a.x + b.x) / 2 + nx * off, (a.y + b.y) / 2 + ny * off + it.fontSize * 0.35, it.fontSize, { fill: cx.cal ? (it.tcolor || '#111') : '#b71c1c' }));
      break;
    }
    case 'path': {
      g.append(svg('path', { d: pathD(p), ...stroke }));
      p.forEach((q) => g.append(q.m
        ? svg('circle', { cx: q.x, cy: q.y, r: w * 0.9, fill: '#fff', stroke: col, 'stroke-width': w * 0.5 })
        : svg('circle', { cx: q.x, cy: q.y, r: w * 1.2, fill: col })));
      const tc = cx.cal ? (it.tcolor || '#111') : '#b71c1c';
      if (it.seg && cx.cal && cx.cal.mpu) { // אורך כל קטע בנפרד
        const sfs = it.fontSize * 0.78, segs = pathSegs(p);
        if (segs.length > 1 || segs.some((s) => s.k === 'A')) for (const s of segs) {
          const mid = s.k === 'A' ? arcPoint(s.arc, 0.5) : { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
          g.append(label(fmtLen(segLen(s) * cx.cal.mpu, cx.unit), mid.x, mid.y - sfs * 0.45, sfs, { fill: tc }));
        }
      }
      const e = p[p.length - 1];
      g.append(label(measureLabel(it, cx.cal, cx.unit), e.x, e.y - it.fontSize * 0.85 - w * 1.2, it.fontSize, { fill: tc }));
      break;
    }
    case 'circle': {
      const r = dist(a, b), tc = cx.cal ? (it.tcolor || '#111') : '#b71c1c';
      g.append(svg('circle', { cx: a.x, cy: a.y, r, ...stroke, fill: col, 'fill-opacity': 0.08 }));
      g.append(svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...stroke, 'stroke-dasharray': `${w * 3} ${w * 2}` }));
      g.append(svg('circle', { cx: a.x, cy: a.y, r: w * 1.2, fill: col }));
      g.append(svg('circle', { cx: b.x, cy: b.y, r: w * 1.2, fill: col }));
      const sub = circleSub(it, cx.cal, cx.unit), top = a.y - r;
      g.append(label(measureLabel(it, cx.cal, cx.unit), a.x, top - (sub ? it.fontSize * 1.5 : it.fontSize * 0.5), it.fontSize, { fill: tc }));
      if (sub) g.append(label(sub, a.x, top - it.fontSize * 0.4, it.fontSize * 0.78, { fill: tc, rtl: isRTL(sub) }));
      break;
    }
    case 'area': {
      if (p.length >= 3) g.append(svg('polygon', { points: p.map((q) => `${q.x},${q.y}`).join(' '), fill: col, 'fill-opacity': 0.18, ...stroke }));
      else g.append(svg('polyline', { points: p.map((q) => `${q.x},${q.y}`).join(' '), ...stroke }));
      p.forEach((q) => g.append(svg('circle', { cx: q.x, cy: q.y, r: w * 1.2, fill: col })));
      if (p.length >= 3) { const bb = bbox(p); g.append(label(measureLabel(it, cx.cal, cx.unit), (bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2 + it.fontSize * 0.35, it.fontSize, { fill: cx.cal ? (it.tcolor || '#111') : '#b71c1c' })); }
      break;
    }
    case 'link': {
      const r = bbox([a, b]);
      g.append(svg('rect', { x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0, fill: col, 'fill-opacity': 0.13, stroke: col, 'stroke-width': w, 'stroke-dasharray': `${w * 3} ${w * 2}`, 'stroke-linejoin': 'round' }));
      const name = cx.planName ? cx.planName(it.target) : '';
      const lab = (it.text ? it.text : name) || tr('קישור');
      g.append(label('↗ ' + lab, r.x0 + w, r.y0 - it.fontSize * 0.3, it.fontSize, { anchor: 'start', fill: name === null ? '#b71c1c' : col, rtl: isRTL(lab) }));
      break;
    }
  }
  // nolbl: מדידה בלי כיתוב על התוכנית (הערך מופיע רק ברשימת המדידות)
  if (it.nolbl && (isMeas(it.type) || it.type === 'polyline')) g.querySelectorAll('text').forEach((t) => t.remove());
  if (mOp) g.setAttribute('opacity', op0);
  if (it.type !== 'text' && it.halo) g.querySelectorAll('text').forEach((t) => { // הילה סביב הכיתוב של מדידה: צבע לבחירה, או בלי
    if (it.halo === 'none') ['stroke', 'stroke-width', 'paint-order'].forEach((k) => t.removeAttribute(k)); else t.setAttribute('stroke', it.halo);
  });
  const R = itemRot(it);
  if (R) { const c = rotPivot(it); g.setAttribute('transform', `rotate(${R} ${c.x} ${c.y})`); }
  return g;
}

// גבולות בלי סיבוב (במערכת הצירים של הסימון)
export function rawBounds(it) {
  if (it.type === 'text') return textBox(it);
  if (it.type === 'circle') { const r = dist(it.pts[0], it.pts[1]); return { x0: it.pts[0].x - r, y0: it.pts[0].y - r, x1: it.pts[0].x + r, y1: it.pts[0].y + r }; }
  if (it.type === 'path') return bbox(pathSample(it.pts));
  return bbox(it.pts);
}
// פינות המסגרת אחרי סיבוב (pad = מרווח)
export function rotCorners(it, pad = 0) {
  const b = rawBounds(it), R = itemRot(it), c = rotPivot(it);
  const cs = [{ x: b.x0 - pad, y: b.y0 - pad }, { x: b.x1 + pad, y: b.y0 - pad }, { x: b.x1 + pad, y: b.y1 + pad }, { x: b.x0 - pad, y: b.y1 + pad }];
  return R ? cs.map((q) => rotPt(q, c, R)) : cs;
}
export function boundsOf(it) {
  return itemRot(it) ? bbox(rotCorners(it)) : rawBounds(it);
}

// ידיות עריכה. לטקסט: ידית אחת בפינה הימנית-תחתונה לשינוי גודל.
export function handlesOf(it) {
  if (it.type === 'pen') return [];
  const R = itemRot(it);
  if (it.type === 'text') { const b = textBox(it), q = R ? rotPt({ x: b.x1, y: b.y1 }, it.pts[0], R) : { x: b.x1, y: b.y1 }; return [{ x: q.x, y: q.y, idx: 0, resize: true }]; }
  if (RECT_TYPES.has(it.type)) { const c0 = rotPivot(it); return corners(it.pts).map((c, i) => ({ ...(R ? rotPt(c, c0, R) : c), idx: i })); }
  return it.pts.map((c, i) => ({ ...c, idx: i }));
}

// בדיקת פגיעה. tol ביחידות עמוד.
export function hitItem(it, p, tol) {
  { const R = itemRot(it); if (R) p = rotPt(p, rotPivot(it), -R); } // סימון מסובב: בודקים במערכת הצירים שלו
  const q = it.pts, w = isNoStroke(it) ? 0 : (it.width || 0) / 2;
  const filled = hasFill(it);
  switch (it.type) {
    case 'line': case 'arrow': case 'measure':
      return distSeg(p, q[0], q[1]) <= tol + w;
    case 'pen':
      for (let i = 1; i < q.length; i++) if (distSeg(p, q[i - 1], q[i]) <= tol + w) return true;
      return false;
    case 'polyline': {
      if (it.closed && filled && q.length >= 3 && inPoly(p, q)) return true;
      const n = it.closed ? q.length : q.length - 1;
      for (let i = 0; i < n; i++) if (distSeg(p, q[i], q[(i + 1) % q.length]) <= tol + w) return true;
      return false;
    }
    case 'rect': {
      const r = bbox(q);
      if ((filled || it.exc) && p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1) return true;
      const c = corners(q);
      for (let i = 0; i < 4; i++) if (distSeg(p, c[i], c[(i + 1) % 4]) <= tol + w) return true;
      return false;
    }
    case 'ellipse': {
      const r = bbox(q), rx = (r.x1 - r.x0) / 2 || 1e-6, ry = (r.y1 - r.y0) / 2 || 1e-6;
      const k = Math.hypot((p.x - (r.x0 + r.x1) / 2) / rx, (p.y - (r.y0 + r.y1) / 2) / ry);
      if (filled && k <= 1) return true;
      return Math.abs(k - 1) * Math.min(rx, ry) <= tol + w;
    }
    case 'highlight': case 'link': {
      const r = bbox(q);
      return p.x >= r.x0 - tol && p.x <= r.x1 + tol && p.y >= r.y0 - tol && p.y <= r.y1 + tol;
    }
    case 'text': {
      const r = textBox(it);
      return p.x >= r.x0 - tol && p.x <= r.x1 + tol && p.y >= r.y0 - tol && p.y <= r.y1 + tol;
    }
    case 'path': {
      const s = pathSample(q);
      for (let i = 1; i < s.length; i++) if (distSeg(p, s[i - 1], s[i]) <= tol + w) return true;
      return false;
    }
    case 'circle': {
      const r = dist(q[0], q[1]), dd = Math.hypot(p.x - q[0].x, p.y - q[0].y);
      return Math.abs(dd - r) <= tol + w || dd <= tol + w * 2;
    }
    case 'area': {
      if (q.length >= 3 && inPoly(p, q)) return true;
      for (let i = 0; i < q.length; i++) if (distSeg(p, q[i], q[(i + 1) % q.length]) <= tol + w) return true;
      return false;
    }
  }
  return false;
}

// סוג עיצוב לכל סוג פריט: text / hl (הדגשה) / shape (קווים וצורות) / meas (מדידות)
export const kindOf = (t) => (t === 'text' ? 'text' : t === 'highlight' ? 'hl'
  : ['pen', 'line', 'arrow', 'polyline', 'rect', 'ellipse'].includes(t) ? 'shape'
    : (isMeas(t) || t === 'arc') ? 'meas' : null);
export const canFill = (it) => it.type === 'rect' || it.type === 'ellipse' || (it.type === 'polyline' && !!it.closed);
