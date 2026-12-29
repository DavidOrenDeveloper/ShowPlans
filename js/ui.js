// רכיבי ממשק בסיסיים: דיאלוגים, הודעות, תפריטים, בוחרי תיקייה/תוכנית
import { dragModal } from './float.js';
import { t as tr, CHEV_FWD } from './i18n.js';
import { dn, nameVariants } from './names.js';
import { h, icon, natural, norm } from './util.js';
import * as S from './store.js';
import * as FC from './foldercolors.js';
import { pushLayer } from './backstack.js';

let layer = null;
function root() {
  if (!layer) { layer = h('div', { id: 'ui-root' }); document.body.appendChild(layer); }
  return layer;
}

export const uiRoot = () => root();

// ---------- הודעות ----------
export function toast(msg, { type = '', ms = 3200 } = {}) {
  const t = h('div', { class: 'toast ' + type, role: 'status' }, msg);
  root().appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, ms);
  return t;
}

// ---------- דיאלוג ----------
export function openModal({ title, body, buttons = [], wide = false, cancelable = true, className = '', backValue }) { // backValue: הערך שמוחזר בלחיצה על "אחורה" של המכשיר
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  const back = h('div', { class: 'modal-back' });
  const box = h('div', { class: 'modal ' + (wide ? 'wide ' : '') + className, role: 'dialog', 'aria-modal': 'true' });
  const head = title ? h('div', { class: 'modal-head' }, h('h2', {}, title)) : null;
  if (head && cancelable) head.append(h('button', { class: 'icon-btn', 'aria-label': tr('סגור'), onclick: () => m.close(undefined) }, icon('x')));
  if (head) dragModal(box, head);
  const bodyEl = h('div', { class: 'modal-body' }, body);
  const foot = buttons.length ? h('div', { class: 'modal-foot' }) : null;
  let layerH = null;
  let closed = false;
  const m = {
    el: box, body: bodyEl, promise,
    close(v) {
      if (closed) return; closed = true;
      layerH?.release();
      document.removeEventListener('keydown', onKey, true);
      back.classList.remove('show');
      setTimeout(() => back.remove(), 180);
      resolve(v);
    },
  };
  (buttons || []).forEach((b) => {
    const btn = h('button', {
      class: 'btn ' + (b.kind || ''), type: 'button',
      onclick: async () => {
        if (b.onClick) { const r = await b.onClick(m); if (r === false) return; }
        if (!b.keepOpen) m.close(b.value);
      },
    }, b.icon ? icon(b.icon, 18) : null, b.text);
    foot.append(btn);
  });
  box.append(...[head, bodyEl, foot].filter(Boolean));
  back.append(box);
  if (cancelable) back.addEventListener('mousedown', (e) => { if (e.target === back) m.close(undefined); });
  function onKey(e) {
    if (e.key === 'Escape' && cancelable) { e.stopPropagation(); m.close(undefined); }
  }
  document.addEventListener('keydown', onKey, true);
  root().appendChild(back);
  if (cancelable) layerH = pushLayer(() => { layerH = null; m.close(backValue); }); // "אחורה" של אנדרואיד סוגר את החלון
  requestAnimationFrame(() => back.classList.add('show'));
  setTimeout(() => { const f = box.querySelector('[autofocus], input, textarea, select'); if (f && !('ontouchstart' in window)) f.focus(); }, 60);
  return m;
}

export const modal = (opts) => openModal(opts).promise;

export function alertBox(message, { title = tr('הודעה'), okText = tr('הבנתי') } = {}) {
  return modal({ title, body: h('p', { class: 'msg' }, message), buttons: [{ text: okText, kind: 'primary', value: true }] });
}

export async function confirmBox(message, { title = tr('אישור'), okText = tr('אישור'), danger = false, cancelText = tr('ביטול') } = {}) {
  const r = await modal({
    title,
    body: h('p', { class: 'msg' }, message),
    buttons: [{ text: cancelText, value: false }, { text: okText, kind: danger ? 'danger' : 'primary', value: true }],
  });
  return r === true;
}

export function promptBox({ title, label = '', value = '', multiline = false, okText = tr('אישור'), placeholder = '', hint = '' }) {
  const input = multiline
    ? h('textarea', { rows: 4, value, placeholder, autofocus: true })
    : h('input', { type: 'text', value, placeholder, autofocus: true, enterKeyHint: 'done' });
  const body = h('div', { class: 'form' }, label ? h('label', {}, label) : null, input, hint ? h('p', { class: 'hint' }, hint) : null);
  const m = openModal({
    title, body,
    buttons: [
      { text: tr('ביטול'), value: null },
      { text: okText, kind: 'primary', onClick: (mm) => { const v = input.value.trim(); if (!v) { input.focus(); return false; } mm.close(v); return false; } },
    ],
  });
  if (!multiline) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const v = input.value.trim(); if (v) m.close(v); } });
  input.addEventListener('focus', () => input.select?.());
  return m.promise.then((v) => (v === undefined ? null : v));
}

export function askPassword(reason) {
  const input = h('input', { type: 'password', autofocus: true, autocomplete: 'off' });
  const m = openModal({
    title: tr('ה-PDF מוגן בסיסמה'),
    body: h('div', { class: 'form' }, h('label', {}, reason === 2 ? tr('הסיסמה שגויה, נסה שוב') : tr('הזן סיסמה לפתיחת הקובץ')), input),
    buttons: [{ text: tr('ביטול'), value: null }, { text: tr('פתח'), kind: 'primary', onClick: (mm) => { mm.close(input.value); return false; } }],
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') m.close(input.value); });
  return m.promise.then((v) => (v === undefined ? null : v));
}

export function progressBox(title) {
  const bar = h('div', { class: 'bar-fill' });
  const txt = h('div', { class: 'msg' }, '');
  const m = openModal({ title, body: h('div', {}, txt, h('div', { class: 'bar' }, bar)), cancelable: false });
  return {
    set(text, frac) { txt.textContent = text; if (frac != null) bar.style.width = Math.round(frac * 100) + '%'; },
    close() { m.close(); },
  };
}

// ---------- גרירה חופשית של שבב (באצבע) לכל מקום במסך; המיקום נשמר עד סגירת האפליקציה ----------
let chipPos = null;
export function makeDraggable(chip) {
  const place = (x, y) => {
    const w = chip.offsetWidth, hh = chip.offsetHeight;
    x = Math.max(4, Math.min(window.innerWidth - w - 4, x)); y = Math.max(4, Math.min(window.innerHeight - hh - 4, y));
    chip.style.left = x + 'px'; chip.style.top = y + 'px'; chip.style.right = 'auto'; chip.style.bottom = 'auto'; chip.style.insetInlineStart = 'auto';
    chipPos = { x, y };
  };
  if (chipPos) requestAnimationFrame(() => place(chipPos.x, chipPos.y));
  chip.classList.add('drag');
  let st = null;
  chip.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const r = chip.getBoundingClientRect();
    st = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
    try { chip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    chip.classList.add('dragging');
  });
  chip.addEventListener('pointermove', (e) => { if (st && e.pointerId === st.id) { e.preventDefault(); place(e.clientX - st.dx, e.clientY - st.dy); } });
  const end = (e) => { if (st && e.pointerId === st.id) { st = null; chip.classList.remove('dragging'); } };
  chip.addEventListener('pointerup', end); chip.addEventListener('pointercancel', end);
}

// ---------- התקדמות ברקע: שבב קטן שלא חוסם את המסך ----------
// לחיצה על ה-X מבטלת (אם הועבר onCancel). לחיצה בכל מקום אחר באפליקציה ממשיכה לעבוד כרגיל.
export function bgProgress(title, { onCancel } = {}) {
  const txt = h('span', { class: 'bgp-t' }, title);
  const fill = h('div', { class: 'bar-fill' });
  const chip = h('div', { class: 'bgp', role: 'status', title: tr('אפשר לגרור באצבע למקום אחר') }, h('span', { class: 'bgp-grip' }),
    h('div', { class: 'bgp-main' }, h('b', {}, title), txt, h('div', { class: 'bar' }, fill)),
    onCancel ? h('button', { class: 'icon-btn sm', 'aria-label': tr('בטל'), onclick: () => onCancel() }, icon('x', 18)) : null);
  chip.querySelector('.bgp-t').textContent = '';
  root().appendChild(chip);
  makeDraggable(chip);
  document.body.classList.add('bgp-on');
  return {
    set(text, frac) { txt.textContent = text; if (frac != null) fill.style.width = Math.round(frac * 100) + '%'; },
    close() { chip.remove(); if (!document.querySelector('.bgp')) document.body.classList.remove('bgp-on'); },
  };
}

// ---------- תפריט (חלון קטן, ובמובייל – גיליון תחתון) ----------
let closeCurMenu = null;
export function menu(anchor, items) {
  if (closeCurMenu) closeCurMenu();
  document.querySelectorAll('.menu-back').forEach((n) => n.remove());
  const back = h('div', { class: 'menu-back' });
  const box = h('div', { class: 'menu', role: 'menu' });
  let layerH = null;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); layerH?.release(); if (closeCurMenu === close) closeCurMenu = null; };
  closeCurMenu = close;
  function onKey(e) { if (e.key === 'Escape') close(); }
  document.addEventListener('keydown', onKey, true);
  items.filter(Boolean).forEach((it) => {
    if (it.divider) { box.append(h('div', { class: 'menu-div' })); return; }
    box.append(h('button', {
      class: 'menu-item ' + (it.danger ? 'danger' : ''), role: 'menuitem', disabled: !!it.disabled,
      onclick: () => { close(); setTimeout(() => it.onClick && it.onClick(), 0); },
    }, it.iconEl ? it.iconEl : it.icon ? icon(it.icon, 18) : h('span', { class: 'ic' }), h('span', {}, it.label)));
  });
  back.append(box);
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  back.addEventListener('contextmenu', (e) => { e.preventDefault(); close(); });
  root().appendChild(back);
  layerH = pushLayer(() => { layerH = null; close(); }); // "אחורה" סוגר את התפריט
  const narrow = window.innerWidth < 700;
  if (narrow) { box.classList.add('sheet'); return; }
  let x, y;
  if (anchor instanceof Element) { const r = anchor.getBoundingClientRect(); x = r.left; y = r.bottom + 4; }
  else { x = anchor.x; y = anchor.y; }
  const bw = box.offsetWidth, bh = box.offsetHeight;
  x = Math.max(8, Math.min(x, window.innerWidth - bw - 8));
  if (y + bh > window.innerHeight - 8) y = Math.max(8, (anchor instanceof Element ? anchor.getBoundingClientRect().top : y) - bh - 4);
  box.style.left = x + 'px';
  box.style.top = y + 'px';
}

// ---------- בורר תיקייה ----------
// מחזיר { id } (id=null לשורש) או null אם בוטל
// אותו עץ צבעוני כמו בבורר התוכניות: כל תיקייה ראשית בצבע משלה, חיפוש, ופתיחה/סגירה של ענפים
export function folderPicker({ title = tr('בחר תיקייה'), exclude = new Set(), okText = tr('העבר לכאן'), startId = null } = {}) {
  let selected = startId && S.P.folders.has(startId) ? startId : null;
  const open = new Set(S.folderPath(selected).map((f) => f.id));
  let inSearch = new Map(); // בחיפוש: פתיחה/סגירה ידנית של תיקייה
  const q = h('input', { type: 'search', placeholder: tr('חיפוש תיקייה…'), 'aria-label': tr('חיפוש תיקייה…') });
  const list = h('div', { class: 'picker-list tall' });
  const dest = h('div', { class: 'picker-dest', dir: 'auto' });
  function render() {
    const keepTop = list.scrollTop;
    const matcher = S.makeNameMatcher(q.value), colors = FC.fcol().pick;
    // בחיפוש מוצגות התיקיות המתאימות, תיקיות האב שלהן וכל מה שבתוכן
    const build = (pid, all) => S.childFolders(pid).filter((f) => !exclude.has(f.id)).map((f) => {
      const hit = !matcher || matcher(f.name, f.parentId) > 0;
      const folders = build(f.id, all || hit);
      return { f, hit, folders, inner: folders.some((k) => k.hit || k.inner), show: all || hit || folders.some((k) => k.show) };
    }).filter((k) => k.show);
    const root = build(null, !matcher);
    const isOpen = (k) => (matcher ? inSearch.get(k.f.id) ?? k.inner : open.has(k.f.id));
    const set = (id, v) => { if (matcher) inSearch.set(id, v); else if (v) open.add(id); else for (const d of [id, ...descIds(id)]) open.delete(d); };
    const setAll = (v) => { const walk = (a) => a.forEach((k) => { set(k.f.id, v); walk(k.folders); }); walk(root); render(); };
    const rowEl = (id, name, ic, kids, op, count) => {
      const pick = () => { if (kids && (selected === id || !op)) set(id, !op); selected = id; render(); };
      return h('div', { class: 'picker-folder' + (selected === id ? ' sel' : ''), role: 'button', tabindex: 0, 'data-id': id || 'root', 'aria-pressed': String(selected === id), onclick: pick, onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(); list.querySelector('.picker-folder.sel')?.focus(); } } },
        kids ? h('button', { class: 'twisty', type: 'button', 'aria-expanded': String(op), 'aria-label': op ? tr('סגור תיקייה') : tr('פתח תיקייה'), onclick: (e) => { e.stopPropagation(); set(id, !op); render(); } }, icon(op ? 'chevD' : CHEV_FWD, 18)) : h('span', { class: 'twisty' }),
        icon(ic, 18), h('span', { class: 'nm' }, name), selected === id ? icon('check', 18) : null, count ? h('small', {}, String(count)) : null);
    };
    const draw = (nodes, depth, parent, col) => {
      for (const k of nodes) {
        const op = !!k.folders.length && isOpen(k), cc = !colors ? null : depth === 0 ? FC.rootColor(k.f.id) : col;
        const grp = h('div', { class: 'pk-grp' + (op ? ' open' : '') + (colors ? ' tinted' : ''), style: cc ? FC.levelVars(cc, depth) : '' },
          rowEl(k.f.id, dn(k.f.name), 'folder', k.folders.length > 0, op, S.descend(k.f.id).plans.length));
        parent.append(grp);
        if (op) { const body = h('div', { class: 'pk-body' }); grp.append(body); draw(k.folders, depth + 1, body, cc); }
      }
    };
    list.replaceChildren(pickTools(setAll, render), rowEl(null, dn(S.P.project.name) + tr(' (שורש)'), 'home', false, false, 0));
    draw(root, 0, list, null);
    if (matcher && !root.length) list.append(h('p', { class: 'empty-sm' }, tr('לא נמצאו תיקיות')));
    dest.replaceChildren(tr('נבחר: '), h('b', {}, S.pathText(selected)));
    list.scrollTop = keepTop;
  }
  q.addEventListener('input', () => { inSearch = new Map(); render(); });
  render();
  const m = openModal({
    title, body: h('div', {}, q, list, dest), className: 'pick-folder',
    buttons: [{ text: tr('ביטול'), value: null }, { text: okText, kind: 'primary', onClick: (mm) => { mm.close({ id: selected }); return false; } }],
  });
  if (selected) setTimeout(() => list.querySelector('.picker-folder.sel')?.scrollIntoView({ block: 'center' }), 80);
  return m.promise.then((v) => v || null);
}
// סרגל משותף לשני הבוררים: פתח/סגור הכל וצבעי תיקיות
function pickTools(setAll, render) {
  const colCb = h('input', { type: 'checkbox', checked: FC.fcol().pick, onchange: () => { FC.setFcol({ pick: colCb.checked }); render(); } });
  return h('div', { class: 'picker-tools' },
    h('button', { class: 'btn sm', type: 'button', onclick: () => setAll(true) }, tr('פתח הכל')),
    h('button', { class: 'btn sm', type: 'button', onclick: () => setAll(false) }, tr('סגור הכל')),
    h('label', { class: 'check pk-colck' }, colCb, tr('צבעי תיקיות')),
    h('button', { class: 'icon-btn sm', type: 'button', title: tr('שינוי הצבעים'), 'aria-label': tr('שינוי הצבעים'), onclick: () => FC.colorsDialog(render) }, icon('droplet', 18)));
}

// ---------- בורר תוכנית ----------
// רשימת בחירת תיקייה להיקף חיפוש (עץ התיקיות לפי הסדר שלהן באפליקציה)
export function folderScopeSelect(value = '', onChange) {
  const sel = h('select', { 'aria-label': tr('היקף חיפוש'), class: 'scope-sel' }, h('option', { value: '' }, tr('כל הפרויקט')));
  const walk = (pid, depth) => {
    for (const f of S.childFolders(pid)) {
      sel.append(h('option', { value: f.id }, '\u00a0\u00a0'.repeat(depth) + (depth ? '› ' : '') + dn(f.name)));
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  sel.value = S.P.folders.has(value) ? value : '';
  if (onChange) sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}

const descIds = (id) => { const out = []; const walk = (pid) => { for (const f of S.childFolders(pid)) { out.push(f.id); walk(f.id); } }; walk(id); return out; };

// בורר תוכנית: עץ תיקיות באותו סדר כמו באפליקציה, חיפוש ואפשרות לצמצם לתיקייה מסוימת
// startFolderId: נפתח ישר בתיקייה הזו (אפשר להרחיב בבורר "חיפוש ב"); currentId: התוכנית שמוצגת עכשיו (מסומנת)
export function planPicker({ title = tr('בחר תוכנית'), excludeIds = new Set(), startFolderId = null, currentId = null } = {}) {
  const q = h('input', { type: 'search', placeholder: tr('חיפוש תוכנית…') });
  const list = h('div', { class: 'picker-list tall' });
  // העץ נפתח לפי הנתיב של התיקייה ההתחלתית; לכל תיקייה חץ משלה לפתיחה/סגירה (בלי קשר לשדה "חיפוש ב")
  const open = new Set(startFolderId ? [...S.folderPath(startFolderId).map((f) => f.id), startFolderId] : []);
  const closedInSearch = new Set();
  let m;
  const scopeSel = folderScopeSelect('', () => render());
  const LIMIT = 400;
  function render() {
    const keepTop = list.scrollTop;
    list.textContent = '';
    queueMicrotask(() => { list.scrollTop = keepTop; });
    // חיפוש חכם: כמה מילים בכל סדר, גם מול שמות התיקיות שמעל התוכנית ("קומה A חשמל"), ובלי רגישות להבדלים קלים בכתיב
    const matcher = S.makeNameMatcher(q.value), scope = S.scopeSet(scopeSel.value), filtering = !!matcher || !!scope;
    let miss = 0;
    const match = (p) => !excludeIds.has(p.id) && (!scope || scope.has(p.folderId)) && (!matcher || matcher(p.name, p.folderId, miss) > 0);
    const build = (pid) => {
      const folders = S.childFolders(pid).map((f) => ({ f, ...build(f.id) })).filter((k) => k.count > 0);
      const plans = S.plansIn(pid).filter(match);
      return { folders, plans, count: plans.length + folders.reduce((a, k) => a + k.count, 0) };
    };
    let root = build(null);
    if (!root.count && matcher && q.value.trim().split(/\s+/).length >= 3) { miss = 1; root = build(null); } // אין התאמה מלאה: מאפשרים מילה אחת חסרה
    if (!root.count) { list.append(h('p', { class: 'empty-sm' }, tr('לא נמצאו תוכניות'))); return; }
    let shown = 0;
    const isOpen = (id) => (filtering ? !closedInSearch.has(id) : open.has(id));
    const toggle = (id) => {
      if (filtering) closedInSearch.has(id) ? closedInSearch.delete(id) : closedInSearch.add(id);
      else if (open.has(id)) { open.delete(id); for (const d of descIds(id)) open.delete(d); } // סגירת תיקייה סוגרת גם את כל מה שמתחתיה
      else open.add(id);
      render();
    };
    const setAll = (v) => { // פתח / סגור את כל התיקיות
      const walk = (node) => { for (const k of node.folders) { if (v) { open.add(k.f.id); closedInSearch.delete(k.f.id); } else { open.delete(k.f.id); closedInSearch.add(k.f.id); } walk(k); } };
      walk(root); render();
    };
    // עץ מקונן: כל תיקייה פתוחה עוטפת את התוכן שלה בפס צבעוני, כך שרואים מי האחים ולאיזו תיקיית אב הם שייכים.
    // כל תיקייה ראשית מקבלת צבע משלה, וכל מה שבתוכה נשאר באותו צבע ובהיר יותר בכל רמה (foldercolors.js)
    const colors = FC.fcol().pick;
    const draw = (node, depth, parent, col) => {
      for (const k of node.folders) {
        const op = isOpen(k.f.id), cc = !colors ? null : depth === 0 ? FC.rootColor(k.f.id) : col;
        const grp = h('div', { class: 'pk-grp' + (op ? ' open' : '') + (colors ? ' tinted' : ''), style: cc ? FC.levelVars(cc, depth) : '' });
        grp.append(h('div', { class: 'picker-folder', role: 'button', tabindex: 0, 'aria-expanded': String(op), onclick: () => toggle(k.f.id), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(k.f.id); } } },
          h('button', { class: 'twisty', type: 'button', 'aria-expanded': String(op), 'aria-label': op ? tr('סגור תיקייה') : tr('פתח תיקייה'), onclick: (e) => { e.stopPropagation(); toggle(k.f.id); } }, icon(op ? 'chevD' : CHEV_FWD, 18)),
          icon('folder', 18), h('span', { class: 'nm' }, dn(k.f.name)), h('small', {}, String(k.count))));
        parent.append(grp);
        if (op) { const body = h('div', { class: 'pk-body' }); grp.append(body); draw(k, depth + 1, body, cc); }
      }
      for (const p of node.plans) {
        if (shown++ >= LIMIT) return;
        parent.append(h('button', { class: 'picker-plan' + (p.id === currentId ? ' cur' : ''), type: 'button', style: colors ? FC.stripPad() : '', onclick: () => m.close(p) },
          colors ? FC.strip(p.folderId) : null, icon(p.id === currentId ? 'check' : 'file', 18), h('span', { class: 'col' }, h('b', {}, dn(p.name)), filtering ? h('small', {}, S.planPathText(p)) : null)));
      }
    };
    list.append(pickTools(setAll, render));
    draw(root, 0, list, null);
    if (shown > LIMIT) list.append(h('p', { class: 'empty-sm' }, tr('מוצגות {0} תוצאות ראשונות. צמצמו בחיפוש או בתיקייה.', LIMIT)));
  }
  q.addEventListener('input', render);
  render();
  m = openModal({ title, body: h('div', {}, q, h('div', { class: 'scope-row' }, h('span', {}, tr('חיפוש ב:')), scopeSel), list), buttons: [{ text: tr('ביטול'), value: null }] });
  if (currentId) setTimeout(() => list.querySelector('.picker-plan.cur')?.scrollIntoView({ block: 'center' }), 80);
  return m.promise.then((v) => v || null);
}
