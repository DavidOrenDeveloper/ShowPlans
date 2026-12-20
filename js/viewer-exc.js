// חריגים בתוך הצופה: כלי "חריג" (גם בהשוואה), פתיחת פרטים, שמירה על הגרסה החדשה בזמן השוואה,
// והצגת החריגים של תוכנית ההשוואה מעל התצוגה.
import { t as tr } from './i18n.js';
import * as S from './store.js';
import * as UI from './ui.js';
import * as db from './db.js';
import { h, icon, clone } from './util.js';
import { svg, drawItem } from './markup.js';
import * as CS from './cloud-sync.js';
import { canExc, canExcEdit, excDialog, nextNo, EXC_COLOR, exportExc, exceptionsScreen, statusOf } from './exceptions.js';

// סיבוב נקודה בעמוד (ow/oh = מידות העמוד לפני הסיבוב) – כמו o2d / d2o של הצופה
const rotPt = (rot, ow, oh, x, y) => (rot === 90 ? { x: oh - y, y: x } : rot === 180 ? { x: ow - x, y: oh - y } : rot === 270 ? { x: y, y: ow - x } : { x, y });
const unrot = (rot, ow, oh, X, Y) => (rot === 90 ? { x: Y, y: oh - X } : rot === 180 ? { x: ow - X, y: oh - Y } : rot === 270 ? { x: ow - Y, y: X } : { x: X, y: Y });

export function installExc(V) {
  Object.assign(V.prototype, {
    // ---------- המרת נקודות בין התוכנית הפתוחה לתוכנית ההשוואה (לפי היישור הכללי) ----------
    excBDims() { const B = this.layerB; return B.rot % 180 ? [B.ph, B.pw] : [B.pw, B.ph]; },
    excB2A(p) { const B = this.layerB, [ow, oh] = this.excBDims(); const q = rotPt(B.rot, ow, oh, p.x, p.y); return this.d2o(q.x * B.s + B.dx, q.y * B.s + B.dy); },
    excA2B(p) { const B = this.layerB, [ow, oh] = this.excBDims(); const d = this.o2d(p.x, p.y); const q = unrot(B.rot, ow, oh, (d.x - B.dx) / B.s, (d.y - B.dy) / B.s); return { x: +q.x.toFixed(2), y: +q.y.toFixed(2) }; },

    // בהשוואה: לאיזו גרסה לשמור (ברירת מחדל: החדשה)
    excTargets() {
      const c = this.cmp; if (!c || !this.layerB.page) return null;
      const vA = this.version, vB = S.P.versions.get(c.vid); if (!vB) return null;
      const lab = (v, isNew, open) => `V${S.verNo(v)} · ${isNew ? tr('החדשה') : tr('הישנה')}${open ? tr(' (הפתוחה)') : tr(' (ההשוואה)')}`;
      const a = { id: vA.id, label: lab(vA, !!c.rev, true) }, b = { id: vB.id, label: lab(vB, !c.rev, false), b: true };
      return c.rev ? [a, b] : [b, a];
    },

    async excCreate(d) {
      if (!canExcEdit()) { UI.toast(tr('אין לך הרשאה לסמן חריגים'), { type: 'error' }); return; }
      const it = this.newItem({ ...d, type: 'rect' });
      it.exc = { no: await nextNo(), status: statusOf('')[0], created: Date.now() };
      // מציגים את המלבן מיד (טיוטה) עד שהחלון נסגר
      this.draft = { ...d, type: 'rect' }; this.renderDraft();
      const targets = this.excTargets();
      const r = await excDialog(it, { isNew: true, targets });
      this.draft = null; this.renderDraft();
      if (!r || r === 'delete' || this.dead) return;
      it.exc = r.exc;
      const toB = targets && targets.find((t) => t.id === r.target && t.b);
      if (toB) {
        const vB = S.P.versions.get(toB.id);
        if (!CS.canMarkPlan(vB.planId)) { UI.toast(tr('אין לך הרשאת סימון בתוכנית ההשוואה'), { type: 'error' }); return; }
        const s = this.layerB.s || 1;
        const nb = { ...it, versionId: vB.id, planId: vB.planId, page: this.cmp.page, pts: it.pts.map((p) => this.excA2B(p)), width: it.width / s, fontSize: it.fontSize / s };
        delete nb.grp;
        await S.putItem('markups', nb);
        this._cmpExcCache = null; this.drawCmpExc();
        UI.toast(tr('החריג #{0} נשמר על V{1}', it.exc.no, S.verNo(vB)));
        return;
      }
      await this.addItem(it);
      if (this.items.markups.includes(it)) { this.select(it, true); this.renderProps(); }
      UI.toast(tr('החריג #{0} נשמר', it.exc.no), { ms: 1800 });
    },

    async excOpen(it) {
      if (!it?.exc) return;
      const ro = !canExcEdit() || !this.canEditItem(it);
      const r = await excDialog(it, { readOnly: ro });
      if (!r || this.dead) return;
      const cur = this.items.markups.find((x) => x.id === it.id); if (!cur) return;
      const before = clone(cur);
      if (r === 'delete') {
        if (!(await UI.confirmBox(tr('למחוק את חריג #{0}?', cur.exc.no), { danger: true, okText: tr('מחק') }))) return;
        await this.setItemState(before, null);
        this.history.push({ before, after: null });
      } else {
        const after = { ...clone(cur), exc: r.exc };
        await this.setItemState(before, after);
        this.history.push({ before, after: clone(after) });
      }
      this.redoStack = []; this.updateUndo(); this.renderProps();
    },
    // חריג של תוכנית ההשוואה (מוצג מעל התצוגה): עריכה ישירה
    async excOpenB(it) {
      const ro = !canExcEdit() || !CS.canMarkPlan(it.planId);
      const r = await excDialog(it, { readOnly: ro });
      if (!r || this.dead) return;
      if (r === 'delete') { if (!(await UI.confirmBox(tr('למחוק את חריג #{0}?', it.exc.no), { danger: true, okText: tr('מחק') }))) return; await S.delItem('markups', it.id); }
      else { const cur = await db.get('markups', it.id); if (cur) { cur.exc = r.exc; await S.putItem('markups', cur); } }
      this._cmpExcCache = null; this.drawCmpExc();
    },

    // ---------- החריגים של תוכנית ההשוואה, מעל התצוגה (קריאה בלבד, נגיעה פותחת) ----------
    async drawCmpExc() {
      if (!this.gCmpExc) { this.gCmpExc = svg('g', { class: 'cmp-exc-ov' }); this.gRot.insertBefore(this.gCmpExc, this.gItems); }
      const g = this.gCmpExc, c = this.cmp;
      this._cmpExcBoxes = [];
      if (!c || !this.layerB.page || !canExc()) { g.textContent = ''; return; }
      if (!this._cmpExcCache || this._cmpExcCache.vid !== c.vid || this._cmpExcCache.page !== c.page) {
        let list = []; try { list = await db.byIndex('markups', 'versionId', c.vid); } catch { /* ignore */ }
        this._cmpExcCache = { vid: c.vid, page: c.page, list: list.filter((x) => x.exc && x.page === c.page && !x.deleted) };
      }
      if (!this.cmp) return;
      g.textContent = '';
      const s = this.layerB.s || 1, cx = this.ctx();
      for (const it of this._cmpExcCache.list) {
        const pts = it.pts.map((p) => this.excB2A(p));
        const node = drawItem({ ...it, id: 'cx-' + it.id, pts, width: it.width * s, fontSize: (it.fontSize || 12) * s, rot: 0 }, cx);
        node.setAttribute('opacity', '0.85');
        g.append(node);
        this._cmpExcBoxes.push({ it, pts });
      }
    },
    cmpExcHit(p) {
      for (const b of this._cmpExcBoxes || []) {
        const xs = b.pts.map((q) => q.x), ys = b.pts.map((q) => q.y), m = 10 / this.scale;
        if (p.x >= Math.min(...xs) - m && p.x <= Math.max(...xs) + m && p.y >= Math.min(...ys) - m && p.y <= Math.max(...ys) + m) return b.it;
      }
      return null;
    },

    // שורת המאפיינים: כלי חריג / חריג נבחר
    excPropsRow(sel) {
      const row = [];
      if (sel && sel.exc) {
        const st = statusOf(sel.exc.status);
        row.push(
          h('button', { class: 'btn sm primary', onclick: () => this.excOpen(sel) }, icon('flag', 16), tr('פרטי חריג #{0}', sel.exc.no || '?')),
          h('span', { class: 'exc-stchip', style: { background: st[2] } }, st[1]),
          h('button', { class: 'btn sm', onclick: () => exportExc([sel], 'send', tr('חריג #{0}', sel.exc.no) + (sel.exc.title ? ' – ' + sel.exc.title : '')) }, icon('send', 16), tr('שלח')));
      } else {
        row.push(h('small', { class: 'hint-inline' }, tr('גררו מלבן סביב האביזר שנוסף / זז (או הקישו עליו). הקשה על חריג קיים בוחרת אותו (גרירה / ידיות), הקשה כפולה פותחת את הפרטים.')));
      }
      row.push(h('button', { class: 'btn sm', onclick: () => exceptionsScreen({ planId: this.planId }) }, icon('list', 16), tr('חריגים בתוכנית')));
      return row;
    },
  });
}
