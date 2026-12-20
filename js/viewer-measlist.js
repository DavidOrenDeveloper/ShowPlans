// רשימת מדידות: כל המדידות בתוכנית (בגרסה הנוכחית) ממוספרות לפי סדר היצירה, עם הערך של כל אחת וסיכום.
// לחיצה על מדידה עוברת אליה (גם בעמוד אחר) ובוחרת אותה. אפשר להציג את המספרים גם על התוכנית ("#3 קיר: 2.50 מ׳").
// המספור יציב: לא משתנה כשמסתירים קבוצת סימונים (רק מחיקת מדידה משנה את המספרים שאחריה).
// בחירה מרובה (תיבות סימון): סיכום של הנבחרות, ופעולות על כולן יחד – שם (תווית, עם מספור רץ אופציונלי), צבע, עובי,
// שקיפות, צבע וגודל כיתוב, הצגה/הסתרה של הכיתוב על התוכנית, ומחיקה. כל פעולה = צעד אחד לביטול (Ctrl+Z).
// סינון לפי סוג (מרחק / מסלול / שטח / מעגל / קו נקודות) ולפי שם.
import { t as tr } from './i18n.js';
import { h, icon, clamp, clone } from './util.js';
import * as UI from './ui.js';
import * as S from './store.js';
import { prefs, savePrefs, COLORS } from './prefs.js';
import { measureValue, measureText, fmtLen, fmtArea, bbox } from './markup.js';

const TYPE_NAME = { measure: 'מרחק', area: 'שטח', path: 'מסלול', circle: 'מעגל', polyline: 'קו נקודות' };
const TYPE_ORDER = ['measure', 'path', 'polyline', 'area', 'circle'];
const LEN_TYPES = new Set(['measure', 'path', 'polyline']);
const NO_NAME = '\u0000', BASE = '\u0001';

export function installMeasList(V) {
  Object.assign(V.prototype, {
    measAll() {
      const list = [...this.items.measurements, ...this.items.markups.filter((x) => x.type === 'polyline' && x.showLen)].filter((it) => this.itemShownAuthor(it));
      return list.sort((a, b) => (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
    },
    measNumbers() { this._mno = prefs.mnum ? new Map(this.measAll().map((it, i) => [it.id, i + 1])) : null; },
    // לתצוגה ולהדפסה בלבד (לא נשמר בפריט): מוסיף את המספר לכיתוב, ומסתיר כיתובים כשבחרו "ערכים רק ברשימה"
    withNo(it) {
      const n = this._mno && this._mno.get(it.id);
      let r = n ? { ...it, title: '#' + n + (it.title ? ' ' + it.title : '') } : it;
      if (prefs.mlbl === false && !r.nolbl && (r.layer === 'measurements' || (r.type === 'polyline' && r.showLen))) r = { ...r, nolbl: 1 };
      return r;
    },
    mlTypeOk(it) { return !this.mlTypes || !this.mlTypes.size || this.mlTypes.has(it.type); },
    // סינון לפי שם. BASE+שם = כל המדידות עם השם הזה, גם עם מספר רץ ("חשמל", "חשמל 1", "חשמל 2"…)
    mlNameOk(it) {
      const f = this.mlName || '';
      if (!f) return true;
      if (f === NO_NAME) return !it.title;
      if (f[0] === BASE) { const b = f.slice(1), t = it.title || ''; return t === b || (t.startsWith(b + ' ') && /^\d+$/.test(t.slice(b.length + 1))); }
      return it.title === f;
    },
    mlFiltered() {
      return this.measAll().filter((it) => this.itemShown(it) && (!this.mlOnlyPage || it.page === this.pageNum) && this.mlTypeOk(it) && this.mlNameOk(it));
    },
    mlPanel(close) {
      this.mlOnlyPage = this.mlOnlyPage ?? false;
      this.mlSel = this.mlSel || new Set();
      this.mlTypes = this.mlTypes || new Set();
      this.mlSum = h('div', { class: 'ml-sum' });
      this.mlFilt = h('div', { class: 'ml-filt' });
      this.mlBar = h('div', { class: 'ml-bar' });
      this.mlActs = h('div', { class: 'ml-acts' });
      this.mlBox = h('div', { class: 'ml-list' });
      const pageCb = h('input', { type: 'checkbox', checked: this.mlOnlyPage, onchange: () => { this.mlOnlyPage = pageCb.checked; this.mlSync(true); } });
      const numCb = h('input', { type: 'checkbox', checked: !!prefs.mnum, onchange: () => { prefs.mnum = numCb.checked; savePrefs(); this.renderItems(); } });
      const lblCb = h('input', { type: 'checkbox', checked: prefs.mlbl !== false, onchange: () => { prefs.mlbl = lblCb.checked; savePrefs(); this.renderItems(); this.renderProps(); } });
      this._mlSig = '';
      this.panel.append(h('div', { class: 'pn-head' }, h('b', {}, tr('רשימת מדידות')), close),
        this.mlSum,
        h('div', { class: 'ml-opts' },
          ...[this.numPages > 1 ? h('label', { class: 'chip-check' }, pageCb, tr('רק בעמוד הזה')) : null,
            h('label', { class: 'chip-check', title: tr('כבוי: הערכים מוצגים רק ברשימה הזו ולא ליד המדידות על התוכנית') }, lblCb, tr('ערכים על התוכנית')),
            h('label', { class: 'chip-check' }, numCb, tr('מספרים על התוכנית'))].filter(Boolean)),
        h('div', { class: 'ml-body' }, this.mlFilt, this.mlBar, this.mlActs, this.mlBox), // גלילה אחת לכולם (מסך נמוך / טלפון)
        h('div', { class: 'grp-foot' },
          h('button', { class: 'btn sm', onclick: () => this.exportXlsx() }, icon('download', 16), tr('ייצוא לאקסל')),
          h('p', { class: 'hint' }, tr('מדידות בקבוצות מוסתרות לא מוצגות כאן ולא נכנסות לסיכום.'))));
      this.mlSync(true);
    },
    mlTotals(list) {
      let len = 0, area = 0, nLen = 0, nArea = 0, noCal = 0;
      for (const it of list) {
        const cal = this.calFor(it);
        if (!cal || !cal.mpu) noCal++;
        else if (LEN_TYPES.has(it.type)) { len += measureValue(it, cal.mpu); nLen++; }
        else if (it.type === 'area') { area += measureValue(it, cal.mpu); nArea++; }
      }
      const parts = [];
      if (nLen) parts.push(tr('אורך כולל: {0}', fmtLen(len, prefs.unit)));
      if (nArea) parts.push(tr('שטח כולל: {0}', fmtArea(area, prefs.unit)));
      return { parts, noCal };
    },
    mlSync(force) {
      if (this.panelMode !== 'meas' || !this.mlBox || this.panel.classList.contains('hidden')) return;
      const all = this.measAll(), no = new Map(all.map((it, i) => [it.id, i + 1]));
      const base = all.filter((it) => this.itemShown(it) && (!this.mlOnlyPage || it.page === this.pageNum));
      const list = base.filter((it) => this.mlTypeOk(it) && this.mlNameOk(it));
      const ids = new Set(list.map((it) => it.id));
      for (const id of [...this.mlSel]) if (!ids.has(id)) this.mlSel.delete(id); // בחירה = רק מה שמוצג ברשימה
      const sig = JSON.stringify([this.mlOnlyPage, this.selected?.id, prefs.unit, prefs.mlbl, [...this.mlSel], [...this.mlTypes], this.mlName, base.map((it) => [it.id, it.pts, it.title, it.page, it.color, it.nolbl])]);
      if (!force && sig === this._mlSig) return;
      this._mlSig = sig;

      // ---- סיכום ----
      const tot = this.mlTotals(list), filtered = list.length !== base.length;
      const sum = [h('b', {}, [tr('{0} מדידות', list.length), ...tot.parts].join(' · '))];
      if (filtered) sum.push(h('small', {}, tr('לפי הסינון (מתוך {0})', base.length)));
      if (tot.noCal) sum.push(h('small', {}, tr('{0} בעמודים בלי כיול (לא נספרו)', tot.noCal)));
      const selList = list.filter((it) => this.mlSel.has(it.id));
      if (selList.length) {
        const st = this.mlTotals(selList);
        sum.push(h('div', { class: 'ml-selsum' }, h('b', {}, [tr('נבחרו {0}', selList.length), ...st.parts].join(' · ')),
          st.noCal ? h('small', {}, tr('{0} בעמודים בלי כיול (לא נספרו)', st.noCal)) : null));
      }
      this.mlSum.replaceChildren(...sum);

      // ---- סינון לפי סוג ושם ----
      const types = TYPE_ORDER.filter((t) => base.some((it) => it.type === t));
      const names = [...new Set(base.map((it) => it.title).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      const filt = [];
      if (types.length > 1 || this.mlTypes.size) {
        filt.push(h('button', { class: 'ml-chip' + (!this.mlTypes.size ? ' on' : ''), onclick: () => { this.mlTypes.clear(); this.mlSync(true); } }, tr('הכל')));
        for (const t of types) {
          const n = base.filter((it) => it.type === t && this.mlNameOk(it)).length;
          filt.push(h('button', { class: 'ml-chip' + (this.mlTypes.has(t) ? ' on' : ''), 'aria-pressed': this.mlTypes.has(t) ? 'true' : 'false', onclick: () => { if (this.mlTypes.has(t)) this.mlTypes.delete(t); else this.mlTypes.add(t); this.mlSync(true); } }, tr(TYPE_NAME[t]) + ' ' + n));
        }
      }
      if (names.length) {
        const bases = [...new Set(names.map((x) => (/^(.*\S)\s+\d+$/.exec(x) || [])[1]).filter(Boolean))];
        const opts = [];
        for (const x of names) {
          if (bases.includes(x)) continue;
          const m = /^(.*\S)\s+\d+$/.exec(x);
          if (m && !opts.some((o) => o[0] === BASE + m[1])) opts.push([BASE + m[1], tr('{0} (כולם)', m[1])]);
          opts.push([x, x]);
        }
        for (const b of bases) { const i = opts.findIndex((o) => o[0] === BASE + b); if (i >= 0) opts[i] = [BASE + b, tr('{0} (כולם)', b)]; else opts.push([BASE + b, tr('{0} (כולם)', b)]); }
        const sel = h('select', { class: 'ml-namef', 'aria-label': tr('סינון לפי שם'), onchange: () => { this.mlName = sel.value; this.mlSync(true); } },
          h('option', { value: '' }, tr('כל השמות')), h('option', { value: NO_NAME }, tr('בלי שם')), ...opts.map(([v, l]) => h('option', { value: v }, l)));
        if (this.mlName && this.mlName !== NO_NAME && !opts.some((o) => o[0] === this.mlName)) this.mlName = '';
        sel.value = this.mlName || '';
        filt.push(sel);
      }
      this.mlFilt.replaceChildren(...filt);
      this.mlFilt.classList.toggle('hidden', !filt.length);

      // ---- שורת בחירה ----
      const allOn = list.length > 0 && selList.length === list.length;
      const allCb = h('input', { type: 'checkbox', checked: allOn, 'aria-label': tr('בחר הכל'), onchange: () => { if (allCb.checked) list.forEach((it) => this.mlSel.add(it.id)); else this.mlSel.clear(); this.mlSync(true); } });
      allCb.indeterminate = selList.length > 0 && !allOn;
      this.mlBar.replaceChildren(...(list.length ? [
        h('label', { class: 'chip-check' }, allCb, filtered ? tr('בחר את כל המסוננות ({0})', list.length) : tr('בחר הכל ({0})', list.length)),
        selList.length ? h('button', { class: 'btn sm', onclick: () => { this.mlSel.clear(); this.mlSync(true); } }, tr('נקה בחירה')) : h('small', { class: 'hint-inline' }, tr('סמנו מדידות כדי לסכום אותן או לשנות כמה יחד')),
      ] : []));
      this.mlActsRender(selList);

      // ---- הרשימה ----
      const rows = list.map((it) => {
        const cal = this.calFor(it), on = this.mlSel.has(it.id);
        const cb = h('input', { type: 'checkbox', checked: on, 'aria-label': tr('בחירה'), onclick: (e) => e.stopPropagation(), onchange: () => { if (cb.checked) this.mlSel.add(it.id); else this.mlSel.delete(it.id); this.mlSync(true); } });
        const name = it.title || tr(TYPE_NAME[it.type] || it.type);
        const meta = [it.title ? tr(TYPE_NAME[it.type] || it.type) : '', this.numPages > 1 ? tr('עמוד {0}', it.page) : '', it.grp || '', it.nolbl ? tr('בלי כיתוב על התוכנית') : ''].filter(Boolean).join(' · ');
        const ed = this.canEditItem(it) ? h('button', { class: 'icon-btn sm ml-ed', 'aria-label': tr('שם המדידה'), title: tr('שם המדידה'), onclick: (e) => { e.stopPropagation(); this.mlRename([it]); } }, icon('edit', 15)) : null;
        return h('div', { class: 'ml-row' + (this.selected?.id === it.id ? ' cur' : '') + (on ? ' sel' : ''), role: 'button', tabindex: 0, onclick: () => this.measGo(it), onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) this.measGo(it); } },
          cb,
          h('span', { class: 'ml-no', style: { background: it.color || '#1f2933' } }, '#' + no.get(it.id)),
          // השם המלא ברוחב כל השורה (לא נחתך), והערך בשורה שמתחתיו
          h('span', { class: 'ml-t', title: name }, h('b', {}, name),
            h('span', { class: 'ml-sub' }, h('small', {}, meta), h('span', { class: 'ml-v', dir: 'ltr' }, measureText(it, cal, prefs.unit)))),
          ed);
      });
      this.mlBox.replaceChildren(...(rows.length ? rows : [h('p', { class: 'hint' }, base.length ? tr('אין מדידות שמתאימות לסינון.') : this.mlOnlyPage ? tr('אין מדידות בעמוד הזה.') : tr('אין עדיין מדידות בתוכנית. מדידה חדשה תופיע כאן עם מספר.'))]));
    },

    // ---------- פעולות על המדידות הנבחרות ----------
    mlActsRender(selList) {
      const box = this.mlActs;
      if (!selList.length) { box.replaceChildren(); box.classList.add('hidden'); return; }
      box.classList.remove('hidden');
      const ref = this.refScale(), first = selList[0];
      const same = (f) => selList.every((it) => f(it) === f(first));
      const swRow = (key) => {
        const cur = same((it) => it[key] || '') ? first[key] : null;
        const row = h('div', { class: 'st-row' });
        COLORS.forEach((c) => row.append(this.swatch(c, cur === c, () => this.mlBulk((it) => { it[key] = c; }))));
        const inp = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(cur || '') ? cur : (key === 'tcolor' ? '#111111' : '#d81b60'), 'aria-label': tr('צבע מותאם אישית') });
        inp.addEventListener('change', () => this.mlBulk((it) => { it[key] = inp.value; }));
        row.append(h('label', { class: 'sw custom', title: tr('צבע מותאם אישית') }, inp));
        return row;
      };
      const slider = (label, min, max, step, val, fmt, apply) => {
        const out = h('b', { class: 'st-v' }, fmt(val));
        const r = h('input', { type: 'range', min, max, step, value: val, 'aria-label': label });
        r.addEventListener('input', () => { out.textContent = fmt(+r.value); });
        r.addEventListener('change', () => apply(+r.value));
        return h('label', { class: 'st-slider' }, h('span', {}, label), r, out);
      };
      const avg = (f) => selList.reduce((s, it) => s + f(it), 0) / selList.length;
      const wNow = Math.round(avg((it) => (it.layer === 'measurements' ? it.width * ref : it.width * this.scale)) * 2) / 2;
      const opNow = Math.round(avg((it) => (it.op == null ? 1 : it.op)) * 100) / 100;
      const tsNow = Math.round(avg((it) => it.tsz || clamp((it.fontSize || 15 / ref) * this.scale, 12, 30)));
      const allHidden = selList.every((it) => it.nolbl), sec = (title, ...kids) => h('div', { class: 'st-sec' }, h('div', { class: 'st-t' }, title), ...kids);
      const open = !!this.mlStyleOpen;
      box.replaceChildren(
        h('div', { class: 'ml-actrow' },
          h('button', { class: 'btn sm', onclick: () => this.mlRename(selList) }, icon('edit', 16), tr('שם…')),
          h('button', { class: 'btn sm', onclick: () => this.mlBulk((it) => { if (allHidden) delete it.nolbl; else it.nolbl = 1; }) }, icon(allHidden ? 'eye' : 'eyeOff', 16), allHidden ? tr('הצג כיתוב על התוכנית') : tr('הסתר כיתוב על התוכנית')),
          h('button', { class: 'btn sm' + (open ? ' primary' : ''), 'aria-pressed': open ? 'true' : 'false', onclick: () => { this.mlStyleOpen = !open; this.mlActsRender(selList); } }, icon('sliders', 16), tr('עיצוב')),
          h('button', { class: 'btn sm danger', onclick: () => this.mlDelete(selList) }, icon('trash', 16), tr('מחק'))),
        ...(open ? [
          sec(tr('צבע הקו'), swRow('color')),
          slider(tr('עובי קו'), 0.5, 12, 0.5, clamp(wNow, 0.5, 12), (v) => v + ' px', (v) => this.mlBulk((it) => { it.width = v / (it.layer === 'measurements' ? ref : this.scale); })),
          slider(tr('שקיפות'), 0.1, 1, 0.05, clamp(opNow, 0.1, 1), (v) => Math.round(v * 100) + '%', (v) => this.mlBulk((it) => { if (v >= 1) delete it.op; else it.op = v; })),
          sec(tr('צבע הכיתוב'), swRow('tcolor')),
          slider(tr('גודל כיתוב'), 8, 40, 1, clamp(tsNow, 8, 40), (v) => v + ' px', (v) => this.mlBulk((it) => { it.tsz = v; it.fontSize = v / ref; })),
        ] : []));
    },
    // משנה כמה פריטים יחד: צעד אחד לביטול. מדלג על פריטים בלי הרשאת עריכה
    async mlBulk(mut, { del = false, items } = {}) {
      const ids = items ? new Set(items.map((x) => x.id)) : this.mlSel;
      const targets = this.measAll().filter((it) => ids.has(it.id));
      const entries = [];
      let locked = 0;
      for (const it of targets) {
        if (!this.canEditItem(it)) { locked++; continue; }
        const before = clone(it), arr = this.items[it.layer];
        if (del) {
          const i = arr.indexOf(it); if (i >= 0) arr.splice(i, 1);
          await S.delItem(it.layer, it.id);
          if (this.selected?.id === it.id) this.selected = null;
          this.mlSel.delete(it.id);
          entries.push({ before, after: null });
        } else {
          mut(it);
          await S.putItem(it.layer, clone(it));
          entries.push({ before, after: clone(it) });
          if (this.selected?.id === it.id) this.selected = it;
        }
      }
      if (entries.length) { this.history.push({ multi: entries }); this.redoStack = []; this.updateUndo(); }
      if (locked) UI.toast(tr('{0} מדידות לא שונו (אין הרשאת עריכה)', locked), { type: 'error' });
      this.renderItems(); this.renderProps(); this.mlSync(true);
      return entries.length;
    },
    async mlDelete(list) {
      if (!(await UI.confirmBox(tr('למחוק {0} מדידות? אפשר לבטל עם "בטל".', list.length), { okText: tr('מחק'), danger: true }))) return;
      const n = await this.mlBulk(null, { del: true, items: list });
      if (n) UI.toast(tr('נמחקו {0} מדידות', n));
    },
    // שם (תווית) לאחת או כמה מדידות. ריק = בלי שם. אופציונלי: מספור רץ לפי הסדר ("חשמל 1", "חשמל 2"…)
    async mlRename(list) {
      const known = [...new Set(this.measAll().map((x) => x.title).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      const cur = list.every((it) => (it.title || '') === (list[0].title || '')) ? list[0].title || '' : '';
      const input = h('input', { type: 'text', value: cur, placeholder: tr('למשל: צנרת חשמל'), list: 'ml-names', enterKeyHint: 'done', autofocus: true });
      const numCb = h('input', { type: 'checkbox' });
      const body = h('div', { class: 'form' },
        h('label', {}, list.length > 1 ? tr('שם ל-{0} המדידות הנבחרות', list.length) : tr('שם המדידה')),
        input, h('datalist', { id: 'ml-names' }, known.map((x) => h('option', { value: x }))),
        list.length > 1 ? h('label', { class: 'chip-check' }, numCb, tr('הוסף מספר רץ לפי הסדר (1, 2, 3…)')) : null,
        h('p', { class: 'hint' }, tr('שם ריק = בלי שם (ברשימה יופיעו הסוג והמספר).')));
      const m = UI.openModal({ title: tr('שם למדידה'), body, buttons: [{ text: tr('ביטול'), value: null }, { text: tr('שמור'), kind: 'primary', onClick: (mm) => { mm.close({ v: input.value.trim(), num: numCb.checked }); return false; } }] });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); m.close({ v: input.value.trim(), num: numCb.checked }); } });
      setTimeout(() => { input.focus(); input.select(); }, 50);
      const r = await m.promise;
      if (!r) return;
      const order = new Map(this.measAll().map((it, i) => [it.id, i]));
      const seq = new Map([...list].sort((a, b) => order.get(a.id) - order.get(b.id)).map((it, i) => [it.id, i + 1]));
      await this.mlBulk((it) => {
        const v = r.num && list.length > 1 ? ((r.v ? r.v + ' ' : '') + seq.get(it.id)) : r.v;
        if (v) it.title = v; else delete it.title;
      }, { items: list });
    },

    async measGo(it) {
      if (it.page !== this.pageNum) await this.goPage(it.page, { fresh: true });
      const cur = [...this.items.measurements, ...this.items.markups].find((x) => x.id === it.id);
      if (!cur) return;
      const b = bbox(cur.pts), c0 = this.o2d((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
      const a = this.o2d(b.x0, b.y0), z = this.o2d(b.x1, b.y1), wv = Math.abs(z.x - a.x) || 1, hv = Math.abs(z.y - a.y) || 1;
      const fit = wv < 4 && hv < 4 ? this.scale : Math.min(this.vw / (wv * 1.6), this.H / (hv * 1.6)); // נקודה בודדת (טקסט): בלי לקפוץ לזום מרבי
      const sc = clamp(Math.min(Math.max(this.scale, fit * 0.5), fit), this.minScale(), this.maxScale());
      this.setView(sc, this.vw / 2 - c0.x * sc, this.H / 2 - c0.y * sc);
      if (this.tool !== 'select') { this.tool = 'select'; this.updateToolUI(); }
      this.select(cur);
      if (window.innerWidth < 800) this.closePanel();
    },
  });
}
