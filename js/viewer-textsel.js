// בחירת טקסט מתוך התוכנית עצמה (הטקסט שבקובץ ה-PDF, או טקסט שזוהה ב-OCR) והעתקה שלו.
// הבחירה היא סימון זמני בלבד: לא נשמרת, לא מתערבבת בסימונים שלכם ונעלמת במעבר עמוד / כלי.
// גוררים מסגרת סביב טקסט (או לוחצים על מילה), ואז "העתק" או Ctrl+C.
import { t as tr } from './i18n.js';
import { h, icon } from './util.js';
import * as UI from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const inside = (r, B) => { const cx = r.x + r.w / 2, cy = r.y + r.h / 2; return cx >= B.x0 && cx <= B.x1 && cy >= B.y0 && cy <= B.y1; };
const hits = (r, B) => r.x <= B.x1 && r.x + r.w >= B.x0 && r.y <= B.y1 && r.y + r.h >= B.y0;
const boxOf = (a, b) => ({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });

export function installTextSel(V) {
  Object.assign(V.prototype, {
    // חלקי הטקסט בעמוד עם המיקום שלהם (במערכת הקואורדינטות של העמוד, כמו הסימונים והחיפוש)
    async tsData() {
      const d = await this.pageTextData(this.pageNum);
      if (!d.pieces) {
        const P = [];
        if (d.ocr && d.words) for (const w of d.words) { if (String(d.text.slice(w.s, w.e)).trim()) P.push({ s: w.s, e: w.e, r: { x: w.x, y: w.y, w: w.w, h: w.h }, chars: false }); }
        else if (d.ranges) for (const g of d.ranges) {
          if (!g.it.str || !g.it.str.trim()) continue;
          const r = d.rects(g.start, g.end)[0];
          if (r && r.w > 0 && r.h > 0) P.push({ s: g.start, e: g.end, r, chars: true });
        }
        d.pieces = P;
      }
      return d;
    },
    tsClear({ quiet = false } = {}) {
      if (!this.txtSel && !this.gTxt?.firstChild) return;
      this.txtSel = null;
      this.gTxt?.replaceChildren();
      if (!quiet) this.renderProps();
    },
    tsBox(a, b) {
      const B = boxOf(a, b);
      this.gTxt.replaceChildren(...this.tsRects(), svg('rect', { x: B.x0, y: B.y0, width: B.x1 - B.x0, height: B.y1 - B.y0, fill: 'rgba(30,136,229,.08)', stroke: '#1e88e5', 'stroke-width': 1.2 / this.scale, 'stroke-dasharray': `${4 / this.scale} ${3 / this.scale}` }));
    },
    tsRects() {
      const s = this.txtSel;
      if (!s || s.page !== this.pageNum) return [];
      return s.spans.map((sp) => svg('rect', { x: sp.r.x, y: sp.r.y, width: sp.r.w, height: sp.r.h, fill: '#1e88e5', 'fill-opacity': 0.32, rx: sp.r.h * 0.08 }));
    },
    tsPaint() { this.gTxt?.replaceChildren(...this.tsRects()); },
    // בחירה לפי מסגרת: כל תו שמרכזו בתוך המסגרת
    async tsSelectBox(a, b) {
      const d = await this.tsData(), B = boxOf(a, b), spans = [];
      for (const p of d.pieces) {
        if (!hits(p.r, B)) continue;
        if (!p.chars || (p.r.x >= B.x0 && p.r.x + p.r.w <= B.x1 && p.r.y >= B.y0 && p.r.y + p.r.h <= B.y1)) { if (inside(p.r, B) || p.chars) spans.push({ s: p.s, e: p.e }); continue; }
        let cur = null;
        for (let i = p.s; i < p.e; i++) {
          const r = d.rects(i, i + 1)[0];
          if (r && inside(r, B)) { if (cur && cur.e === i) cur.e = i + 1; else { cur = { s: i, e: i + 1 }; spans.push(cur); } }
        }
      }
      this.tsSet(d, spans);
    },
    // לחיצה: בוחרת את המילה שמתחת לאצבע / לסמן
    async tsSelectAt(q) {
      const d = await this.tsData(), tol = 4 / this.scale;
      const p = d.pieces.find((x) => q.x >= x.r.x - tol && q.x <= x.r.x + x.r.w + tol && q.y >= x.r.y - tol && q.y <= x.r.y + x.r.h + tol);
      if (!p) { this.tsClear(); return; }
      let s = p.s, e = p.e;
      if (p.chars) {
        for (let i = p.s; i < p.e; i++) {
          const r = d.rects(i, i + 1)[0];
          if (r && q.x >= r.x && q.x <= r.x + r.w) { s = i; e = i + 1; break; }
        }
        while (s > p.s && /\S/.test(d.text[s - 1])) s--;
        while (e < p.e && /\S/.test(d.text[e])) e++;
      }
      this.tsSet(d, [{ s, e }]);
    },
    tsSet(d, spans) {
      spans = spans.filter((sp) => d.text.slice(sp.s, sp.e).trim());
      if (!spans.length) {
        this.tsClear();
        if (!d.pieces.length) UI.toast(tr('בעמוד הזה אין טקסט שאפשר לבחור (כנראה סריקה). אפשר להפעיל זיהוי טקסט (OCR) מהתפריט ⋮.'), { ms: 4500 });
        return;
      }
      for (const sp of spans) { const rs = d.rects(sp.s, sp.e); sp.r = rs.reduce((u, r) => (u ? { x: Math.min(u.x, r.x), y: Math.min(u.y, r.y), w: Math.max(u.x + u.w, r.x + r.w) - Math.min(u.x, r.x), h: Math.max(u.y + u.h, r.y + r.h) - Math.min(u.y, r.y) } : { ...r }), null); }
      const ok = spans.filter((sp) => sp.r);
      this.txtSel = { page: this.pageNum, spans: ok, text: this.tsText(d, ok) };
      this.tsPaint();
      this.renderProps();
    },
    // מרכיב טקסט קריא: שורות מלמעלה למטה, ובכל שורה לפי כיוון הכתב (עברית מימין לשמאל)
    tsText(d, spans) {
      const items = spans.map((sp) => ({ t: d.text.slice(sp.s, sp.e), r: sp.r, cy: sp.r.y + sp.r.h / 2 })).sort((a, b) => a.cy - b.cy);
      const lines = [];
      for (const it of items) {
        const L = lines.find((l) => Math.abs(l.cy - it.cy) < Math.min(l.h, it.r.h) * 0.55);
        if (L) { L.items.push(it); L.h = Math.max(L.h, it.r.h); } else lines.push({ cy: it.cy, h: it.r.h, items: [it] });
      }
      return lines.sort((a, b) => a.cy - b.cy).map((l) => {
        const txt = l.items.map((x) => x.t).join('');
        const rtl = (txt.match(/[֐-ࣿ]/g) || []).length > (txt.match(/[A-Za-z]/g) || []).length;
        const xs = l.items.sort((a, b) => (rtl ? b.r.x + b.r.w - (a.r.x + a.r.w) : a.r.x - b.r.x));
        let out = '';
        xs.forEach((x, i) => {
          if (i) {
            const prev = xs[i - 1], gap = rtl ? prev.r.x - (x.r.x + x.r.w) : x.r.x - (prev.r.x + prev.r.w);
            if (gap > Math.min(prev.r.h, x.r.h) * 0.18 && !/\s$/.test(out) && !/^\s/.test(x.t)) out += ' ';
          }
          out += x.t;
        });
        return out.replace(/\s+/g, ' ').trim();
      }).filter(Boolean).join('\n');
    },
    async tsCopy() {
      const t = this.txtSel?.text;
      if (!t) return;
      let ok = false;
      try { await navigator.clipboard.writeText(t); ok = true; } catch { /* ננסה בדרך הישנה */ }
      if (!ok) {
        const ta = h('textarea', { style: { position: 'fixed', top: '-1000px', opacity: '0' } }); ta.value = t;
        document.body.append(ta); ta.select();
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        ta.remove();
      }
      UI.toast(ok ? tr('הטקסט הועתק ({0} תווים)', t.length) : tr('ההעתקה נחסמה בדפדפן. סמנו את הטקסט בתיבה והעתיקו ידנית.'), { type: ok ? undefined : 'error' });
      if (!ok) UI.alertBox(t, { title: tr('הטקסט שנבחר') });
    },
    // שורת המאפיינים כשהכלי פעיל
    tsPropsRow() {
      const s = this.txtSel;
      if (!s || s.page !== this.pageNum) return [h('small', { class: 'hint-inline' }, tr('גררו מסגרת סביב טקסט בתוכנית, או לחצו על מילה. אחר כך "העתק" או Ctrl+C. הבחירה לא נשמרת ולא נוגעת בסימונים שלכם.'))];
      const one = s.text.replace(/\n/g, ' ⏎ ');
      return [
        h('button', { class: 'btn sm primary', onclick: () => this.tsCopy() }, icon('copy', 16), tr('העתק')),
        h('span', { class: 'ts-prev', dir: 'auto', title: s.text }, one.length > 70 ? one.slice(0, 70) + '…' : one),
        h('button', { class: 'btn sm', onclick: () => this.runSearch(s.text.split('\n')[0].slice(0, 80)) }, icon('search', 16), tr('חפש בתוכנית')),
        h('button', { class: 'btn sm', onclick: () => this.tsClear() }, icon('x', 16), tr('נקה בחירה')),
      ];
    },
  });
}
