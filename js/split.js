// תצוגה מפוצלת: 2–3 תוכניות פתוחות במקביל, כל אחת צופה עצמאי לגמרי (הזזה, זום, עמוד, חיפוש, גרסה, סימונים).
// הסרגל התחתון (כלי סימון ומאפייני העיצוב) משותף: הוא תמיד שייך לתצוגה הפעילה (המסומנת בכתום), כדי להשאיר מקום לתוכניות.
// גודל כל תצוגה ניתן לשינוי: גרירת הפס שבין התצוגות (עם "הצמדה" לחצי / שליש / רבע), תפריט "הגדל / הקטן תצוגה זו",
// או "חלוקת גודל…" עם חלוקות מוכנות. החלוקה נשמרת לפי מספר התצוגות (2 או 3) ומשוחזרת בפעם הבאה.
// הקובץ לא מייבא את viewer.js (כדי להימנע ממעגל ייבוא): מחלקת ה-Viewer מועברת אליו בעת היצירה.
import { t as tr } from './i18n.js';
import { pushLayer } from './backstack.js';
import * as UI from './ui.js';
import { h } from './util.js';

export const MAX_PANES = 3;
const DIR_KEY = 'plans.splitDir';
const SIZE_KEY = 'plans.splitSizes';
const MIN_F = 0.12; // גודל מינימלי לתצוגה (חלק מהשטח)
const STEP_F = 1 / 12; // צעד ב"הגדל / הקטן תצוגה זו"
const SNAPS = [1 / 4, 1 / 3, 1 / 2, 2 / 3, 3 / 4]; // נקודות הצמדה בגרירה (חלק מכל השטח)
const SNAP_D = 0.015;
const PRESETS = {
  2: [[1, 1], [2, 1], [1, 2], [3, 1], [1, 3]],
  3: [[1, 1, 1], [2, 1, 1], [1, 2, 1], [1, 1, 2], [2, 2, 1], [1, 2, 2]],
};
const norm = (a) => { const t = a.reduce((x, y) => x + y, 0) || 1; return a.map((x) => x / t); };
const pct = (f) => Math.round(f * 100) + '%';
function loadSizes(n) {
  try {
    const a = JSON.parse(localStorage.getItem(SIZE_KEY) || '{}')[n];
    if (Array.isArray(a) && a.length === n && a.every((x) => typeof x === 'number' && x >= MIN_F - 1e-6)) return norm(a);
  } catch { /* ignore */ }
  return null;
}
function saveSizes(f) {
  try {
    const all = JSON.parse(localStorage.getItem(SIZE_KEY) || '{}') || {};
    all[f.length] = f.map((x) => Math.round(x * 10000) / 10000);
    localStorage.setItem(SIZE_KEY, JSON.stringify(all));
  } catch { /* ignore */ }
}

export class SplitHost {
  constructor(Viewer, root, { onExit } = {}) {
    this.V = Viewer; this.root = root; this.onExit = onExit;
    this.slots = []; this.active = null; this.dead = false; this.sizes = []; this.dividers = [];
    let dir = null; try { dir = localStorage.getItem(DIR_KEY); } catch { /* ignore */ }
    this.dir = dir === 'row' || dir === 'column' ? dir : (window.innerWidth > window.innerHeight ? 'row' : 'column');
    this.area = h('div', { class: 'split-area dir-' + this.dir });
    this.dock = h('div', { class: 'split-dock' });
    this.el = h('div', { class: 'split-host' }, this.area, this.dock);
    root.append(this.el);
    this.url = location.href;
    // "אחורה" של אנדרואיד יוצא מהתצוגה המפוצלת וחוזר לתצוגה רגילה (אם עברו לעמוד אחר – רק מנקים)
    this.layer = pushLayer(() => { this.layer = null; if (location.href === this.url) this.exit(); else this.teardown(); });
  }

  get viewers() { return this.slots.map((s) => s.v).filter(Boolean); }
  find(planId) { return this.slots.find((s) => s.v && s.v.planId === planId) || null; }

  async add(planId, opts = {}) {
    if (this.slots.length >= MAX_PANES) { UI.toast(tr('אפשר עד {0} תצוגות במקביל', MAX_PANES)); return null; }
    const slot = { el: h('div', { class: 'split-slot' }), v: null };
    this.slots.push(slot); this.area.append(slot.el);
    await this.fill(slot, planId, opts);
    return slot;
  }
  async fill(slot, planId, opts = {}) {
    const v = new this.V(slot.el, planId, opts, this);
    slot.v = v;
    await v.init();
    if (this.dead) return;
    this.setActive(v);
    this.updateCounts();
  }
  setActive(v) {
    if (!v || this.active === v || v.dead) return;
    this.active = v;
    for (const s of this.slots) s.v?.el.classList.toggle('active-pane', s.v === v);
    this.dock.replaceChildren(v.props, v.toolbar);
  }
  updateCounts() {
    const n = this.slots.length;
    this.area.dataset.n = String(n);
    if (this.sizes.length !== n) this.sizes = loadSizes(n) || Array(n).fill(1 / n);
    this.layout();
  }

  // ---------- גודל התצוגות ----------
  layout() {
    for (const d of this.dividers) d.remove();
    this.dividers = [];
    this.slots.forEach((s, i) => {
      s.el.style.flex = `${this.sizes[i] ?? 1} 1 0`;
      if (i === 0) return;
      const d = h('div', { class: 'split-div', role: 'separator', tabindex: '0', title: tr('גררו כדי לשנות את גודל התצוגות (לחיצה כפולה: חלוקה שווה)') }, h('span', { class: 'split-grip' }));
      this.bindDivider(d, i - 1);
      this.area.insertBefore(d, s.el);
      this.dividers.push(d);
    });
  }
  setSizes(f, { save = true } = {}) {
    const n = this.slots.length;
    if (!n || f.length !== n) return;
    // שומרים על מינימום לכל תצוגה
    let a = norm(f.map((x) => Math.max(x, 0)));
    for (let k = 0; k < 4; k++) {
      const low = a.map((x) => x < MIN_F); if (!low.some(Boolean)) break;
      const need = low.reduce((t, l, i) => t + (l ? MIN_F - a[i] : 0), 0);
      const rich = a.reduce((t, x, i) => t + (low[i] ? 0 : x - MIN_F), 0) || 1;
      a = a.map((x, i) => (low[i] ? MIN_F : x - (x - MIN_F) * need / rich));
    }
    this.sizes = a;
    this.slots.forEach((s, i) => { s.el.style.flex = `${a[i]} 1 0`; });
    if (save) saveSizes(a);
  }
  // מגדיל / מקטין תצוגה אחת; ההפרש נלקח מהאחרות (או ניתן להן) באופן יחסי
  resizePane(v, delta) {
    const i = this.slots.findIndex((s) => s.v === v); if (i < 0) return;
    const f = this.sizes.slice(), others = 1 - f[i];
    const nv = Math.min(1 - MIN_F * (f.length - 1), Math.max(MIN_F, f[i] + delta));
    if (Math.abs(nv - f[i]) < 1e-4) { UI.toast(delta > 0 ? tr('התצוגה כבר בגודל המקסימלי') : tr('התצוגה כבר בגודל המינימלי')); return; }
    const k = others > 0 ? (1 - nv) / others : 0;
    this.setSizes(f.map((x, j) => (j === i ? nv : x * k)));
    UI.toast(tr('גודל התצוגה: {0}', pct(this.sizes[i])), { ms: 1200 });
  }
  bindDivider(d, i) {
    let drag = null, lastDown = -1e9, tip = null;
    const isRow = () => this.dir === 'row';
    const posOf = (e) => {
      const r = this.area.getBoundingClientRect(), n = this.slots.length, D = d.getBoundingClientRect()[isRow() ? 'width' : 'height'] || 0;
      const rtl = getComputedStyle(this.area).direction === 'rtl';
      const size = isRow() ? r.width : r.height, off = isRow() ? (rtl ? r.right - e.clientX : e.clientX - r.left) : e.clientY - r.top;
      const avail = Math.max(1, size - (n - 1) * D);
      return (off - i * D - D / 2) / avail;
    };
    const apply = (p, snap) => {
      const f = this.sizes.slice(), start = f.slice(0, i).reduce((a, b) => a + b, 0), end = start + f[i] + f[i + 1];
      if (snap) { const s = SNAPS.find((x) => Math.abs(x - p) < SNAP_D); if (s != null) p = s; }
      p = Math.min(end - MIN_F, Math.max(start + MIN_F, p));
      f[i] = p - start; f[i + 1] = end - p;
      this.setSizes(f, { save: false });
      if (tip) tip.textContent = this.sizes.map(pct).join(' · ');
    };
    d.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      e.preventDefault(); e.stopPropagation();
      const now = performance.now();
      if (now - lastDown < 320) { lastDown = -1e9; this.equalPair(i); return; } // לחיצה כפולה: חלוקה שווה בין שתי התצוגות
      lastDown = now;
      try { d.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      drag = { id: e.pointerId, moved: false };
      d.classList.add('dragging'); this.el.classList.add('split-resizing');
      tip = h('div', { class: 'split-tip' }, this.sizes.map(pct).join(' · '));
      this.el.append(tip);
    });
    d.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag.moved = true; lastDown = -1e9;
      apply(posOf(e), true);
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const moved = drag.moved; drag = null;
      d.classList.remove('dragging'); this.el.classList.remove('split-resizing');
      tip?.remove(); tip = null;
      if (moved) saveSizes(this.sizes);
    };
    d.addEventListener('pointerup', end);
    d.addEventListener('pointercancel', end);
    d.addEventListener('dblclick', (e) => { e.preventDefault(); this.equalPair(i); });
    d.addEventListener('keydown', (e) => {
      const fwd = isRow() ? (getComputedStyle(this.area).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight') : 'ArrowDown';
      const back = isRow() ? (fwd === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft') : 'ArrowUp';
      if (e.key !== fwd && e.key !== back) return;
      e.preventDefault(); e.stopPropagation();
      const start = this.sizes.slice(0, i).reduce((a, b) => a + b, 0);
      apply(start + this.sizes[i] + (e.key === fwd ? 0.02 : -0.02), false);
      saveSizes(this.sizes);
    });
  }
  equalPair(i) {
    const f = this.sizes.slice(), m = (f[i] + f[i + 1]) / 2;
    f[i] = m; f[i + 1] = m;
    this.setSizes(f);
  }
  // חלון עם חלוקות מוכנות (התרשים מוצג בדיוק לפי סידור התצוגות במסך)
  sizeDialog(v) {
    const n = this.slots.length, me = this.slots.findIndex((s) => s.v === v);
    const cur = this.sizes, same = (a) => a.every((x, j) => Math.abs(x - cur[j]) < 0.01);
    const grid = h('div', { class: 'split-presets' });
    const m = UI.openModal({ title: tr('חלוקת גודל התצוגות'), body: h('div', {}, grid, h('p', { class: 'hint' }, tr('אפשר גם לגרור את הפס שבין התצוגות. לחיצה כפולה על הפס מחלקת שווה.'))), buttons: [{ text: tr('סגור'), value: null }] });
    for (const pr of PRESETS[n] || []) {
      const f = norm(pr);
      const pv = h('div', { class: 'sp-prev dir-' + this.dir }, ...f.map((x, j) => h('span', { class: j === me ? 'me' : '', style: { flex: `${x} 1 0` } }, pct(x))));
      grid.append(h('button', { type: 'button', class: 'sp-btn' + (same(f) ? ' sel' : ''), onclick: () => { this.setSizes(f); m.close(true); } }, pv));
    }
  }

  // תוכנית אחרת בתצוגה קיימת
  async replace(v, planId, opts = {}) {
    const slot = this.slots.find((s) => s.v === v); if (!slot) return;
    if (v.planId === planId && !opts.v) return;
    if (this.active === v) { this.active = null; this.dock.replaceChildren(); }
    await v.destroy();
    slot.el.replaceChildren();
    await this.fill(slot, planId, opts);
  }
  async pickFor(v) {
    // נפתח בתיקייה של התוכנית שמוצגת כרגע בתצוגה הזו (למשל "לביצוע קומה A"), כדי להחליף במהירות לתוכנית אחות
    const p = await UI.planPicker({ title: tr('איזו תוכנית להציג כאן?'), startFolderId: v.plan?.folderId || null, currentId: v.planId });
    if (p) await this.replace(v, p.id, {});
  }
  async addByPicker() {
    if (this.slots.length >= MAX_PANES) { UI.toast(tr('אפשר עד {0} תצוגות במקביל', MAX_PANES)); return; }
    const p = await UI.planPicker({ title: tr('איזו תוכנית להוסיף לתצוגה?'), startFolderId: (this.active || this.slots[0]?.v)?.plan?.folderId || null });
    if (p) await this.add(p.id, {});
  }
  async close(v) {
    if (this.slots.length <= 2) { // נשארת תוכנית אחת: חוזרים לתצוגה רגילה עם התוכנית שנשארה
      const other = this.slots.find((s) => s.v && s.v !== v);
      await this.exit(other ? other.v : v);
      return;
    }
    const i = this.slots.findIndex((s) => s.v === v);
    if (i < 0) return;
    const [slot] = this.slots.splice(i, 1);
    if (this.active === v) { this.active = null; this.dock.replaceChildren(); }
    await v.destroy(); slot.el.remove();
    this.setActive(this.slots[Math.min(i, this.slots.length - 1)]?.v);
    this.updateCounts();
  }
  toggleDir() {
    this.dir = this.dir === 'row' ? 'column' : 'row';
    try { localStorage.setItem(DIR_KEY, this.dir); } catch { /* ignore */ }
    this.area.className = 'split-area dir-' + this.dir;
    this.area.dataset.n = String(this.slots.length);
  }

  // יציאה לתצוגה רגילה עם התוכנית של התצוגה (keepV, ברירת מחדל: הפעילה)
  async exit(keepV) {
    if (this.dead) return;
    const keep = keepV || this.active || this.slots[0]?.v;
    const state = keep ? { planId: keep.planId, opts: { page: keep.pageNum, view: keep.page ? keep.viewCenter() : undefined, v: keep.version?.id } } : null;
    await this.teardown();
    await new Promise((r) => setTimeout(r, 160)); // נותן ל-history.back של השכבה להסתיים לפני שינוי הכתובת
    this.onExit?.(state);
  }
  async teardown() {
    if (this.dead) return;
    this.dead = true;
    const l = this.layer; this.layer = null; l?.release();
    for (const s of this.slots) { try { await s.v?.destroy(); } catch (e) { console.error(e); } }
    this.slots = []; this.active = null;
    this.el.remove();
  }

  // ניווט מהכתובת (למשל קישור בין תוכניות): אם התוכנית כבר פתוחה – מפעילים אותה, אחרת היא נטענת בתצוגה הפעילה
  async routeOpen(planId, opts) {
    const s = this.find(planId);
    if (s) { this.setActive(s.v); await s.v.handleOpts(opts); return; }
    await this.replace(this.active || this.slots[0].v, planId, opts);
  }

  menu(v, anchor) {
    const n = this.slots.length;
    UI.menu(anchor, [
      { label: tr('הוסף תצוגה (עד {0})', MAX_PANES), icon: 'plus', disabled: n >= MAX_PANES, onClick: () => this.addByPicker() },
      { label: tr('החלף את התוכנית בתצוגה הזו'), icon: 'folder', onClick: () => this.pickFor(v) },
      { label: this.dir === 'row' ? tr('סידור: זו מעל זו') : tr('סידור: זו לצד זו'), icon: 'split', onClick: () => this.toggleDir() },
      { label: tr('הגדל תצוגה זו'), icon: 'expand', disabled: n < 2, onClick: () => this.resizePane(v, STEP_F) },
      { label: tr('הקטן תצוגה זו'), icon: 'shrink', disabled: n < 2, onClick: () => this.resizePane(v, -STEP_F) },
      { label: tr('חלוקת גודל…'), icon: 'sliders', disabled: n < 2, onClick: () => this.sizeDialog(v) },
      { label: tr('חלוקה שווה'), icon: 'grid', disabled: n < 2, onClick: () => this.setSizes(Array(n).fill(1 / n)) },
      { label: tr('סגור תצוגה זו'), icon: 'x', onClick: () => this.close(v) },
      { divider: true },
      { label: tr('הדפסה / PDF של כל המסך'), icon: 'print', onClick: () => v.printDialog({ screen: true }) },
      { label: tr('שמור את כל המסך כתמונה'), icon: 'image', onClick: () => v.saveScreenImage() },
      { divider: true },
      { label: tr('חזרה לתצוגה רגילה (תוכנית אחת)'), icon: 'maximize', onClick: () => this.exit(v) },
    ]);
  }
}
