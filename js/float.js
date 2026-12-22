// חלוניות צפות: גרירה למקום אחר על המסך, ושינוי גודל מהפינה. המיקום והגודל נשמרים במכשיר לכל חלונית בנפרד (prefs.float[key]).
// לחיצה כפולה על הידית מחזירה למקום ולגודל הרגילים.
import { t as tr } from './i18n.js';
import { h } from './util.js';
import { prefs, savePrefs } from './prefs.js';

const BUSY = 'button, input, select, textarea, a, label'; // לחיצה על פקדים בתוך הידית היא לא גרירה
const clampN = (v, a, b) => Math.max(a, Math.min(Math.max(a, b), v));
export const grip = () => h('span', { class: 'fl-grip', title: tr('גררו כדי להזיז. לחיצה כפולה מחזירה למקום'), 'aria-hidden': 'true' });

// handle = סלקטור של אזור הגרירה בתוך el (גם אם התוכן מתחלף). resize = אפשר לשנות גודל מהפינה. onSize(w) נקרא כשהרוחב משתנה
export function makeFloat(el, { key, handle, resize = false, minW = 200, minH = 110, onSize } = {}) {
  const st = () => (prefs.float || {})[key];
  const save = (o) => { prefs.float = { ...(prefs.float || {}), [key]: { ...(st() || {}), ...o } }; };
  const par = () => el.offsetParent || el.parentElement;
  const place = () => {
    const s = st(), p = par();
    el.classList.toggle('floated', !!s);
    if (!s) { for (const k of ['left', 'top', 'width', 'height', 'maxHeight']) el.style[k] = ''; onSize?.(null); return; }
    if (!p || !p.clientWidth || !el.isConnected) return;
    const W = p.clientWidth, H = p.clientHeight;
    if (s.w) el.style.width = clampN(s.w, minW, W - 8) + 'px';
    if (s.h) el.style.height = clampN(s.h, minH, H - 8) + 'px';
    onSize?.(s.w ? el.offsetWidth : null);
    // הידית תמיד נשארת בתוך המסך, גם אחרי סיבוב הטלפון או הקטנת החלון
    const x = clampN(s.x ?? 8, 4, W - el.offsetWidth - 4), y = clampN(s.y ?? 8, 4, H - Math.min(el.offsetHeight, 60) - 4);
    el.style.left = x + 'px'; el.style.top = y + 'px';
    el.style.maxHeight = resize ? Math.max(minH, H - y - 4) + 'px' : '';
  };
  el._place = place;
  const pos = () => { const r = el.getBoundingClientRect(), p = par().getBoundingClientRect(); return { x: r.left - p.left, y: r.top - p.top, w: r.width, h: r.height }; };
  let g = null, lastTap = 0;
  el.addEventListener('mousedown', (e) => { if (e.target.closest(handle) && !e.target.closest(BUSY)) e.preventDefault(); }); // לא גונב את המיקוד מעורך הטקסט
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const size = resize && e.target.closest('.fl-size');
    if (!size && (!e.target.closest(handle) || e.target.closest(BUSY))) return;
    e.stopPropagation();
    g = { id: e.pointerId, size: !!size, x: e.clientX, y: e.clientY, p: pos(), moved: false };
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  el.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.moved && Math.hypot(dx, dy) < 4) return;
    g.moved = true; e.preventDefault();
    const o = { x: g.p.x, y: g.p.y };
    if (g.size) { o.w = Math.max(minW, g.p.w + dx); o.h = Math.max(minH, g.p.h + dy); }
    else { o.x += dx; o.y += dy; if (resize && !(st() || {}).w) o.w = Math.min(g.p.w, 330); }
    save(o); place();
  });
  const end = (e) => {
    if (!g || e.pointerId !== g.id) return;
    const s = g; g = null;
    if (s.moved) { const q = pos(); save({ x: q.x, y: q.y }); savePrefs(); lastTap = 0; return; }
    const now = performance.now();
    if (now - lastTap < 400) { lastTap = 0; if (st()) { const f = { ...prefs.float }; delete f[key]; prefs.float = f; savePrefs(); place(); } } else lastTap = now;
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  if (resize) el.append(h('span', { class: 'fl-size', title: tr('גררו כדי לשנות גודל'), 'aria-hidden': 'true' }));
  if (el.isConnected) place();
  return place;
}

// חלון (מודאלי): גרירה מהכותרת, עד שנסגר
export function dragModal(box, head) {
  let g = null, tx = 0, ty = 0;
  head.classList.add('fl-head');
  head.addEventListener('pointerdown', (e) => {
    if (e.button || e.target.closest(BUSY)) return;
    const r = box.getBoundingClientRect();
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, tx, ty, r };
    try { head.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  head.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = clampN(e.clientX - g.x, 80 - g.r.right, innerWidth - 80 - g.r.left), dy = clampN(e.clientY - g.y, -g.r.top, innerHeight - 50 - g.r.top);
    tx = g.tx + dx; ty = g.ty + dy;
    box.style.transform = `translate(${tx}px,${ty}px)`;
  });
  const end = (e) => { if (g && e.pointerId === g.id) g = null; };
  head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
}
