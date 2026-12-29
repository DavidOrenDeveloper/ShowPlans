// צבע לכל תיקייה ראשית: פס בתוצאות החיפוש, ועץ התיקיות בבחירת תוכנית. הכול נשמר במכשיר (prefs.fcol) וניתן לשינוי.
import { t as tr } from './i18n.js';
import { h, icon } from './util.js';
import { prefs, savePrefs } from './prefs.js';
import { dn } from './names.js';
import * as S from './store.js';
import * as UI from './ui.js';

const PALETTE = ['#2f7fe0', '#f08a1d', '#2faa4f', '#9250d8', '#e2474b', '#12a7a7', '#d9b400', '#e055a8', '#9a6a43', '#86b817', '#4a5bd0', '#6f8496'];
const oldPick = () => { try { return localStorage.getItem('plans.pickColors') !== '0'; } catch { return true; } };
const DEF = { search: true, pick: true, width: 8, light: 65, top: 70, diff: 42 };
// search = פס בחיפוש, pick = צבעים בבורר, width = עובי הפס, light = עוצמת הפס, top = עוצמת התיקייה הראשית, diff = כמה כל רמה בהירה מזו שמעליה
export const fcol = () => ({ ...DEF, pick: oldPick(), ...(prefs.fcol || {}) });
export function setFcol(o) { prefs.fcol = { ...(prefs.fcol || {}), ...o }; savePrefs(); }

const rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
const mix = (c, pct) => rgb(c).map((v) => Math.round(255 + (v - 255) * Math.max(0, Math.min(100, pct)) / 100));
const css = (a) => `rgb(${a.join(',')})`;
const ink = (a) => (a[0] * 0.299 + a[1] * 0.587 + a[2] * 0.114 < 125 ? '#fff' : 'var(--ink)');

// צבע התיקייה הראשית: מה שהמשתמש בחר, אחרת צבע פנוי מהרשימה. השיוך נשמר, כדי שהצבע לא ישתנה כשממיינים או מוסיפים תיקיות
export function rootColor(rootId) {
  const f = prefs.fcol || {};
  if (f.map && f.map[rootId]) return f.map[rootId];
  let auto = f.auto || {};
  if (auto[rootId] === undefined) {
    auto = { ...auto };
    const roots = S.childFolders(null).map((x) => x.id), used = new Set(roots.map((id) => auto[id]));
    for (const id of roots.includes(rootId) ? roots : [rootId]) if (auto[id] === undefined) { let i = 0; while (used.has(i)) i++; auto[id] = i; used.add(i); }
    setFcol({ auto });
  }
  return PALETTE[auto[rootId] % PALETTE.length];
}
const rootOf = (folderId) => S.folderPath(folderId)[0] || null;

// פס צבע לשורת תוצאה. תוכנית שלא נמצאת בתוך תיקייה: בלי פס
export function strip(folderId) {
  const r = folderId && rootOf(folderId); if (!r) return null;
  const f = fcol();
  return h('span', { class: 'fc-strip', title: dn(r.name), style: `width:${f.width}px;background:${css(mix(rootColor(r.id), f.light))}` });
}
export const stripPad = () => `--fcw:${fcol().width}px`;

// משתני הצבע של תיקייה בעץ לפי העומק שלה
export function levelVars(color, depth) {
  const f = fcol(), p = f.top * Math.pow(1 - f.diff / 100, depth), bg = mix(color, p);
  return `--fb:${css(bg)};--fi:${ink(bg)};--fr:${css(mix(color, Math.max(p + 25, 40)))};--fs:${css(mix(color, p * 0.12))}`;
}

// חלון ההגדרות. onChange נקרא אחרי כל שינוי, כדי שהמסך שמתחת יתעדכן מיד
export function colorsDialog(onChange = () => {}) {
  const body = h('div', { class: 'stack' });
  const list = h('div', { class: 'stack' }), demo = h('div', { class: 'fc-demo' });
  const apply = (o) => { setFcol(o); paint(); onChange(); };
  const chk = (k, text) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: fcol()[k], onchange: (e) => apply({ [k]: e.target.checked }) }), text);
  const range = (k, text, min, max, unit) => {
    const out = h('b', { dir: 'ltr' }, fcol()[k] + unit);
    return h('label', { class: 'fc-range' }, h('span', {}, text), h('input', { type: 'range', min, max, value: fcol()[k], 'aria-label': text, oninput: (e) => { out.textContent = e.target.value + unit; apply({ [k]: +e.target.value }); } }), out);
  };
  const paint = () => {
    const roots = S.childFolders(null), c = roots.length ? rootColor(roots[0].id) : PALETTE[0], f = fcol();
    demo.replaceChildren(...[tr('תיקייה ראשית'), tr('תת-תיקייה'), tr('רמה שלישית'), tr('רמה רביעית')].map((t, d) => h('div', { class: 'fc-lvl', style: levelVars(c, d) + `;margin-inline-start:${d * 16}px` }, t)));
    list.querySelectorAll('.fc-strip').forEach((s) => { s.style.width = f.width + 'px'; s.style.background = css(mix(rootColor(s.dataset.id), f.light)); });
  };
  const build = () => {
    list.replaceChildren(...S.childFolders(null).map((r) => {
      const custom = () => !!(prefs.fcol?.map || {})[r.id];
      const inp = h('input', { type: 'color', value: rootColor(r.id), 'aria-label': tr('צבע התיקייה {0}', dn(r.name)), oninput: () => { apply({ map: { ...(prefs.fcol?.map || {}), [r.id]: inp.value } }); back.style.visibility = 'visible'; } });
      const back = h('button', { class: 'icon-btn sm', type: 'button', title: tr('חזרה לצבע האוטומטי'), 'aria-label': tr('חזרה לצבע האוטומטי'), style: { visibility: custom() ? 'visible' : 'hidden' }, onclick: () => { const map = { ...(prefs.fcol?.map || {}) }; delete map[r.id]; apply({ map }); build(); } }, icon('undo', 16));
      return h('div', { class: 'fc-row', style: stripPad() }, h('span', { class: 'fc-strip', 'data-id': r.id }), inp, h('span', { class: 'nm' }, dn(r.name)), back);
    }));
    body.replaceChildren(
      chk('search', tr('פס צבע ליד תוצאות החיפוש')),
      range('width', tr('עובי הפס'), 2, 24, 'px'), range('light', tr('עוצמת צבע הפס'), 10, 100, '%'),
      chk('pick', tr('צבעי תיקיות בבחירת תוכנית ובבחירת תיקייה (מסך מפוצל, השוואה, העברה)')),
      range('top', tr('עוצמת הצבע בתיקייה ראשית'), 10, 100, '%'), range('diff', tr('הבדל בין רמה לרמה'), 0, 75, '%'), demo,
      h('h4', {}, tr('צבע לכל תיקייה ראשית')), list,
      h('small', { class: 'hint' }, tr('הצבעים נשמרים במכשיר הזה.')));
    paint();
  };
  build();
  return UI.openModal({ title: tr('צבעי תיקיות'), body, buttons: [
    { text: tr('שחזר ברירת מחדל'), keepOpen: true, onClick: () => { try { localStorage.removeItem('plans.pickColors'); } catch { /* ignore */ } prefs.fcol = {}; savePrefs(); build(); onChange(); } },
    { text: tr('סגור'), kind: 'primary', value: true }] });
}
