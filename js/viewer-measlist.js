// רשימת מדידות: כל המדידות בתוכנית (בגרסה הנוכחית) ממוספרות לפי סדר היצירה, עם הערך של כל אחת וסיכום.
// לחיצה על מדידה עוברת אליה (גם בעמוד אחר) ובוחרת אותה. אפשר להציג את המספרים גם על התוכנית ("#3 קיר: 2.50 מ׳").
// המספור יציב: לא משתנה כשמסתירים קבוצת סימונים (רק מחיקת מדידה משנה את המספרים שאחריה).
import { t as tr } from './i18n.js';
import { h, icon, clamp } from './util.js';
import { prefs, savePrefs } from './prefs.js';
import { measureValue, measureText, fmtLen, fmtArea, bbox } from './markup.js';

const TYPE_NAME = { measure: 'מרחק', area: 'שטח', path: 'מסלול', circle: 'מעגל', polyline: 'קו נקודות' };
const LEN_TYPES = new Set(['measure', 'path', 'polyline']);

export function installMeasList(V) {
  Object.assign(V.prototype, {
    measAll() {
      const list = [...this.items.measurements, ...this.items.markups.filter((x) => x.type === 'polyline' && x.showLen)].filter((it) => this.itemShownAuthor(it));
      return list.sort((a, b) => (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
    },
    measNumbers() { this._mno = prefs.mnum ? new Map(this.measAll().map((it, i) => [it.id, i + 1])) : null; },
    // מוסיף את המספר לכיתוב המדידה (רק לתצוגה ולהדפסה, לא נשמר בפריט)
    withNo(it) {
      const n = this._mno && this._mno.get(it.id);
      return n ? { ...it, title: '#' + n + (it.title ? ' ' + it.title : '') } : it;
    },
    mlPanel(close) {
      this.mlOnlyPage = this.mlOnlyPage ?? false;
      this.mlSum = h('div', { class: 'ml-sum' });
      this.mlBox = h('div', { class: 'ml-list' });
      const pageCb = h('input', { type: 'checkbox', checked: this.mlOnlyPage, onchange: () => { this.mlOnlyPage = pageCb.checked; this.mlSync(true); } });
      const numCb = h('input', { type: 'checkbox', checked: !!prefs.mnum, onchange: () => { prefs.mnum = numCb.checked; savePrefs(); this.renderItems(); } });
      this._mlSig = '';
      this.panel.append(h('div', { class: 'pn-head' }, h('b', {}, tr('רשימת מדידות')), close),
        this.mlSum,
        h('div', { class: 'ml-opts' },
          ...[this.numPages > 1 ? h('label', { class: 'chip-check' }, pageCb, tr('רק בעמוד הזה')) : null,
            h('label', { class: 'chip-check' }, numCb, tr('מספרים על התוכנית'))].filter(Boolean)),
        this.mlBox,
        h('div', { class: 'grp-foot' },
          h('button', { class: 'btn sm', onclick: () => this.exportXlsx() }, icon('download', 16), tr('ייצוא לאקסל')),
          h('p', { class: 'hint' }, tr('מדידות בקבוצות מוסתרות לא מוצגות כאן ולא נכנסות לסיכום.'))));
      this.mlSync(true);
    },
    mlSync(force) {
      if (this.panelMode !== 'meas' || !this.mlBox || this.panel.classList.contains('hidden')) return;
      const all = this.measAll(), no = new Map(all.map((it, i) => [it.id, i + 1]));
      const list = all.filter((it) => this.itemShown(it) && (!this.mlOnlyPage || it.page === this.pageNum));
      const sig = JSON.stringify([this.mlOnlyPage, this.selected?.id, prefs.unit, list.map((it) => [it.id, it.pts, it.title, it.page])]);
      if (!force && sig === this._mlSig) return;
      this._mlSig = sig;
      let len = 0, area = 0, nLen = 0, nArea = 0, noCal = 0;
      const rows = list.map((it) => {
        const cal = this.calFor(it);
        if (!cal || !cal.mpu) noCal++;
        else if (LEN_TYPES.has(it.type)) { len += measureValue(it, cal.mpu); nLen++; }
        else if (it.type === 'area') { area += measureValue(it, cal.mpu); nArea++; }
        const name = it.title || tr(TYPE_NAME[it.type] || it.type);
        return h('button', { class: 'ml-row' + (this.selected?.id === it.id ? ' cur' : ''), onclick: () => this.measGo(it) },
          h('span', { class: 'ml-no' }, '#' + no.get(it.id)),
          h('span', { class: 'ml-t' }, h('b', {}, name), h('small', {}, [it.title ? tr(TYPE_NAME[it.type] || it.type) : '', this.numPages > 1 ? tr('עמוד {0}', it.page) : '', it.grp || ''].filter(Boolean).join(' · '))),
          h('span', { class: 'ml-v', dir: 'ltr' }, measureText(it, cal, prefs.unit)));
      });
      this.mlBox.replaceChildren(...(rows.length ? rows : [h('p', { class: 'hint' }, this.mlOnlyPage ? tr('אין מדידות בעמוד הזה.') : tr('אין עדיין מדידות בתוכנית. מדידה חדשה תופיע כאן עם מספר.'))]));
      const parts = [tr('{0} מדידות', list.length)];
      if (nLen) parts.push(tr('אורך כולל: {0}', fmtLen(len, prefs.unit)));
      if (nArea) parts.push(tr('שטח כולל: {0}', fmtArea(area, prefs.unit)));
      this.mlSum.replaceChildren(...[h('b', {}, parts.join(' · ')), noCal ? h('small', {}, tr('{0} בעמודים בלי כיול (לא נספרו)', noCal)) : null].filter(Boolean));
    },
    async measGo(it) {
      if (it.page !== this.pageNum) await this.goPage(it.page, { fresh: true });
      const cur = [...this.items.measurements, ...this.items.markups].find((x) => x.id === it.id);
      if (!cur) return;
      const b = bbox(cur.pts), c0 = this.o2d((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
      const a = this.o2d(b.x0, b.y0), z = this.o2d(b.x1, b.y1), wv = Math.abs(z.x - a.x) || 1, hv = Math.abs(z.y - a.y) || 1;
      const fit = Math.min(this.vw / (wv * 1.6), this.H / (hv * 1.6));
      const sc = clamp(Math.min(Math.max(this.scale, fit * 0.5), fit), this.minScale(), this.maxScale());
      this.setView(sc, this.vw / 2 - c0.x * sc, this.H / 2 - c0.y * sc);
      if (this.tool !== 'select') { this.tool = 'select'; this.updateToolUI(); }
      this.select(cur);
      if (window.innerWidth < 800) this.closePanel();
    },
  });
}
