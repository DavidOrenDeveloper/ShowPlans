// זיהוי צורה מקו חופשי (עט) בלחיצה ארוכה, בסגנון Samsung Notes.
// כל הקואורדינטות ביחידות עמוד; scale = פיקסלים למסך ליחידה (לקביעת ספי גודל).

const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function pathLen(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += d(pts[i - 1], pts[i]);
  return l;
}

function perpDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  if (!l2) return d(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

// Ramer–Douglas–Peucker על מסלול פתוח
function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  let max = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const dd = perpDist(pts[i], pts[0], pts[pts.length - 1]);
    if (dd > max) { max = dd; idx = i; }
  }
  if (max <= eps) return [pts[0], pts[pts.length - 1]];
  const l = rdp(pts.slice(0, idx + 1), eps), r = rdp(pts.slice(idx), eps);
  return l.slice(0, -1).concat(r);
}

// פינות של מסלול סגור: מפצלים בנקודה הרחוקה ביותר מההתחלה, כדי שההתחלה לא תהיה "פינה" שרירותית
function closedCorners(pts, eps) {
  let far = 0, fd = 0;
  for (let i = 0; i < pts.length; i++) { const dd = d(pts[i], pts[0]); if (dd > fd) { fd = dd; far = i; } }
  const A = rdp(pts.slice(0, far + 1), eps), B = rdp(pts.slice(far), eps);
  let c = A.slice(0, -1).concat(B); // B נגמר בנקודת הסיום ≈ ההתחלה
  if (c.length > 2 && d(c[0], c[c.length - 1]) < eps * 2) c = c.slice(0, -1);
  return c;
}

function angleAt(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
  const dot = v1.x * v2.x + v1.y * v2.y, m = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1;
  return (Math.acos(Math.max(-1, Math.min(1, dot / m))) * 180) / Math.PI;
}

// מחזיר { type, pts, closed? } או null אם לא זוהתה צורה סגורה
export function recognize(pts, scale = 1) {
  if (pts.length < 4) return null;
  const len = pathLen(pts);
  if (len * scale < 24) return null;
  const first = pts[0], last = pts[pts.length - 1];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const diag = Math.hypot(x1 - x0, y1 - y0) || 1;
  const closed = d(first, last) < Math.max(0.2 * len, 0.12 * diag) && len > 1.6 * diag * 0.9 && (x1 - x0) > 0 && (y1 - y0) > 0;

  if (!closed) return openStroke(pts, scale, len, diag);

  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
  // התאמה לאליפסה: ממוצע |k-1| קטן
  let sum = 0;
  for (const p of pts) sum += Math.abs(Math.hypot((p.x - cx) / rx, (p.y - cy) / ry) - 1);
  const ellErr = sum / pts.length;
  if (ellErr < 0.1) return { type: 'ellipse', pts: [{ x: x0, y: y0 }, { x: x1, y: y1 }] };

  const eps = Math.max(0.045 * diag, 6 / scale);
  const corners = closedCorners(pts, eps);
  const n = corners.length;
  if (n === 4) {
    const angs = [0, 1, 2, 3].map((i) => angleAt(corners[(i + 3) % 4], corners[i], corners[(i + 1) % 4]));
    const rightish = angs.every((a) => Math.abs(a - 90) < 22);
    if (rightish) {
      // ישר-צירים? כל הצלעות קרובות לאופקי/אנכי
      const axis = corners.every((c, i) => {
        const nx = corners[(i + 1) % 4];
        const ang = Math.abs((Math.atan2(nx.y - c.y, nx.x - c.x) * 180) / Math.PI) % 90;
        return ang < 14 || ang > 76;
      });
      if (axis) return { type: 'rect', pts: [{ x: x0, y: y0 }, { x: x1, y: y1 }] };
    }
    return { type: 'polyline', pts: corners, closed: true };
  }
  if (n >= 3 && n <= 8) return { type: 'polyline', pts: corners, closed: true };
  return null;
}

// ---------- קו פתוח: קו ישר אחד, או מסלול של כמה קטעים ישרים (הולכים ישר, פונים, שוב ישר…) ----------
// RDP שמחזיר אינדקסים (כדי להתאים אחר כך קו ישר לכל קטע לפי כל הנקודות שלו)
function rdpIdx(pts, i0, i1, eps, out) {
  let max = 0, idx = -1;
  for (let i = i0 + 1; i < i1; i++) { const dd = perpDist(pts[i], pts[i0], pts[i1]); if (dd > max) { max = dd; idx = i; } }
  if (idx < 0 || max <= eps) { out.push(i1); return; }
  rdpIdx(pts, i0, idx, eps, out); rdpIdx(pts, idx, i1, eps, out);
}
// קו ישר שעובר הכי קרוב לכל הנקודות (Total Least Squares): נקודה + כיוון
function fitLine(pts) {
  const n = pts.length; let mx = 0, my = 0;
  for (const p of pts) { mx += p.x; my += p.y; } mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: { x: mx, y: my }, d: { x: Math.cos(th), y: Math.sin(th) } };
}
function intersect(A, B) {
  const den = A.d.x * B.d.y - A.d.y * B.d.x;
  if (Math.abs(den) < 0.12) return null; // כמעט מקבילים
  const t = ((B.p.x - A.p.x) * B.d.y - (B.p.y - A.p.y) * B.d.x) / den;
  return { x: A.p.x + A.d.x * t, y: A.p.y + A.d.y * t };
}
const project = (L, q) => { const t = (q.x - L.p.x) * L.d.x + (q.y - L.p.y) * L.d.y; return { x: L.p.x + L.d.x * t, y: L.p.y + L.d.y * t }; };

export function openStroke(pts, scale, len, diag) {
  const first = pts[0], last = pts[pts.length - 1];
  const eps = Math.max(0.035 * diag, 7 / scale); // רעד היד קטן מזה ונבלע
  const idx = [0]; rdpIdx(pts, 0, pts.length - 1, eps, idx);
  // מאחדים פינות "רכות" (כמעט קו ישר) ומסירים קטעים זעירים (וו בהרמת האצבע / בתחילת הציור)
  const minSeg = Math.max(14 / scale, 0.05 * len);
  let changed = true;
  while (changed && idx.length > 2) {
    changed = false;
    for (let k = 1; k < idx.length - 1; k++) {
      if (angleAt(pts[idx[k - 1]], pts[idx[k]], pts[idx[k + 1]]) > 158) { idx.splice(k, 1); changed = true; break; }
    }
    if (!changed && idx.length > 2 && d(pts[idx[0]], pts[idx[1]]) < minSeg) { idx.splice(1, 1); changed = true; }
    if (!changed && idx.length > 2 && d(pts[idx[idx.length - 2]], pts[idx[idx.length - 1]]) < minSeg) { idx.splice(idx.length - 2, 1); changed = true; }
  }
  if (idx.length <= 2) return { type: 'line', pts: [first, last] }; // קו אחד: מהנקודה הראשונה עד האחרונה
  // קו ישר לכל קטע (לפי כל הנקודות שלו, בלי הקצוות הקרובים לפינה), והפינות = החיתוך בין הקווים
  const lines = [];
  for (let k = 0; k < idx.length - 1; k++) {
    const a = idx[k], b = idx[k + 1], m = Math.max(0, Math.floor((b - a) * 0.15));
    const seg = pts.slice(a + m, b - m + 1);
    lines.push(seg.length >= 2 ? fitLine(seg) : fitLine([pts[a], pts[b]]));
  }
  const out = [project(lines[0], first)];
  for (let k = 0; k < lines.length - 1; k++) {
    const x = intersect(lines[k], lines[k + 1]), c = pts[idx[k + 1]];
    out.push(x && d(x, c) < eps * 4 ? x : c);
  }
  out.push(project(lines[lines.length - 1], last));
  return { type: 'polyline', pts: out };
}

// הצמדת זווית לכפולות של 45° אם קרוב (למשיכת קו ישר)
export function snapAngle(a, b, tolDeg = 5) {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  if (!len) return b;
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const nearest = Math.round(ang / 45) * 45;
  if (Math.abs(ang - nearest) > tolDeg) return b;
  const r = (nearest * Math.PI) / 180;
  return { x: a.x + Math.cos(r) * len, y: a.y + Math.sin(r) * len };
}
