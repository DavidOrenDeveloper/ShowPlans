// ביטול והחזרה (Ctrl+Z / Ctrl+Y) של פעולות על קבצים ותיקיות במסך הניהול. נשמר בזיכרון עד סגירת האפליקציה
import { t as tr } from './i18n.js';
import * as UI from './ui.js';

const MAX = 50;
let done = [], undone = [], busy = false, deleted = false;
// undo/redo מחזירות false אם כבר אין מה לשנות (הפריטים נמחקו או הועברו מאז), ו-null אם המשתמש חזר בו
export function record(label, undo, redo) { done.push({ label, undo, redo }); if (done.length > MAX) done.shift(); undone = []; deleted = false; }
export function blockByDelete() { done = []; undone = []; deleted = true; } // מחיקה סופית: לא מבטלים בטעות פעולה שלפניה
export const undoLabel = () => done[done.length - 1]?.label || '';
export const redoLabel = () => undone[undone.length - 1]?.label || '';

async function step(from, to, fn, okText, noneText) {
  if (busy) return;
  const a = from[from.length - 1];
  if (!a) { UI.toast(noneText); return; }
  busy = true;
  try {
    const r = await a[fn]();
    if (r === null) return;
    from.pop();
    if (r === false) { UI.toast(tr('אי אפשר: הפריטים השתנו או נמחקו מאז ({0})', a.label), { type: 'error' }); return; }
    to.push(a); UI.toast(okText + a.label);
  } catch (e) { UI.toast(e.message, { type: 'error' }); }
  finally { busy = false; }
}
export const undo = () => step(done, undone, 'undo', tr('בוטל: '), deleted ? tr('מחיקה היא סופית ואי אפשר לבטל אותה') : tr('אין פעולה לבטל'));
export const redo = () => step(undone, done, 'redo', tr('בוצע שוב: '), tr('אין פעולה להחזיר'));
