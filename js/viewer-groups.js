// קבוצות סימונים: לכל סימון ומדידה יכולה להיות קבוצה עם שם (למשל "לוחות חשמל", "שקעים").
// בוחרים אילו קבוצות להציג (כולן / אחת / כמה), ובאיזו קבוצה מסמנים עכשיו. קבוצות מוסתרות לא מוצגות,
// לא נבחרות, לא נמחקות במחק, לא מודפסות ולא נכנסות לייצוא – כמו שכבה כבויה.
// שם הקבוצה נשמר על הסימון עצמו (שדה grp), ולכן עובר לענן, לגיבוי ולעובדים שהסימונים שותפו איתם.
// מה מוצג ובאיזו קבוצה מסמנים נשמר במכשיר, לכל תוכנית בנפרד.
import { t as tr } from './i18n.js';
import { h, icon, clone, natural } from './util.js';
import * as UI from './ui.js';
import * as SH from './item-share-ui.js';

const KEY = 'plans.mgroups';
const MAX_NAME = 40;
const loadAll = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } };
const GROUPED = (it) => it && (it.layer === 'markups' || it.layer === 'measurements');
const gOf = (it) => (it && it.grp) || '';
const label = (g) => g || tr('ללא קבוצה');
const TYPE_NAME = { pen: 'עט', line: 'קו', polyline: 'קו נקודות', arrow: 'חץ', rect: 'מלבן', ellipse: 'עיגול', text: 'טקסט', highlight: 'הדגשה', measure: 'מרחק', area: 'שטח', path: 'מסלול', circle: 'מעגל' };

export function installGroups(V) {
  Object.assign(V.prototype, {
    // ---------- מצב (במכשיר, לכל תוכנית) ----------
    grpSt() {
      if (!this._grp || this._grp.planId !== this.planId) {
        const s = loadAll()[this.planId] || {};
        this._grp = { planId: this.planId, order: Array.isArray(s.order) ? s.order : [], hidden: new Set(Array.isArray(s.hidden) ? s.hidden : []), active: typeof s.active === 'string' ? s.active : '' };
      }
      return this._grp;
    },
    grpSave() {
      const st = this.grpSt(), all = loadAll();
      all[this.planId] = { order: st.order, hidden: [...st.hidden], active: st.active };
      try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* ignore */ }
    },
    grpOn(g) { return !this.grpSt().hidden.has(g || ''); },
    // מצב הקבוצות נשמר גם בהיסטוריית הביטול, כדי ש"בטל" אחרי שינוי שם / העברה / מחיקה יחזיר גם את רשימת הקבוצות
    grpSnap() { const st = this.grpSt(); return { order: [...st.order], hidden: [...st.hidden], active: st.active }; },
    grpRestore(sn) { if (!sn) return; const st = this.grpSt(); st.order = [...sn.order]; st.hidden = new Set(sn.hidden); st.active = sn.active; this.grpSave(); this.grpSync(true); this.renderItems(); this.renderProps(); },
    grpRecord(entry, before) {
      const e = entry || { multi: [] };
      e.grpSt = { before, after: this.grpSnap() };
      if (!entry) { this.history.push(e); this.redoStack = []; this.updateUndo(); }
    },
    grpItems() { return [...this.items.markups, ...this.items.measurements].filter((it) => this.itemShownAuthor(it)); },
    // "ללא קבוצה" תמיד ראשונה, אחריה הקבוצות לפי סדר היצירה, ואחריהן קבוצות שהגיעו מסימונים (למשל של עובד)
    grpNames() {
      const st = this.grpSt(), seen = new Set(st.order);
      const extra = [...new Set(this.grpItems().map(gOf).filter((g) => g && !seen.has(g)))].sort(natural);
      return ['', ...st.order, ...extra];
    },
    grpActive() {
      const a = this.grpSt().active;
      return a && this.grpNames().includes(a) ? a : '';
    },
    grpCounts() {
      const m = new Map();
      for (const it of this.grpItems()) {
        const c = m.get(gOf(it)) || { all: 0, page: 0 };
        c.all++; if (it.page === this.pageNum) c.page++;
        m.set(gOf(it), c);
      }
      return m;
    },
    grpFiltered() { const st = this.grpSt(); return this.grpNames().some((g) => st.hidden.has(g)); },

    // ---------- שינויים ----------
    grpChanged() { this.grpSave(); this.renderItems(); this.renderProps(); this.grpSync(true); },
    grpSetVisible(g, on) { const st = this.grpSt(); if (on) st.hidden.delete(g); else st.hidden.add(g); if (!on && this.selected && GROUPED(this.selected) && gOf(this.selected) === g) this.selected = null; this.grpChanged(); },
    grpShowAll(on) {
      const st = this.grpSt();
      if (on) st.hidden.clear(); else for (const g of this.grpNames()) st.hidden.add(g);
      if (!on) this.selected = null;
      this.grpChanged();
    },
    grpSolo(g) {
      const st = this.grpSt();
      for (const x of this.grpNames()) { if (x === g) st.hidden.delete(x); else st.hidden.add(x); }
      if (this.selected && GROUPED(this.selected) && gOf(this.selected) !== g) this.selected = null;
      this.grpChanged();
    },
    grpSetActive(g, { quiet = false } = {}) {
      const st = this.grpSt();
      st.active = g;
      if (st.hidden.has(g)) st.hidden.delete(g); // מסמנים בקבוצה = רואים אותה
      this.grpChanged();
      if (!quiet) UI.toast(tr('סימונים חדשים ייכנסו ל: {0}', label(g)), { ms: 1800 });
    },
    grpValid(name, except) {
      const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, MAX_NAME);
      if (!n) return { err: tr('צריך לתת שם לקבוצה') };
      const dup = this.grpNames().find((g) => g && g !== except && g.toLowerCase() === n.toLowerCase());
      return { name: n, dup };
    },
    async grpCreate() {
      const v = await UI.promptBox({ title: tr('קבוצת סימונים חדשה'), placeholder: tr('למשל: לוחות חשמל, שקעים, תיקונים'), okText: tr('צור'), hint: tr('אחרי היצירה כל סימון ומדידה חדשים ייכנסו לקבוצה הזו, עד שתבחרו קבוצה אחרת.') });
      if (v == null) return null;
      const r = this.grpValid(v);
      if (r.err) { UI.toast(r.err, { type: 'error' }); return null; }
      if (r.dup) { this.grpSetActive(r.dup); return r.dup; }
      const st = this.grpSt();
      st.order.push(r.name);
      this.grpSetActive(r.name, { quiet: true });
      UI.toast(tr('נוצרה הקבוצה "{0}". מה שתסמנו עכשיו ייכנס אליה.', r.name), { ms: 3000 });
      return r.name;
    },
    // משנה קבוצה לכמה פריטים יחד (to = שם / '' ללא קבוצה / null מחיקה). פעולה אחת לביטול (Ctrl+Z)
    grpRetag(items, to) { return this.grpEdit(items, to === null ? null : (x) => { if (to) x.grp = to; else delete x.grp; }); },
    // שינוי כמה פריטים יחד (mut = פונקציה שמשנה עותק / null מחיקה). פעולה אחת לביטול
    async grpEdit(items, mut) {
      const entries = [];
      for (const it of items) {
        if (!this.canEditItem(it)) continue;
        let after = null;
        if (mut) { after = clone(it); mut(after); }
        entries.push({ before: clone(it), after });
      }
      for (const e of entries) await this.setItemState(e.before, e.after);
      let entry = null;
      if (entries.length) { entry = { multi: entries }; this.history.push(entry); this.redoStack = []; this.updateUndo(); }
      return { done: entries.length, locked: items.length - entries.length, entry };
    },
    grpMembers(g) { return [...this.items.markups, ...this.items.measurements].filter((it) => gOf(it) === g); },
    async grpRename(g) {
      const v = await UI.promptBox({ title: tr('שינוי שם קבוצה'), value: g, okText: tr('שמור') });
      if (v == null) return;
      const r = this.grpValid(v, g);
      if (r.err) { UI.toast(r.err, { type: 'error' }); return; }
      if (r.name === g) return;
      const target = r.dup || r.name;
      if (r.dup && !(await UI.confirmBox(tr('כבר יש קבוצה בשם "{0}". לאחד את שתי הקבוצות?', r.dup), { okText: tr('אחד') }))) return;
      const st = this.grpSt(), wasHidden = st.hidden.has(g), snap = this.grpSnap();
      const { locked, entry } = await this.grpRetag(this.grpMembers(g), target);
      if (!r.dup) { const i = st.order.indexOf(g); if (i >= 0) st.order[i] = target; else st.order.push(target); if (wasHidden) st.hidden.add(target); }
      if (!locked) { st.order = st.order.filter((x) => x !== g || x === target); st.hidden.delete(g); }
      if (st.active === g) st.active = target;
      this.grpChanged(); this.grpRecord(entry, snap);
      UI.toast(locked ? tr('השם שונה. {0} סימונים של אחרים נשארו בשם הקודם (אין הרשאת עריכה).', locked) : tr('השם שונה ל"{0}"', target), { ms: locked ? 5000 : 2000 });
    },
    async grpMoveAll(g) {
      const members = this.grpMembers(g);
      if (!members.length) { UI.toast(tr('אין סימונים בקבוצה הזו')); return; }
      const to = await this.grpPickTarget(tr('להעביר {0} סימונים מ"{1}" אל:', members.length, label(g)), g);
      if (to == null) return;
      const snap = this.grpSnap();
      const { done, locked, entry } = await this.grpRetag(members, to);
      const st = this.grpSt(); st.hidden.delete(to);
      this.grpChanged(); this.grpRecord(entry, snap);
      UI.toast(locked ? tr('הועברו {0} סימונים. {1} סימונים של אחרים לא הועברו (אין הרשאת עריכה).', done, locked) : tr('הועברו {0} סימונים אל "{1}"', done, label(to)), { ms: locked ? 5000 : 2500 });
    },
    // חלון בחירת קבוצת יעד (כולל יצירת קבוצה חדשה). מחזיר שם / '' / null (ביטול)
    grpPickTarget(title, except) {
      return new Promise((resolve) => {
        let done = false;
        const fin = (v) => { if (done) return; done = true; m.close(true); resolve(v); };
        const list = h('div', { class: 'grp-pick' }, ...this.grpNames().filter((g) => g !== except).map((g) => h('button', { type: 'button', class: 'btn', onclick: () => fin(g) }, icon(g ? 'layers' : 'minus', 18), label(g))),
          h('button', { type: 'button', class: 'btn', onclick: async () => {
            const v = await UI.promptBox({ title: tr('קבוצת סימונים חדשה'), okText: tr('צור') });
            if (v == null) return;
            const r = this.grpValid(v); if (r.err) { UI.toast(r.err, { type: 'error' }); return; }
            if (!r.dup) this.grpSt().order.push(r.name);
            fin(r.dup || r.name);
          } }, icon('plus', 18), tr('קבוצה חדשה…')));
        const m = UI.openModal({ title, body: list, buttons: [{ text: tr('ביטול'), value: null }] });
        m.promise.then(() => { if (!done) { done = true; resolve(null); } });
      });
    },
    async grpDelete(g) {
      const members = this.grpMembers(g), st = this.grpSt(), snap = this.grpSnap();
      let entry = null;
      if (members.length) {
        const act = await UI.modal({
          title: tr('מחיקת הקבוצה "{0}"', g),
          body: h('p', { class: 'msg' }, tr('בקבוצה יש {0} סימונים ומדידות. מה לעשות איתם?', members.length)),
          buttons: [{ text: tr('ביטול'), value: null }, { text: tr('השאר אותם בלי קבוצה'), value: 'keep' }, { text: tr('מחק גם אותם'), kind: 'danger', icon: 'trash', value: 'del' }],
        });
        if (!act) return;
        const r = await this.grpRetag(members, act === 'del' ? null : ''), { done, locked } = r; entry = r.entry;
        if (locked) UI.toast(tr('{0} סימונים של אחרים לא שונו (אין הרשאת עריכה). הקבוצה תמשיך להופיע בגללם.', locked), { ms: 5000 });
        else UI.toast(act === 'del' ? tr('הקבוצה נמחקה עם {0} סימונים (אפשר לבטל ב"בטל")', done) : tr('הקבוצה נמחקה. הסימונים עברו ל"ללא קבוצה"'), { ms: 3000 });
        if (act === 'keep') st.hidden.delete('');
      }
      st.order = st.order.filter((x) => x !== g);
      st.hidden.delete(g);
      if (st.active === g) st.active = '';
      this.grpChanged(); this.grpRecord(entry, snap);
    },

    // ---------- סרגל המאפיינים: באיזו קבוצה מסמנים / באיזו קבוצה הסימון הנבחר ----------
    grpChip(sel, tool) {
      const DRAW = sel ? GROUPED(sel) : ['pen', 'line', 'polyline', 'arrow', 'rect', 'ellipse', 'text', 'highlight', 'measure', 'area', 'path', 'arc', 'circle'].includes(tool);
      if (!DRAW) return null;
      const g = sel ? gOf(sel) : this.grpActive();
      return h('button', { class: 'btn sm grp-chip' + (g ? ' set' : ''), title: sel ? tr('הקבוצה של הסימון הנבחר (לחצו להעברה)') : tr('לאיזו קבוצה ייכנסו הסימונים החדשים'), onclick: (e) => this.grpQuickMenu(e.currentTarget, sel) },
        icon('layers', 16), h('span', { class: 'grp-chip-t' }, (sel ? tr('בקבוצה: ') : tr('מסמן ב: ')) + label(g)), icon('chevD', 14));
    },
    grpQuickMenu(anchor, sel) {
      const cur = sel ? gOf(sel) : this.grpActive(), st = this.grpSt();
      const pick = async (g) => {
        if (!sel) { this.grpSetActive(g); return; }
        if (g === gOf(sel)) return;
        st.hidden.delete(g); this.grpSave();
        await this.modifySelected((it) => { if (g) it.grp = g; else delete it.grp; });
        this.grpSync(true);
        UI.toast(tr('הסימון הועבר אל "{0}"', label(g)), { ms: 1800 });
      };
      UI.menu(anchor, [
        ...this.grpNames().map((g) => ({ label: label(g) + (st.hidden.has(g) ? tr(' (מוסתרת)') : ''), icon: g === cur ? 'check' : null, onClick: () => pick(g) })),
        { divider: true },
        { label: tr('קבוצה חדשה…'), icon: 'plus', onClick: async () => {
          if (!sel) { await this.grpCreate(); return; }
          const v = await UI.promptBox({ title: tr('קבוצת סימונים חדשה'), okText: tr('צור') });
          if (v == null) return;
          const r = this.grpValid(v); if (r.err) { UI.toast(r.err, { type: 'error' }); return; }
          if (!r.dup) st.order.push(r.name);
          await pick(r.dup || r.name);
        } },
        { label: tr('ניהול קבוצות והצגה…'), icon: 'sliders', onClick: () => this.openPanel('groups') },
      ]);
    },

    // ---------- לוח הקבוצות (בצד התוכנית, בלי להסתיר אותה) ----------
    grpPanel(close) {
      this.gxOpen = this.gxOpen || new Set();
      this.gxSel = this.gxSel || new Set();
      this.grpBox = h('div', { class: 'grp-list' });
      this.grpFoot = h('div', { class: 'grp-foot' });
      this._grpSig = '';
      this.panel.append(h('div', { class: 'pn-head' }, h('b', {}, tr('קבוצות סימונים')), close),
        h('p', { class: 'hint grp-hint' }, tr('סמנו אילו קבוצות להציג. סימונים ומדידות חדשים נכנסים לקבוצה שכפתור העט שלה כתום.')),
        h('div', { class: 'grp-bulk' },
          h('button', { class: 'btn sm', onclick: () => this.grpShowAll(true) }, icon('eye', 16), tr('הצג הכול')),
          h('button', { class: 'btn sm', onclick: () => this.grpShowAll(false) }, icon('eyeOff', 16), tr('הסתר הכול'))),
        this.grpBox, this.grpFoot);
      this.grpSync(true);
    },
    grpPaint() {
      if (!this.grpBox) return;
      const st = this.grpSt(), cnt = this.grpCounts(), act = this.grpActive();
      const rows = this.grpNames().map((g) => {
        const on = !st.hidden.has(g), c = cnt.get(g) || { all: 0, page: 0 };
        const cb = h('input', { type: 'checkbox', checked: on, 'aria-label': tr('הצג את {0}', label(g)), onchange: () => this.grpSetVisible(g, cb.checked) });
        const meta = c.all ? (c.page !== c.all ? tr('{0} · {1} בעמוד הזה', c.all, c.page) : c.all === 1 ? tr('סימון אחד') : tr('{0} סימונים', c.all)) : tr('ריקה');
        const open = this.gxOpen.has(g);
        const row = h('div', { class: 'grp-row' + (on ? '' : ' off') + (g === act ? ' act' : '') + (g ? '' : ' none') + (open ? ' open' : ''), 'data-g': g || '' },
          h('button', { class: 'icon-btn sm grp-exp', 'aria-expanded': open ? 'true' : 'false', 'aria-label': tr('רשימת הסימונים בקבוצה'), title: tr('רשימת הסימונים בקבוצה'), disabled: !c.all, onclick: () => this.gxToggle(g) }, icon(open ? 'chevD' : (document.dir === 'rtl' ? 'chevL' : 'chevR'), 16)),
          h('label', { class: 'grp-vis' }, cb),
          h('button', { class: 'grp-name', title: on ? tr('לחצו להסתרה') : tr('לחצו להצגה'), onclick: () => this.grpSetVisible(g, !on) },
            h('b', {}, label(g)), h('small', {}, meta)),
          h('button', { class: 'icon-btn sm grp-act' + (g === act ? ' on' : ''), title: g === act ? tr('מסמנים בקבוצה הזו עכשיו') : tr('סמן מעכשיו בקבוצה הזו'), 'aria-label': tr('סמן בקבוצה הזו'), onclick: () => this.grpSetActive(g) }, icon('pen', 18)),
          h('button', { class: 'icon-btn sm', 'aria-label': tr('אפשרויות'), onclick: (e) => this.grpRowMenu(e.currentTarget, g, c.all) }, icon('more', 18)));
        return open && c.all ? h('div', { class: 'grp-wrap' }, row, this.gxList(g)) : row;
      });
      this.grpBox.replaceChildren(...rows);
      const foot = [h('button', { class: 'btn primary', onclick: () => this.grpCreate() }, icon('plus', 18), tr('קבוצה חדשה'))];
      if (this.canShareHere() && this.grpNames().length > 1) foot.push(h('button', { class: 'btn sm', onclick: () => SH.shareDialog(this, { preset: act ? 'g:' + act : undefined }) }, icon('users', 16), tr('שיתוף קבוצה עם עובדים…')));
      foot.push(h('button', { class: 'btn sm', onclick: () => this.layersDialog() }, icon('layers', 16), tr('שכבות: סימונים / מדידות / קישורים')));
      if (this.grpNames().length === 1) foot.unshift(h('p', { class: 'hint' }, tr('עדיין אין קבוצות. צרו קבוצה (למשל "לוחות חשמל"), סמנו, ואחר כך צרו קבוצה נוספת ("שקעים"). כך כל סוג סימון על אותה תוכנית יוצג או יוסתר בנפרד.')));
      this.grpFoot.replaceChildren(...foot);
    },
    // פתיחה/סגירה של קבוצה. הכותרת צפה למעלה בזמן הגלילה, ובסגירה היא נשארת באותו מקום על המסך
    gxToggle(g) {
      const row = () => [...this.grpBox.querySelectorAll('.grp-row')].find((n) => n.dataset.g === (g || ''));
      const top = row()?.getBoundingClientRect().top;
      if (!this.gxOpen.delete(g)) this.gxOpen.add(g);
      this.grpSync(true);
      const n = row();
      if (n && top != null) this.grpBox.scrollTop += n.getBoundingClientRect().top - top;
    },
    // ---------- רשימת הסימונים בתוך קבוצה (נפתחת בחץ) ----------
    // מספור לפי סדר היצירה בתוך הקבוצה; שם = תווית (title) אם יש, ותמיד גם סוג הסימון
    gxMembers(g) {
      return this.grpItems().filter((it) => gOf(it) === g).sort((a, b) => (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
    },
    gxList(g) {
      const list = this.gxMembers(g), ids = new Set(list.map((it) => it.id));
      const sel = list.filter((it) => this.gxSel.has(it.id)), allOn = sel.length === list.length;
      const allCb = h('input', { type: 'checkbox', checked: allOn, 'aria-label': tr('בחר הכל'), onchange: () => { for (const id of ids) { if (allCb.checked) this.gxSel.add(id); else this.gxSel.delete(id); } this.grpSync(true); } });
      allCb.indeterminate = sel.length > 0 && !allOn;
      const bar = h('div', { class: 'gx-bar' + (sel.length ? ' on' : '') }, h('label', { class: 'chip-check' }, allCb, tr('בחר הכל ({0})', list.length)),
        ...(sel.length ? [
          h('button', { class: 'btn sm', onclick: () => this.gxRename(sel) }, icon('edit', 16), tr('שם…')),
          h('button', { class: 'btn sm', onclick: () => this.gxMove(sel, g) }, icon('move', 16), tr('העבר…')),
          h('button', { class: 'btn sm danger', onclick: () => this.gxDelete(sel) }, icon('trash', 16), tr('מחק')),
        ] : [h('small', { class: 'hint-inline' }, tr('לחיצה על סימון מעבירה אליו בתוכנית'))]));
      const rows = list.map((it, i) => {
        const on = this.gxSel.has(it.id), type = tr(TYPE_NAME[it.type] || it.type);
        const cb = h('input', { type: 'checkbox', checked: on, 'aria-label': tr('בחירה'), onclick: (e) => e.stopPropagation(), onchange: () => { if (cb.checked) this.gxSel.add(it.id); else this.gxSel.delete(it.id); this.grpSync(true); } });
        const txt = it.type === 'text' ? String(it.text || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
        const meta = [type, txt ? '"' + txt + '"' : '', this.numPages > 1 ? tr('עמוד {0}', it.page) : ''].filter(Boolean).join(' · ');
        const ed = this.canEditItem(it) ? h('button', { class: 'icon-btn sm ml-ed', 'aria-label': tr('תווית לסימון'), title: tr('תווית לסימון'), onclick: (e) => { e.stopPropagation(); this.gxRename([it]); } }, icon('edit', 15)) : null;
        const go = () => this.gxGo(it);
        return h('div', { class: 'ml-row gx-row' + (this.selected?.id === it.id ? ' cur' : '') + (on ? ' sel' : ''), role: 'button', tabindex: 0, onclick: go, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) go(); } },
          cb, h('span', { class: 'ml-no', style: { background: it.color || '#1f2933' } }, '#' + (i + 1)),
          h('span', { class: 'ml-t' }, h('b', {}, it.title || type + ' ' + (i + 1)), h('small', {}, meta)), ed);
      });
      return h('div', { class: 'gx-list' }, bar, ...rows);
    },
    async gxGo(it) {
      if (!this.grpOn(gOf(it))) { this.grpSt().hidden.delete(gOf(it)); this.grpChanged(); }
      await this.measGo(it);
    },
    gxDone(r, n) {
      for (const id of [...this.gxSel]) if (!this.items.markups.some((x) => x.id === id) && !this.items.measurements.some((x) => x.id === id)) this.gxSel.delete(id);
      if (r.locked) UI.toast(tr('{0} סימונים של אחרים לא שונו (אין הרשאת עריכה)', r.locked), { type: 'error', ms: 4000 });
      else if (n) UI.toast(n, { ms: 2000 });
      this.grpSync(true);
    },
    // תווית (שם) לסימון אחד או לכמה. ריק = בלי תווית. אופציונלי: מספר רץ לפי הסדר ("דירה 1", "דירה 2"…)
    async gxRename(list) {
      const known = [...new Set(this.grpItems().map((x) => x.title).filter(Boolean))].sort(natural);
      const cur = list.every((it) => (it.title || '') === (list[0].title || '')) ? list[0].title || '' : '';
      const input = h('input', { type: 'text', value: cur, placeholder: tr('למשל: דירה 3, ממ"ד, חדר משאבות'), list: 'gx-names', enterKeyHint: 'done', maxLength: 80 });
      const numCb = h('input', { type: 'checkbox' });
      const body = h('div', { class: 'form' },
        h('label', {}, list.length > 1 ? tr('תווית ל-{0} הסימונים הנבחרים', list.length) : tr('תווית לסימון')),
        input, h('datalist', { id: 'gx-names' }, known.map((x) => h('option', { value: x }))),
        list.length > 1 ? h('label', { class: 'chip-check' }, numCb, tr('הוסף מספר רץ לפי הסדר (1, 2, 3…)')) : null,
        h('p', { class: 'hint' }, tr('תווית ריקה = בלי תווית (ברשימה יופיעו הסוג והמספר).')));
      const fin = (mm) => mm.close({ v: input.value.trim(), num: numCb.checked });
      const m = UI.openModal({ title: tr('תווית לסימון'), body, buttons: [{ text: tr('ביטול'), value: null }, { text: tr('שמור'), kind: 'primary', onClick: (mm) => { fin(mm); return false; } }] });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fin(m); } });
      setTimeout(() => { input.focus(); input.select(); }, 50);
      const r = await m.promise;
      if (!r) return;
      const sorted = [...list].sort((a, b) => (a.created || 0) - (b.created || 0) || String(a.id).localeCompare(String(b.id)));
      const seq = new Map(sorted.map((it, i) => [it.id, i + 1]));
      const res = await this.grpEdit(list, (x) => { const v = r.num && list.length > 1 ? (r.v ? r.v + ' ' : '') + seq.get(x.id) : r.v; if (v) x.title = v; else delete x.title; });
      this.gxDone(res);
    },
    async gxMove(list, from) {
      const to = await this.grpPickTarget(tr('להעביר {0} סימונים אל:', list.length), from);
      if (to == null) return;
      const snap = this.grpSnap(), res = await this.grpRetag(list, to);
      for (const it of list) this.gxSel.delete(it.id);
      this.grpSt().hidden.delete(to); this.gxOpen.add(to);
      this.grpChanged(); this.grpRecord(res.entry, snap);
      this.gxDone(res, tr('הועברו {0} סימונים אל "{1}"', res.done, label(to)));
    },
    async gxDelete(list) {
      if (!(await UI.confirmBox(tr('למחוק {0} סימונים? אפשר לבטל עם "בטל".', list.length), { okText: tr('מחק'), danger: true }))) return;
      const res = await this.grpEdit(list, null);
      this.gxDone(res, tr('נמחקו {0} סימונים', res.done));
    },

    grpRowMenu(anchor, g, n) {
      UI.menu(anchor, [
        { label: tr('הצג רק את הקבוצה הזו'), icon: 'eye', onClick: () => this.grpSolo(g) },
        { label: tr('סמן מעכשיו בקבוצה הזו'), icon: 'pen', onClick: () => this.grpSetActive(g) },
        g ? { label: tr('שנה שם'), icon: 'edit', onClick: () => this.grpRename(g) } : null,
        n ? { label: tr('העבר את הסימונים לקבוצה אחרת…'), icon: 'move', onClick: () => this.grpMoveAll(g) } : null,
        n && this.canShareHere() ? { label: tr('שיתוף הקבוצה עם עובדים…'), icon: 'users', onClick: () => SH.shareDialog(this, { preset: 'g:' + g }) } : null,
        g ? { divider: true } : null,
        g ? { label: tr('מחק קבוצה…'), icon: 'trash', danger: true, onClick: () => this.grpDelete(g) } : null,
      ]);
    },
    // נקרא אחרי כל ציור: מעדכן את הסימון על כפתור "קבוצות" ואת הלוח (רק אם משהו השתנה)
    grpSync(force) {
      if (this.grpBtn) this.grpBtn.classList.toggle('filtered', this.grpFiltered());
      if (this.panelMode !== 'groups' || !this.grpBox || this.panel.classList.contains('hidden')) return;
      const st = this.grpSt(), cnt = this.grpCounts(), op = this.gxOpen || new Set();
      const det = op.size ? [this.selected?.id, [...(this.gxSel || [])], this.numPages, this.grpItems().filter((it) => op.has(gOf(it))).map((it) => [it.id, gOf(it), it.title, it.type, it.page, it.text, it.color, this.canEditItem(it)])] : 0;
      const sig = JSON.stringify([this.grpNames(), [...st.hidden], this.grpActive(), [...cnt.entries()], this.canShareHere(), [...op], det]);
      if (!force && sig === this._grpSig) return;
      this._grpSig = sig;
      this.grpPaint();
    },
  });
}
