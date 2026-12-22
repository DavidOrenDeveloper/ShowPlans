// כלי "אזור": מסמנים מלבן על התוכנית (אפשר להזיז, לשנות גודל בגרירת הידיות, ולהתקרב ולהתרחק כרגיל),
// ואז שומרים את האזור כתמונה (ברזולוציה שמתאימה להגדלה הנוכחית) או מדפיסים רק אותו.
// עובד בעכבר ובמגע: גרירה בתוך המסגרת = הזזת האזור, גרירת ידית = שינוי גודל, גרירה מחוץ למסגרת = הזזת התוכנית, צביטה = זום.
import { grip } from './float.js';
import { t as tr } from './i18n.js';
import * as UI from './ui.js';
import { h, icon, safeName, downloadBlob, clamp, askSaveHandle, writeToHandle, canPickSave } from './util.js';
import { bi } from './print-layout.js';
import { svg } from './markup.js';
import { prefs } from './prefs.js';
import { capScale, MAX_PX } from './viewer-print.js';
import { canExc, setTitleBlock } from './exceptions.js';

const HANDLES = ['tl', 't', 'tr', 'r', 'br', 'b', 'bl', 'l'];

export function installArea(V) {
  Object.assign(V.prototype, {
    regionScreen() {
      const r = this.region, s = this.scale;
      return { x0: this.tx + Math.min(r.x0, r.x1) * s, x1: this.tx + Math.max(r.x0, r.x1) * s, y0: this.ty + Math.min(r.y0, r.y1) * s, y1: this.ty + Math.max(r.y0, r.y1) * s };
    },
    regionHit(pt) {
      const r = this.regionScreen(), w = r.x1 - r.x0, hh = r.y1 - r.y0;
      const R = Math.max(10, Math.min(24, Math.min(w, hh) / 3));
      const pos = { tl: [r.x0, r.y0], t: [(r.x0 + r.x1) / 2, r.y0], tr: [r.x1, r.y0], r: [r.x1, (r.y0 + r.y1) / 2], br: [r.x1, r.y1], b: [(r.x0 + r.x1) / 2, r.y1], bl: [r.x0, r.y1], l: [r.x0, (r.y0 + r.y1) / 2] };
      let best = null, bd = R;
      for (const k of HANDLES) { const d = Math.hypot(pt.x - pos[k][0], pt.y - pos[k][1]); if (d < bd) { bd = d; best = k; } }
      if (best) return best;
      const E = 14;
      if (pt.y >= r.y0 - E && pt.y <= r.y1 + E && pt.x >= r.x0 - E && pt.x <= r.x1 + E) {
        if (Math.abs(pt.x - r.x0) < E) return 'l';
        if (Math.abs(pt.x - r.x1) < E) return 'r';
        if (Math.abs(pt.y - r.y0) < E) return 't';
        if (Math.abs(pt.y - r.y1) < E) return 'b';
        if (pt.x > r.x0 && pt.x < r.x1 && pt.y > r.y0 && pt.y < r.y1) return 'move';
      }
      return null;
    },
    regionDown(pt, e, base) {
      const toD = (q) => ({ x: (this.viewX(q.x) - this.tx) / this.scale, y: (q.y - this.ty) / this.scale });
      if (this.region) {
        const hd = this.regionHit(pt);
        if (hd) { this.gesture = { ...base, type: 'region', hd, r0: this.regionNorm(), d0: toD(pt) }; return; }
        // מחוץ למסגרת: הזזת התוכנית
        this.gesture = { type: 'pan', id: e.pointerId, x: pt.x, y: pt.y, sx: pt.x, sy: pt.y, t0: performance.now(), moved: false, mouse: e.pointerType === 'mouse' };
        return;
      }
      const d0 = toD(pt);
      this.region = { x0: d0.x, y0: d0.y, x1: d0.x, y1: d0.y };
      this.regionBar.classList.add('hidden');
      this.gesture = { ...base, type: 'region', hd: 'new', r0: { ...this.region }, d0 };
    },
    regionNorm() { const r = this.region; return { x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1), x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1) }; },
    regionMove(g, pt) {
      if (!this.region) return;
      const d = { x: (this.viewX(pt.x) - this.tx) / this.scale, y: (pt.y - this.ty) / this.scale };
      const cx = (v) => clamp(v, 0, this.pw), cy = (v) => clamp(v, 0, this.ph), r0 = g.r0, dx = d.x - g.d0.x, dy = d.y - g.d0.y;
      let r = { ...this.region };
      if (g.hd === 'new') r = { x0: cx(g.d0.x), y0: cy(g.d0.y), x1: cx(d.x), y1: cy(d.y) };
      else if (g.hd === 'move') {
        const mx = clamp(dx, -r0.x0, this.pw - r0.x1), my = clamp(dy, -r0.y0, this.ph - r0.y1);
        r = { x0: r0.x0 + mx, x1: r0.x1 + mx, y0: r0.y0 + my, y1: r0.y1 + my };
      } else {
        r = { ...r0 };
        if (g.hd.includes('l')) r.x0 = cx(r0.x0 + dx);
        if (g.hd.includes('r')) r.x1 = cx(r0.x1 + dx);
        if (g.hd.includes('t')) r.y0 = cy(r0.y0 + dy);
        if (g.hd.includes('b')) r.y1 = cy(r0.y1 + dy);
      }
      this.region = r;
      g.moved = true;
      this.renderRegion();
    },
    regionUp(g) {
      if (!this.region) return;
      const n = this.regionNorm();
      if ((n.x1 - n.x0) * this.scale < 14 || (n.y1 - n.y0) * this.scale < 14) { if (g.hd === 'new') { this.clearRegion(); return; } }
      this.region = n;
      this.renderRegion();
      this.updateRegionUI();
    },
    clearRegion() {
      this.region = null;
      this.gRegion && (this.gRegion.textContent = '');
      this.regionBar && this.regionBar.classList.add('hidden');
    },
    renderRegion() {
      const g = this.gRegion; g.textContent = '';
      if (!this.region) return;
      const r = this.regionNorm(), sc = this.scale, B = 1e6;
      g.append(svg('path', { d: `M${-B} ${-B}H${B}V${B}H${-B}ZM${r.x0} ${r.y0}V${r.y1}H${r.x1}V${r.y0}Z`, fill: 'rgba(0,0,0,.38)', 'fill-rule': 'evenodd' }));
      g.append(svg('rect', { x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0, fill: 'none', stroke: '#2196f3', 'stroke-width': 2 / sc }));
      const sz = 12 / sc, mx = (r.x0 + r.x1) / 2, my = (r.y0 + r.y1) / 2;
      const pts = [[r.x0, r.y0], [mx, r.y0], [r.x1, r.y0], [r.x1, my], [r.x1, r.y1], [mx, r.y1], [r.x0, r.y1], [r.x0, my]];
      for (const [x, y] of pts) g.append(svg('rect', { x: x - sz / 2, y: y - sz / 2, width: sz, height: sz, fill: '#fff', stroke: '#1976d2', 'stroke-width': 2 / sc, rx: 2 / sc }));
    },
    // סרגל הפעולות של האזור (מופיע אחרי שסימנו אזור)
    updateRegionUI() {
      const bar = this.regionBar; if (!bar) return;
      if (!this.region) { bar.classList.add('hidden'); return; }
      const b = (ic, label, fn, cls = '') => h('button', { class: 'rg-btn ' + cls, onclick: fn }, icon(ic, 18), h('span', {}, label));
      bar.replaceChildren(grip(),
        b('image', tr('שמור כתמונה'), () => this.saveImageDialog(), 'main'),
        b('print', tr('הדפס אזור'), () => this.printDialog({ region: true })),
        ...(canExc() ? [b('flag', tr('טבלת כותרת לדוח'), () => this.regionAsTitleBlock())] : []),
        b('crop', tr('אזור חדש'), () => { this.clearRegion(); }),
        h('button', { class: 'icon-btn', 'aria-label': tr('סגור'), onclick: () => { this.clearRegion(); this.setTool('pan'); } }, icon('x', 18)));
      bar.classList.remove('hidden'); bar._place?.();
    },

    // האזור המסומן = טבלת הכותרת של התוכנית (החלון הקטן בדוח החריגים): לתוכנית הזו או כברירת מחדל לכל התוכניות
    async regionAsTitleBlock() {
      if (!this.region) return;
      const r = this.regionNorm(), a = this.d2o(r.x0, r.y0), b = this.d2o(r.x1, r.y1);
      const [ow, oh] = this.rot % 180 ? [this.ph, this.pw] : [this.pw, this.ph];
      const rect = [Math.min(a.x, b.x) / ow, Math.min(a.y, b.y) / oh, Math.max(a.x, b.x) / ow, Math.max(a.y, b.y) / oh];
      const v = await UI.modal({ title: tr('טבלת כותרת לדוח חריגים'), body: h('p', {}, tr('האזור המסומן יוצג בדוח החריגים כחלון קטן עם פרטי התוכנית (יועץ, סטטוס, מס׳ גליון, תאריך…).')),
        buttons: [{ text: tr('ביטול'), value: null }, { text: tr('ברירת מחדל לכל התוכניות'), value: 'all' }, { text: tr('לתוכנית הזו'), kind: 'primary', value: 'plan' }] });
      if (!v) return;
      setTitleBlock(this.planId, rect, v === 'all');
      UI.toast(v === 'all' ? tr('נשמר כברירת מחדל לכל התוכניות') : tr('נשמר לתוכנית הזו'));
    },

    // תצוגה מקדימה של האזור: גלגלת / Ctrl+גלגלת / צביטה / כפתורים = זום, גרירה = הזזה. אחרי כל שינוי הקטע הנראה מצויר מחדש מהקובץ (חד)
    regionPreview(r, getLayers, onZoom) {
      const wPt = r.x1 - r.x0, hPt = r.y1 - r.y0, dpr = this.dpr || 1;
      const PW = Math.max(240, Math.min(620, window.innerWidth - 70)), PH = Math.max(180, Math.min(360, Math.round(window.innerHeight * 0.38)));
      const cv = h('canvas', { width: Math.round(PW * dpr), height: Math.round(PH * dpr), style: { width: PW + 'px', height: PH + 'px', display: 'block' } });
      const box = h('div', { class: 'rg-pv', style: { width: PW + 'px', height: PH + 'px', overflow: 'hidden', background: '#9e9e9e', touchAction: 'none', cursor: 'grab', borderRadius: '6px', maxWidth: '100%' } }, cv);
      const ctx = cv.getContext('2d');
      const zFit = Math.min(PW / wPt, PH / hPt);
      const st = { z: zFit, ox: r.x0, oy: r.y0, last: null, tok: 0, dead: false, t: 0 };
      const zMax = Math.max(zFit, capScale(1000, wPt, hPt, MAX_PX) / dpr);
      const clampV = () => {
        st.z = clamp(st.z, zFit, zMax);
        const vw = PW / st.z, vh = PH / st.z;
        st.ox = vw >= wPt ? r.x0 - (vw - wPt) / 2 : clamp(st.ox, r.x0, r.x1 - vw);
        st.oy = vh >= hPt ? r.y0 - (vh - hPt) / 2 : clamp(st.oy, r.y0, r.y1 - vh);
      };
      const paint = () => {
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#9e9e9e'; ctx.fillRect(0, 0, cv.width, cv.height);
        const k = st.z * dpr;
        ctx.fillStyle = '#fff'; ctx.fillRect((r.x0 - st.ox) * k, (r.y0 - st.oy) * k, wPt * k, hPt * k);
        const L = st.last;
        if (L) ctx.drawImage(L.canvas, (L.rect.x0 - st.ox) * k, (L.rect.y0 - st.oy) * k, (L.rect.x1 - L.rect.x0) * k, (L.rect.y1 - L.rect.y0) * k);
      };
      const render = async () => {
        if (st.dead) return;
        const tok = ++st.tok, k = st.z * dpr;
        const vis = { x0: Math.max(r.x0, st.ox), y0: Math.max(r.y0, st.oy), x1: Math.min(r.x1, st.ox + PW / st.z), y1: Math.min(r.y1, st.oy + PH / st.z) };
        if (vis.x1 <= vis.x0 || vis.y1 <= vis.y0) return;
        try {
          const res = await this.renderRectCanvas({ rect: vis, k, layers: getLayers(), fixed: true });
          if (tok !== st.tok || st.dead) { res.canvas.width = res.canvas.height = 0; return; }
          if (st.last) st.last.canvas.width = st.last.canvas.height = 0;
          st.last = { canvas: res.canvas, rect: vis };
          paint();
        } catch (e) { console.warn('region preview', e); }
      };
      const changed = (user = true) => { clampV(); paint(); clearTimeout(st.t); st.t = setTimeout(render, 160); if (user) onZoom(st.z * dpr); zl.textContent = Math.round((st.z / zFit) * 100) + '%'; };
      const zoomAt = (f, px, py) => { const z0 = st.z; st.z = clamp(st.z * f, zFit, zMax); const ax = st.ox + px / z0, ay = st.oy + py / z0; st.ox = ax - px / st.z; st.oy = ay - py / st.z; changed(); };
      box.addEventListener('wheel', (e) => { e.preventDefault(); e.stopPropagation(); const b = box.getBoundingClientRect(); zoomAt(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -120, 120) * 0.0016), e.clientX - b.left, e.clientY - b.top); }, { passive: false });
      const ptrs = new Map(); let pinch = null;
      box.addEventListener('pointerdown', (e) => { box.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) }; } });
      box.addEventListener('pointermove', (e) => {
        const p0 = ptrs.get(e.pointerId); if (!p0) return;
        const b = box.getBoundingClientRect();
        if (ptrs.size === 2 && pinch) {
          ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const [a, c] = [...ptrs.values()], d = Math.hypot(a.x - c.x, a.y - c.y);
          if (pinch.d > 0) zoomAt(d / pinch.d, (a.x + c.x) / 2 - b.left, (a.y + c.y) / 2 - b.top);
          pinch.d = d; return;
        }
        st.ox -= (e.clientX - p0.x) / st.z; st.oy -= (e.clientY - p0.y) / st.z;
        ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); changed(false);
      });
      const up = (e) => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; };
      box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
      const zl = h('b', { class: 'st-v' });
      const bar = h('div', { class: 'row wrap' },
        h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': tr('הקטן'), onclick: () => zoomAt(1 / 1.5, PW / 2, PH / 2) }, icon('minus', 16)), zl,
        h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': tr('הגדל'), onclick: () => zoomAt(1.5, PW / 2, PH / 2) }, icon('plus', 16)),
        h('button', { type: 'button', class: 'btn sm', onclick: () => { st.z = zFit; changed(); } }, tr('כל האזור')),
        h('small', { class: 'hint' }, tr('גלגלת / צביטה = זום · גרירה = הזזה')));
      clampV(); changed(false); render();
      return { el: h('div', { class: 'stack' }, box, bar), k: () => st.z * dpr, refresh: () => render(), close: () => { st.dead = true; clearTimeout(st.t); if (st.last) st.last.canvas.width = st.last.canvas.height = 0; } };
    },

    // ---------- שמירת האזור כתמונה ----------
    async saveImageDialog() {
      if (!this.region || !this.page) return;
      const r = this.regionNorm(), wPt = r.x1 - r.x0, hPt = r.y1 - r.y0;
      const kScreen = Math.max(this.scale * this.dpr, 2);
      const opts = [['pv', tr('לפי התצוגה המקדימה (התקרבו בה עד שהאיכות מספיקה; לפחות כמו במסך)'), 1], ['screen', bi('כמו שנראה עכשיו במסך (מומלץ אחרי התקרבות)', 'As currently shown on screen (recommended after zooming)'), kScreen], ['high', bi('גבוהה (300 DPI)', 'High (300 DPI)'), 300 / 72], ['max', bi('מקסימלית (מוגבלת בזיכרון המכשיר)', 'Maximum (limited by device memory)'), 1000]];
      const sel = h('select', {}, opts.map(([v, t]) => h('option', { value: v }, t)));
      const fmt = h('select', {}, h('option', { value: 'png' }, bi('PNG (חד, מומלץ לתוכניות)', 'PNG (sharp, recommended for plans)')), h('option', { value: 'jpg' }, bi('JPG (קובץ קטן יותר)', 'JPG (smaller file)')));
      const baseName = tr('{0}_עמוד{1}_אזור', safeName(this.plan.name), this.pageNum);
      const nameIn = h('input', { type: 'text', value: baseName, dir: 'auto', 'aria-label': bi('שם הקובץ', 'File name') });
      const info = h('p', { class: 'hint' });
      const mk = (label, on) => { const cb = h('input', { type: 'checkbox', checked: on }); return { cb, el: h('label', { class: 'check' }, cb, label) }; };
      const cMk = mk(bi('סימונים וטקסטים שלי', 'My markups and text'), prefs.show.markups !== false), cMs = mk(bi('מדידות', 'Measurements'), prefs.show.measurements !== false), cLn = mk(bi('קישורים', 'Links'), false);
      const cCmp = this.cmp && this.layerB.page ? mk(bi('כולל הדגשת ההשוואה', 'Include comparison highlights'), true) : null;
      const layersNow = () => ({ markups: cMk.cb.checked, measurements: cMs.cb.checked, links: cLn.cb.checked });
      const pv = this.regionPreview(r, layersNow, () => { sel.value = 'pv'; upd(); });
      [cMk, cMs, cLn].forEach((c) => c.cb.addEventListener('change', () => pv.refresh()));
      const kOf = () => { const base = sel.value === 'pv' ? Math.max(kScreen, pv.k()) : opts.find((o) => o[0] === sel.value)[2]; return capScale(base, wPt, hPt, MAX_PX); };
      const upd = () => { const k = kOf(); info.textContent = bi('גודל התמונה: {0}×{1} פיקסלים', 'Image size: {0}×{1} pixels').replaceAll('{0}', Math.round(wPt * k)).replaceAll('{1}', Math.round(hPt * k)); };
      sel.onchange = upd; upd();
      const body = h('div', { class: 'form' }, pv.el,
        h('label', {}, bi('שם הקובץ', 'File name')), nameIn,
        h('label', {}, bi('איכות / רזולוציה', 'Quality / resolution')), sel, info,
        h('label', {}, bi('פורמט', 'Format')), fmt, cMk.el, cMs.el, cLn.el, cCmp ? cCmp.el : null,
        h('p', { class: 'hint' }, canPickSave() ? bi('בלחיצה על "שמור" תיפתח בחירת תיקייה ושם לקובץ.', 'Clicking “Save” opens a dialog to choose the folder and file name.') : bi('בדפדפן הזה הקובץ יורד לתיקיית ההורדות עם השם שבחרתם (אפשר לשתף ולבחור יעד דרך "שתף").', 'In this browser the file goes to your downloads folder with the name above (use “Share” to pick a destination).')),
        h('p', { class: 'hint' }, bi('התמונה נוצרת מחדש מהקובץ המקורי ברזולוציה הנבחרת, כך שגם באזור גדול הקווים והטקסט נשארים חדים.', 'The image is re-rendered from the original file at the chosen resolution, so lines and text stay sharp.')));
      const act = await UI.modal({ title: bi('שמירת האזור כתמונה', 'Save area as image'), body, wide: true, buttons: [{ text: bi('ביטול', 'Cancel'), value: null }, { text: bi('שתף', 'Share'), icon: 'share', value: 'share' }, { text: bi('שמור', 'Save'), kind: 'primary', icon: 'download', value: 'save' }] });
      const kFinal = kOf();
      pv.close();
      if (!act) return;
      const isPng = fmt.value === 'png';
      const name = (safeName(nameIn.value.replace(/\.(png|jpe?g)$/i, '')) || baseName) + (isPng ? '.png' : '.jpg');
      let handle = null;
      if (act === 'save') { // קודם בוחרים שם ומיקום (בזמן שהלחיצה עדיין "טרייה"), ורק אחר כך יוצרים את התמונה
        handle = await askSaveHandle(name, isPng ? 'image/png' : 'image/jpeg', bi('תמונה', 'Image'));
        if (handle === 'cancel') return;
      }
      const pb = UI.progressBox(tr('יוצר תמונה…'));
      try {
        const k = kFinal, layers = { markups: cMk.cb.checked, measurements: cMs.cb.checked, links: cLn.cb.checked };
        let canvas;
        pb.set(tr('מצייר את האזור…'), 0.4);
        if (cCmp && cCmp.cb.checked) {
          const layout = this.cmp.mode === 'sidechanges' ? 'side' : 'overlay';
          canvas = (await this.renderCompareCanvas({ rect: r, k: capScale(k, wPt * (layout === 'side' ? 2 : 1), hPt, 9e6), layout, markups: layers.markups || layers.measurements })).canvas;
        } else canvas = (await this.renderRectCanvas({ rect: r, k, layers, fixed: true })).canvas;
        const blob = await new Promise((res) => canvas.toBlob(res, isPng ? 'image/png' : 'image/jpeg', 0.93));
        canvas.width = canvas.height = 0;
        pb.close();
        if (!blob) throw new Error(tr('יצירת התמונה נכשלה (חסר זיכרון?)'));
        const file = new File([blob], name, { type: blob.type });
        if (act === 'share' && navigator.canShare && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
        }
        if (handle) { await writeToHandle(handle, blob); UI.toast(tr('התמונה נשמרה (') + (handle.name || name) + ')'); return; }
        downloadBlob(blob, name);
        UI.toast(tr('התמונה נשמרה (') + name + ')');
      } catch (e) {
        console.error(e); pb.close();
        UI.alertBox(tr('לא הצלחנו ליצור את התמונה: ') + (e.message || e), { title: tr('שגיאה') });
      }
    },
  });
}
