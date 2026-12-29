// פעולות משותפות למסך הקבצים ול-Viewer
import { canEditPlan } from './cloud-sync.js';
import { isCloud } from './cloud.js';
import * as H from './filehistory.js';
import { importWithDedupe } from './dedupe.js';
import { t as tr } from './i18n.js';
import { dn } from './names.js';
import * as S from './store.js';
import * as UI from './ui.js';
import * as db from './db.js';
import { h, icon, fmtSize, fmtDate, safeName, downloadBlob, todayISO } from './util.js';

export function nav(hash) { location.hash = hash; }

export function pickFiles({ accept = 'application/pdf,.pdf', multiple = true } = {}) {
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple; i.style.display = 'none';
    document.body.appendChild(i);
    i.onchange = () => { res([...i.files]); setTimeout(() => i.remove(), 1000); };
    i.addEventListener('cancel', () => { res([]); i.remove(); });
    i.click();
  });
}

export async function importFiles(files, folderId) {
  const pdfs = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (!pdfs.length) { UI.toast(tr('לא נבחרו קבצי PDF'), { type: 'error' }); return []; }
  const pb = UI.progressBox(tr('מייבא תוכניות…'));
  let res;
  try {
    res = await importWithDedupe(pdfs.map((f) => ({ name: f.name, folderId: folderId || null, size: f.size, getFile: async () => f })), {
      tick: (label, n, tot) => pb.set(tr('{0} מתוך {1} – {2}', Math.min(n + 1, tot), tot, label), n / Math.max(1, tot)),
    });
  } finally { pb.close(); }
  if (res.cancelled) { UI.toast(tr('ההעלאה בוטלה')); return []; }
  const created = res.created, failed = res.failed;
  const broken = created.filter((p) => S.curVer(p)?.broken).length;
  const bits = [];
  if (created.length) bits.push(tr('נוספו {0} תוכניות', created.length));
  if (res.versions) bits.push(tr('{0} עודכנו כגרסה חדשה', res.versions));
  if (res.renamed) bits.push(tr('{0} שמות עודכנו', res.renamed));
  if (res.existing) bits.push(tr('{0} כבר היו קיימות ודולגו', res.existing));
  if (res.skipped) bits.push(tr('{0} דולגו לבקשתך', res.skipped));
  if (files.length - pdfs.length) bits.push(tr('{0} קבצים שאינם PDF דולגו', files.length - pdfs.length));
  if (bits.length) UI.toast(bits.join(' · ') + (created.length ? tr(' · עותק נשמר באפליקציה, אפשר למחוק את המקור מהטלפון') : ''), { ms: 5000 });
  if (broken) await UI.alertBox(tr('{0} קבצים נשמרו, אבל ה-Viewer הפנימי לא הצליח לפתוח אותם. אפשר להוריד אותם או לפתוח באפליקציית PDF אחרת (תפריט ⋮ ← פתח באמצעות).', broken), { title: tr('שימו לב') });
  if (failed.length) await UI.alertBox(failed.map((f) => `${f.name}: ${f.msg}`).join('\n'), { title: tr('חלק מהקבצים לא נשמרו') });
  return created;
}

export async function uploadInto(folderId) {
  const files = await pickFiles();
  if (files.length) return importFiles(files, folderId);
  return [];
}

export async function downloadVersion(versionId, name) {
  const b = await S.getFileBlob(versionId);
  if (!b) { UI.toast(tr('הקובץ לא נמצא באחסון המקומי'), { type: 'error' }); return; }
  downloadBlob(b, safeName(name) + '.pdf');
}

export async function shareVersion(versionId, name) {
  const b = await S.getFileBlob(versionId);
  if (!b) return false;
  const file = new File([b], safeName(name) + '.pdf', { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; } catch (e) { if (e.name === 'AbortError') return true; }
  }
  return false;
}

// "פתח באמצעות": הדפדפן לא יכול להפעיל אפליקציה ספציפית – הדרך האמינה היא תפריט השיתוף של מערכת ההפעלה
export async function openWithDialog(plan, versionId) {
  const vid = versionId || plan.currentVersionId;
  const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([''], 'a.pdf', { type: 'application/pdf' })] }));
  const body = h('div', { class: 'stack' },
    h('p', { class: 'msg' }, tr('אם ה-PDF לא מוצג טוב ב-Viewer הפנימי, אפשר לפתוח אותו באפליקציה אחרת (Xodo, Adobe Acrobat ועוד).')),
    canShare ? h('button', { class: 'btn primary block', onclick: async () => { if (!(await shareVersion(vid, plan.name))) UI.toast(tr('השיתוף לא זמין'), { type: 'error' }); } }, icon('share', 18), tr('שתף / פתח באפליקציית PDF…')) : h('p', { class: 'hint' }, tr('הדפדפן הזה לא תומך בשיתוף קבצים – אפשר להוריד ולפתוח מהמכשיר.')),
    h('button', { class: 'btn block', onclick: () => downloadVersion(vid, plan.name) }, icon('download', 18), tr('הורד את קובץ ה-PDF המקורי')),
    h('button', {
      class: 'btn block', onclick: async () => {
        const b = await S.getFileBlob(vid);
        if (b) window.open(URL.createObjectURL(b), '_blank');
      },
    }, icon('external', 18), tr('פתח בלשונית חדשה (Viewer של הדפדפן)')),
    h('p', { class: 'hint' }, tr('הערה: אין דרך לרשום מראש את רשימת האפליקציות – בתפריט השיתוף של המכשיר תופיע רשימת האפליקציות שתומכות ב-PDF.')));
  await UI.modal({ title: tr('פתח באמצעות'), body, buttons: [{ text: tr('סגור'), value: true }] });
}

// ---------- פעולות על קבצים ותיקיות עם ביטול והחזרה ----------
const nameOf = (id) => dn((S.P.plans.get(id) || S.P.folders.get(id))?.name || '');
const labelOf = (ids) => (ids.length === 1 ? nameOf(ids[0]) : tr('{0} פריטים', ids.length));
const parentOf = (id) => { const p = S.P.plans.get(id); return (p ? p.folderId : S.P.folders.get(id)?.parentId) || null; };

export async function moveTo(sel, dest) {
  const to = dest || null, ids = [...sel.folders, ...sel.plans], from = new Map(ids.map((id) => [id, parentOf(id)]));
  await S.moveItems(sel, to);
  const moved = ids.filter((id) => from.get(id) !== to); if (!moved.length) return;
  // מזיז רק פריטים שעדיין נמצאים איפה שהפעולה השאירה אותם
  const shift = async (cur, next) => {
    const groups = new Map();
    for (const id of moved) {
      const isP = S.P.plans.has(id), n = next(id);
      if ((!isP && !S.P.folders.has(id)) || parentOf(id) !== cur(id) || (n && !S.P.folders.has(n))) continue;
      if (!groups.has(n)) groups.set(n, { folders: [], plans: [] });
      groups.get(n)[isP ? 'plans' : 'folders'].push(id);
    }
    for (const [n, g] of groups) await S.moveItems(g, n);
    return groups.size > 0;
  };
  H.record(tr('העברה של {0}', labelOf(moved)), () => shift(() => to, (id) => from.get(id)), () => shift((id) => from.get(id), () => to));
}

// list: [[id, שם חדש]]
export async function renameMany(list) {
  const get = (id) => S.P.plans.get(id) || S.P.folders.get(id);
  const set = (id, n) => (S.P.plans.has(id) ? S.renamePlan(id, n) : S.renameFolder(id, n));
  const ch = list.map(([id, n]) => [id, get(id)?.name, String(n).trim()]).filter(([, a, b]) => a !== undefined && b && a !== b);
  if (!ch.length) return;
  for (const [id, , b] of ch) await set(id, b);
  const swap = async (i, j) => { let n = 0; for (const c of ch) if (get(c[0])?.name === c[i]) { await set(c[0], c[j]); n++; } return n > 0; };
  H.record(ch.length === 1 ? tr('שינוי שם ל"{0}"', ch[0][2]) : tr('שינוי שם של {0} פריטים', ch.length), () => swap(2, 1), () => swap(1, 2));
}

// העתקת תוכניות ותיקיות שלמות (רק הגרסה הנוכחית של כל תוכנית). dest לא הועבר = שכפול באותה תיקייה. מחזיר כמה תוכניות הועתקו, או null אם בוטל
export async function copyTo(sel, dest) {
  const inside = (id) => { let f = parentOf(id); while (f) { if (sel.folders.includes(f)) return true; f = parentOf(f); } return false; };
  const folders = sel.folders.filter((id) => S.P.folders.has(id) && !inside(id)), plans = sel.plans.filter((id) => S.P.plans.has(id) && !inside(id));
  if (!folders.length && !plans.length) return null;
  if (folders.some((id) => dest === id || (dest && S.isDescendant(dest, id)))) throw new Error(tr('אי אפשר להעתיק תיקייה לתוך עצמה'));
  const all = [...plans, ...folders.flatMap((id) => S.descend(id).plans)];
  if (folders.length && all.length) { // תיקייה שלמה מכפילה את כל הקבצים שבה: מציגים מראש כמה מקום זה יתפוס
    const size = fmtSize(all.reduce((a, id) => a + (S.curVer(S.P.plans.get(id))?.size || 0), 0));
    if (!(await UI.confirmBox(isCloud() ? tr('מספר התוכניות שיועתקו: {0}. ייתפסו עוד {1} בדרייב. גרסאות קודמות לא מועתקות. להמשיך?', all.length, size) : tr('מספר התוכניות שיועתקו: {0}. ייתפסו עוד {1} במכשיר. גרסאות קודמות לא מועתקות. להמשיך?', all.length, size), { title: tr('העתקת תיקייה'), okText: tr('העתק') }))) return null;
  }
  const label = tr('העתקה של {0}', labelOf([...folders, ...plans]));
  let made;
  const run = async () => {
    made = { folders: [], plans: [], all: new Set() };
    // צילום המבנה לפני שמתחילים ליצור
    const snap = (id) => ({ name: S.P.folders.get(id).name, plans: S.plansIn(id).map((p) => p.id), kids: S.childFolders(id).map((f) => snap(f.id)) });
    const trees = folders.filter((id) => S.P.folders.has(id)).map(snap), top = plans.filter((id) => S.P.plans.has(id));
    const pb = all.length > 1 ? UI.progressBox(tr('מעתיק…')) : null;
    let n = 0, ok = 0; const bad = [];
    const one = async (id, to) => {
      pb?.set(tr('מעתיק {0}/{1} – {2}', ++n, all.length, nameOf(id)), n / (all.length + 1));
      try { const p = await S.duplicatePlan(id, to); if (p) { ok++; made.all.add(p.id); return p.id; } } catch (e) { bad.push(e); }
      return null;
    };
    const tree = async (t, to, first) => {
      let name = t.name;
      if (first) { const taken = new Set(S.childFolders(to).map((f) => f.name)); while (taken.has(name)) name += tr(' (עותק)'); }
      const f = await S.createFolder(to, name); made.all.add(f.id);
      if (first) made.folders.push(f.id);
      for (const id of t.plans) await one(id, f.id);
      for (const k of t.kids) await tree(k, f.id, false);
    };
    try {
      for (const id of top) { const x = await one(id, dest); if (x) made.plans.push(x); }
      for (const t of trees) await tree(t, dest || null, true);
    } finally { pb?.close(); }
    if (bad.length && !made.all.size) throw bad[0];
    if (bad.length) UI.alertBox(tr('{0} תוכניות לא הועתקו:', bad.length) + '\n' + bad[0].message);
    return made.all.size ? ok : false;
  };
  const res = await run();
  if (res === false) return null;
  H.record(label, async () => {
    const live = { folders: made.folders.filter((id) => S.P.folders.has(id)), plans: made.plans.filter((id) => S.P.plans.has(id)) };
    if (!live.folders.length && !live.plans.length) return false;
    if (await copyChanged(live, made.all) && !(await UI.confirmBox(tr('מאז ההעתקה נוספו או השתנו דברים בעותק (קבצים, גרסאות או סימונים). ביטול ההעתקה ימחק גם אותם. להמשיך?'), { title: tr('ביטול העתקה'), okText: tr('מחק בכל זאת'), danger: true }))) return null;
    await S.deleteItems(live); return true;
  }, async () => {
    if (S.hooks.personal() && !made.folders.length) { await S.unhide(made.plans); return true; } // אצל עובד הביטול רק מסתיר את העותק
    return (await run()) !== false;
  });
  return res;
}
async function copyChanged(live, ids) {
  const plans = [...live.plans];
  for (const id of live.folders) { const d = S.descend(id); if (d.folders.some((x) => !ids.has(x))) return true; plans.push(...d.plans); }
  for (const id of plans) {
    const p = S.P.plans.get(id), vs = S.versionsOf(id);
    if (!ids.has(id) || vs.length !== 1) return true;
    for (const s of S.ITEM_STORES) if ((await db.byIndex(s, 'versionId', vs[0].id)).some((it) => it.updatedAt !== p.createdAt)) return true;
  }
  return false;
}

// ---------- תיקיות ותוכניות ----------
export async function newFolderDialog(parentId) {
  const v = await UI.promptBox({
    title: tr('תיקייה חדשה'), label: tr('שם התיקייה'), multiline: true, value: '', placeholder: tr('לדוגמה: חשמל'),
    hint: tr('אפשר ליצור כמה תיקיות בבת אחת – שורה לכל תיקייה.'), okText: tr('צור'),
  });
  if (!v) return [];
  const names = v.split('\n').map((s) => s.trim()).filter(Boolean);
  const out = [];
  const make = async () => { out.length = 0; for (const n of names) out.push(await S.createFolder(parentId, n)); return true; };
  await make();
  H.record(names.length === 1 ? tr('יצירת התיקייה "{0}"', names[0]) : tr('יצירת {0} תיקיות', names.length), async () => {
    const ids = out.map((f) => f.id).filter((id) => S.P.folders.has(id) && !S.childFolders(id).length && !S.plansIn(id).length); // תיקייה שכבר יש בה תוכן לא נמחקת
    if (ids.length) await S.deleteItems({ folders: ids });
    return ids.length > 0;
  }, async () => (parentId && !S.P.folders.has(parentId) ? false : make()));
  return out;
}

export async function renameFolderDialog(id) {
  const f = S.P.folders.get(id); if (!f) return;
  const v = await UI.promptBox({ title: tr('שינוי שם תיקייה'), label: S.hooks.personal() ? tr('השם יוצג רק לך, אצל אחרים לא ישתנה') : undefined, value: f.name, okText: tr('שמור') });
  if (v) await renameMany([[id, v]]);
}
export async function renamePlanDialog(id) {
  const p = S.P.plans.get(id); if (!p) return;
  const v = await UI.promptBox({ title: tr('שינוי שם תוכנית'), label: S.hooks.personal() ? tr('השם יוצג רק לך, אצל אחרים לא ישתנה') : tr('השם שמוצג באפליקציה (לא משנה את שם הקובץ המקורי)'), value: p.name, okText: tr('שמור') });
  if (v) await renameMany([[id, v]]);
}

// תוכנית שהיא עותק: שאר הגרסאות שנשארו במקור. נפתחות משם, בלי להעתיק את הקבצים
function originRows(planId, close, onCompare) {
  return S.originVersions(planId).map(({ plan: sp, vers }) => h('div', { class: 'ver-origin' },
    h('div', { class: 'vo-head' }, icon('folder', 18),
      h('div', { class: 'col' }, h('b', {}, tr('גרסאות נוספות בתוכנית המקור')), h('small', { dir: 'auto' }, `${S.planPathText(sp)} › ${dn(sp.name)}`)),
      h('button', { class: 'btn sm', onclick: () => { close(); nav('#/f/' + (sp.folderId || '')); } }, tr('עבור לתיקייה'))),
    ...vers.map((v) => h('div', { class: 'ver-row' },
      h('div', { class: 'ver-main' }, h('b', {}, `V${S.verNo(v)} – ${fmtDate(v.date)}`, v.id === sp.currentVersionId ? h('span', { class: 'chip' }, tr('נוכחית במקור')) : null),
        v.note ? h('div', { class: 'ver-note' }, v.note) : null, h('small', {}, tr('{0} עמ׳ · {1}', v.pageCount || '?', fmtSize(v.size)))),
      h('div', { class: 'ver-actions' },
        h('button', { class: 'btn sm', onclick: () => { close(); nav(`#/p/${sp.id}?v=${v.id}`); } }, tr('פתח')),
        onCompare ? h('button', { class: 'btn sm', onclick: () => { close(); onCompare(v.id); } }, icon('compare', 16), tr('השווה')) : null)))));
}

// לחיצה על שם התוכנית בצפייה: השם המלא, המיקום וכל הגרסאות (פתיחה / השוואה), ושינוי שם
export async function planTitleDialog(planId, { versionId, onCompare } = {}) {
  const p = S.P.plans.get(planId); if (!p) return;
  const vs = [...S.versionsOf(planId)].sort((a, b) => S.verNo(b) - S.verNo(a));
  let m;
  const rows = vs.map((v) => h('div', { class: 'ver-row' + (v.id === p.currentVersionId ? ' cur' : '') },
    h('div', { class: 'ver-main' },
      h('b', {}, `V${S.verNo(v)} – ${fmtDate(v.date)}`, v.id === p.currentVersionId ? h('span', { class: 'chip' }, tr('נוכחית')) : null, v.id === versionId ? h('span', { class: 'chip open' }, tr('פתוחה עכשיו')) : null),
      v.note ? h('div', { class: 'ver-note' }, v.note) : null,
      h('small', { dir: 'auto' }, v.fileName || '')),
    h('div', { class: 'ver-actions' },
      v.id !== versionId ? h('button', { class: 'btn sm', onclick: () => { m.close(); nav(`#/p/${planId}?v=${v.id}`); } }, tr('פתח')) : null,
      v.id !== versionId && onCompare ? h('button', { class: 'btn sm', onclick: () => { m.close(); onCompare(v.id); } }, icon('compare', 16), tr('השווה')) : null)));
  const body = h('div', { class: 'stack' },
    h('div', { class: 'full-name', dir: 'auto' }, dn(p.name)),
    dn(p.name) !== p.name ? h('small', { class: 'hint', dir: 'auto' }, p.name) : null,
    h('small', { class: 'hint' }, S.planPathText(p)),
    vs.length ? h('b', {}, tr('גרסאות ({0}) – V1 היא הישנה ביותר', vs.length)) : null,
    h('div', { class: 'ver-list' }, ...rows, ...originRows(planId, () => m.close(), onCompare)));
  m = UI.openModal({ title: tr('פרטי התוכנית'), body, wide: true, buttons: [{ text: tr('סגור'), value: false }, ...(canEditPlan(planId) || S.hooks.personal() ? [{ text: tr('שנה שם'), icon: 'edit', value: 'rename' }] : [])] });
  if ((await m.promise) === 'rename') await renamePlanDialog(planId);
}

export async function moveDialog(sel, startId) {
  const exclude = new Set();
  for (const fid of sel.folders) { exclude.add(fid); S.descend(fid).folders.forEach((x) => exclude.add(x)); }
  const r = await UI.folderPicker({ title: tr('העבר לתיקייה'), exclude, startId, okText: tr('העבר לכאן') });
  if (!r) return false;
  try { await moveTo(sel, r.id); UI.toast(tr('הועבר')); return true; } catch (e) { UI.toast(e.message, { type: 'error' }); return false; }
}

export function countText(sel) {
  const ids = { folders: new Set(sel.folders), plans: new Set(sel.plans) };
  for (const fid of sel.folders) { const d = S.descend(fid); d.folders.forEach((x) => ids.folders.add(x)); d.plans.forEach((x) => ids.plans.add(x)); }
  const subFolders = ids.folders.size - sel.folders.length;
  return { plans: ids.plans.size, folders: ids.folders.size, subFolders, versions: [...ids.plans].reduce((s, p) => s + S.versionsOf(p).length, 0) };
}

export async function deleteDialog(sel) {
  const c = countText(sel);
  if (S.hooks.personal()) { // עובד: הסתרה אישית, לא מוחקת כלום אצל אחרים
    const n = sel.folders.length + sel.plans.length;
    const ok = await UI.confirmBox(tr('להסתיר {0} ממך? זה לא ימחק אותם ולא ישפיע על אחרים. אפשר להחזיר דרך "מוסתרים אצלי" בתפריט.', n === 1 ? tr('את הפריט') : n + tr(' פריטים')), { title: tr('הסתרה'), okText: tr('הסתר') });
    if (!ok) return false;
    const ids = [...sel.folders, ...sel.plans], label = tr('הסתרה של {0}', labelOf(ids)), pers = sel.folders.some((id) => S.isPersonalFolder(id));
    await S.deleteItems(sel);
    if (pers) H.blockByDelete(); else H.record(label, async () => { await S.unhide(ids); return true; }, async () => { await S.deleteItems(sel); return true; });
    UI.toast(tr('הוסתר. להחזרה: תפריט ⋮ ← מוסתרים אצלי'));
    return true;
  }
  let msg;
  if (sel.folders.length === 1 && !sel.plans.length) {
    const f = S.P.folders.get(sel.folders[0]);
    msg = c.plans || c.subFolders
      ? tr('התיקייה "{0}" מכילה {1} תוכניות ו-{2} תתי-תיקיות. האם למחוק?', f?.name, c.plans, c.subFolders)
      : tr('למחוק את התיקייה הריקה "{0}"?', f?.name);
  } else if (!sel.folders.length && sel.plans.length === 1) {
    const p = S.P.plans.get(sel.plans[0]);
    msg = tr('למחוק את התוכנית "{0}"', p?.name) + (c.versions > 1 ? tr(' על כל {0} הגרסאות שלה', c.versions) : '') + tr('? הסימונים והמדידות שלה יימחקו גם הם.');
  } else {
    msg = tr('למחוק {0} תיקיות ו-{1} תוכניות? בסך הכל יימחקו {2} תוכניות ו-{3} תיקיות (כולל תוכן).', sel.folders.length, sel.plans.length, c.plans, c.folders);
  }
  const marks = await marksIn(sel);
  let ok;
  if (marks.length) {
    // יש סימונים / מדידות / חריגים בתוכניות שנמחקות (גם של עובדים): אזהרה עם צפייה בלחיצה אחת
    const S2 = await import('./item-share-ui.js'); await S2.getPeople().catch(() => {});
    const by = new Map(); marks.forEach((x) => by.set(x.ownerId || '', (by.get(x.ownerId || '') || 0) + 1));
    const who = [...by.entries()].map(([o, n]) => `${o ? S2.nameOf(o) : tr('אני')}: ${n}`).join(' · ');
    const nExc = marks.filter((x) => x.exc).length;
    ok = await UI.modal({
      title: tr('אישור מחיקה'),
      body: h('div', { class: 'stack' }, h('p', { class: 'msg' }, msg),
        h('div', { class: 'warn del-warn' }, icon('alert', 18), h('div', {},
          h('b', {}, tr('שימו לב: בתוכניות האלה יש {0} סימונים ומדידות', marks.length) + (nExc ? tr(' (מתוכם {0} חריגים)', nExc) : '')),
          h('div', {}, who))),
        h('p', { class: 'hint' }, tr('הפעולה אינה הפיכה. מומלץ לגבות לפני מחיקה גדולה.'))),
      buttons: [{ text: tr('ביטול'), value: false }, { text: tr('הצג את הסימונים'), icon: 'eye', keepOpen: true, onClick: (mm) => { marksDialog(marks, S2.nameOf, mm); return false; } }, { text: tr('מחק בכל זאת'), kind: 'danger', value: true }],
    });
  } else ok = await UI.confirmBox(msg + tr('\nהפעולה אינה הפיכה. מומלץ לגבות לפני מחיקה גדולה.'), { title: tr('אישור מחיקה'), okText: tr('מחק'), danger: true });
  if (!ok) return false;
  await S.deleteItems(sel); H.blockByDelete();
  UI.toast(tr('נמחק'));
  return true;
}

// כל הסימונים והמדידות (של כולם) בתוכניות / בתיקיות שנבחרו
async function marksIn(sel) {
  const plans = new Set(sel.plans);
  for (const fid of sel.folders) S.descend(fid).plans.forEach((p) => plans.add(p));
  const out = [];
  for (const pid of plans) for (const v of S.versionsOf(pid)) {
    for (const st of ['markups', 'measurements']) {
      let list = []; try { list = await db.byIndex(st, 'versionId', v.id); } catch { /* ignore */ }
      list.forEach((it) => { if (!it.deleted) out.push({ ...it, _st: st, planId: pid }); });
    }
  }
  return out;
}
const TYPE_NAMES = () => ({ pen: tr('עט'), line: tr('קו'), polyline: tr('קו נקודות'), arrow: tr('חץ'), rect: tr('מלבן'), ellipse: tr('עיגול'), text: tr('טקסט'), highlight: tr('הדגשה'), measure: tr('מרחק'), area: tr('שטח'), path: tr('מסלול'), circle: tr('מעגל') });
function marksDialog(marks, nameOf, parent) {
  const TN = TYPE_NAMES();
  const groups = new Map();
  for (const it of marks) { const k = it.versionId + '|' + it.page + '|' + (it.ownerId || ''); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
  let m;
  const rows = [...groups.values()].map((g) => {
    const it = g[0], p = S.P.plans.get(it.planId), v = S.P.versions.get(it.versionId);
    const kinds = {}; g.forEach((x) => { const n = x.exc ? tr('חריג') : TN[x.type] || x.type; kinds[n] = (kinds[n] || 0) + 1; });
    return h('div', { class: 'ver-row' },
      h('div', { class: 'ver-main' },
        h('b', { dir: 'auto' }, dn(p?.name || ''), v ? ` · V${S.verNo(v)}` : '', ' · ', tr('עמוד {0}', it.page)),
        h('small', {}, (it.ownerId ? nameOf(it.ownerId) : tr('אני')) + ' · ' + Object.entries(kinds).map(([k, n]) => `${k} ×${n}`).join(', '))),
      h('div', { class: 'ver-actions' }, h('button', { class: 'btn sm', onclick: () => { m.close(); parent?.close(false); UI.toast(tr('התוכנית לא נמחקה')); nav(`#/p/${it.planId}?v=${it.versionId}&page=${it.page}&sel=${it.id}`); } }, icon('eye', 16), tr('הצג'))));
  });
  m = UI.openModal({ title: tr('סימונים בתוכניות שנבחרו ({0})', marks.length), body: h('div', { class: 'ver-list' }, ...rows), wide: true, buttons: [{ text: tr('חזרה'), value: true }] });
}

export async function planInfoDialog(planId) {
  const p = S.P.plans.get(planId); if (!p) return;
  const v = S.curVer(p);
  const notes = h('textarea', { rows: 3, value: p.notes || '', placeholder: tr('הערות לתוכנית…') });
  const row = (k, val) => h('div', { class: 'kv' }, h('span', {}, k), h('b', {}, val));
  const body = h('div', { class: 'stack' },
    row(tr('שם מוצג'), p.name), row(tr('שם קובץ מקורי'), v?.fileName || p.originalName || ''),
    row(tr('מיקום'), S.planPathText(p)),
    row(tr('עמודים'), v?.pageCount ? String(v.pageCount) : tr('לא זמין')),
    row(tr('גודל (גרסה נוכחית)'), fmtSize(v?.size)),
    row(tr('גרסאות'), String(S.versionsOf(p.id).length)),
    row(tr('נוספה'), fmtDate(p.createdAt)),
    v?.broken ? h('p', { class: 'warn' }, tr('ה-Viewer הפנימי לא הצליח לפתוח קובץ זה.')) : null,
    v && v.indexed && !v.hasText && !v.broken ? h('p', { class: 'hint' }, tr('לא נמצא טקסט לחיפוש בקובץ (ייתכן שזו סריקה). חיפוש OCR עדיין לא נתמך.')) : null,
    notes);
  const r = await UI.modal({ title: tr('פרטי תוכנית'), body, buttons: [{ text: tr('סגור'), value: false }, { text: tr('שמור הערות'), kind: 'primary', value: true }] });
  if (r) await S.setPlanNotes(planId, notes.value);
}

// ---------- גרסאות ----------
// dropped: קובץ שנגרר על כרטיס התוכנית (במקום בחירה). בשם שונה – בוחרים איזה שם יישאר.
export async function addVersionDialog(planId, dropped) {
  const [file] = dropped ? [dropped] : await pickFiles({ multiple: false });
  if (!file) return null;
  const plan = S.P.plans.get(planId); if (!plan) return null;
  const oldName = plan.name || '', newName = file.name.replace(/\.pdf$/i, '').trim();
  const diff = !!newName && newName !== oldName && file.name !== plan.originalName;
  const nmIn = h('input', { type: 'text', value: oldName, disabled: true });
  const nmR = (val, txt, on) => { const r = h('input', { type: 'radio', name: 'vnm', value: val, checked: on }); r.addEventListener('change', () => { nmIn.disabled = val !== 'edit'; if (val !== 'edit') nmIn.value = val === 'new' ? newName : oldName; else nmIn.focus(); }); return h('label', { class: 'check' }, r, txt); };
  const nameBox = diff ? [h('label', {}, tr('שם התוכנית אחרי העדכון')), nmR('keep', tr('השאר את השם הקיים: {0}', dn(oldName)), true), nmR('new', tr('קח את שם הקובץ החדש: {0}', newName)), nmR('edit', tr('שם אחר:')), nmIn] : [];
  const date = h('input', { type: 'date', value: todayISO() });
  const note = h('input', { type: 'text', placeholder: tr('לדוגמה: תיקוני יועץ חשמל') });
  const newest = () => !S.versionsOf(planId).some((v) => (v.date || '') > (date.value || ''));
  const cur = h('input', { type: 'checkbox', checked: newest() });
  date.addEventListener('change', () => { cur.checked = newest(); }); // גרסה ישנה יותר מהקיימות (למשל פברואר אחרי מרץ) לא הופכת לנוכחית כברירת מחדל
  const r = await UI.modal({
    title: tr('גרסה חדשה – ') + file.name,
    body: h('div', { class: 'form' },
      dropped ? h('p', { class: 'hint' }, tr('להעלות את הקובץ "{0}" כגרסה חדשה של התוכנית "{1}"? הגרסה הקודמת נשמרת בתפריט "גרסאות".', file.name, dn(oldName))) : null,
      ...nameBox, h('label', {}, tr('תאריך הגרסה')), date, h('label', {}, tr('הערה לגרסה')), note,
      h('label', { class: 'check' }, cur, tr('הפוך לגרסה הנוכחית'))),
    buttons: [{ text: tr('ביטול'), value: false }, { text: dropped ? tr('כן, עדכן גרסה') : tr('שמור גרסה'), kind: 'primary', value: true }],
  });
  if (!r) return null;
  const pb = UI.progressBox(tr('שומר גרסה…'));
  try {
    const ver = await S.addVersion(planId, file, { date: date.value || todayISO(), note: note.value.trim(), makeCurrent: cur.checked });
    const nm = nmIn.value.trim();
    if (diff && nm && nm !== oldName) await S.renamePlan(planId, nm);    return ver;
  }
  catch (e) { UI.toast(e.message || tr('השמירה נכשלה'), { type: 'error' }); return null; }
  finally { pb.close(); }
}

// עריכת תאריך והערה של גרסה קיימת (בלי למחוק ולהעלות מחדש)
export async function editVersionDialog(versionId) {
  const v = S.P.versions.get(versionId); if (!v) return false;
  const date = h('input', { type: 'date', value: v.date || todayISO() });
  const note = h('input', { type: 'text', value: v.note || '', placeholder: tr('לדוגמה: תיקוני יועץ חשמל') });
  const r = await UI.modal({
    title: tr('עריכת גרסה V{0}', S.verNo(v)),
    body: h('div', { class: 'form' }, h('label', {}, tr('תאריך הגרסה')), date, h('label', {}, tr('הערה לגרסה')), note),
    buttons: [{ text: tr('ביטול'), value: false }, { text: tr('שמור'), kind: 'primary', value: true }],
  });
  if (!r) return false;
  try { await S.updateVersion(versionId, { date: date.value || v.date || todayISO(), note: note.value.trim() }); UI.toast(tr('נשמר')); return true; }
  catch (e) { UI.toast(e.message || tr('השמירה נכשלה'), { type: 'error' }); return false; }
}

export async function versionsDialog(planId, { onChange } = {}) {
  const plan = S.P.plans.get(planId); if (!plan) return;
  const list = h('div', { class: 'ver-list' });
  let m;
  const sortBtn = h('button', { class: 'btn sm', onclick: () => { S.setVersionSortMode(S.versionSortMode() === 'date' ? 'upload' : 'date'); render(); } });
  const canEdit = () => canEditPlan(planId); // עובד עם הרשאת צפייה/סימון רואה ופותח גרסאות קודמות, אבל לא משנה אותן
  function render() {
    list.textContent = '';
    sortBtn.textContent = S.versionSortMode() === 'date' ? tr('מיון: לפי תאריך הגרסה (לחצו לשינוי)') : tr('מיון: לפי סדר העלאה (לחצו לשינוי)');
    const vs = S.versionsOf(planId);
    vs.forEach((v) => {
      const isCur = plan.currentVersionId === v.id;
      list.append(h('div', { class: 'ver-row' + (isCur ? ' cur' : '') },
        h('div', { class: 'ver-main' },
          h('b', {}, `V${S.verNo(v)} – ${fmtDate(v.date)}`, isCur ? h('span', { class: 'chip' }, tr('נוכחית')) : null),
          v.note ? h('div', { class: 'ver-note' }, v.note) : null,
          h('small', {}, tr('{0} עמ׳ · {1}', v.pageCount || '?', fmtSize(v.size)))),
        h('div', { class: 'ver-actions' },
          h('button', { class: 'btn sm', onclick: () => { m.close(); nav(`#/p/${planId}?v=${v.id}`); } }, tr('פתח')),
          !isCur && canEdit() ? h('button', { class: 'btn sm', onclick: async () => { await S.setCurrentVersion(planId, v.id); render(); onChange?.(); } }, tr('הפוך לנוכחית')) : null,
          !isCur ? h('button', { class: 'btn sm', onclick: () => { m.close(); nav(`#/p/${planId}?v=${plan.currentVersionId}&cmp=${v.id}`); } }, tr('השווה לנוכחית')) : null,
          isCur && vs.length > 1 ? h('button', {
            class: 'btn sm', onclick: (e) => UI.menu(e.currentTarget, vs.filter((x) => x.id !== v.id).map((x) => ({
              label: `V${S.verNo(x)} – ${fmtDate(x.date)}${x.note ? ' · ' + x.note : ''}`, icon: 'compare', onClick: () => { m.close(); nav(`#/p/${planId}?v=${v.id}&cmp=${x.id}`); },
            }))),
          }, icon('compare', 16), tr('השווה ל…')) : null,
          h('button', { class: 'btn sm', onclick: () => downloadVersion(v.id, `${plan.name}_V${S.verNo(v)}`) }, tr('הורד')),
          !canEdit() ? null : h('button', { class: 'btn sm', onclick: async () => { if (await editVersionDialog(v.id)) { render(); onChange?.(); } } }, icon('edit', 16), tr('ערוך תאריך/הערה')),
          !canEdit() ? null : h('button', {
            class: 'btn sm danger', onclick: async () => {
              const only = S.versionsOf(planId).length === 1;
              const ok = await UI.confirmBox(only ? tr('זו הגרסה היחידה – מחיקתה תמחק את כל התוכנית. להמשיך?') : tr('למחוק את גרסה V{0} ({1})? הסימונים והמדידות של הגרסה יימחקו.', S.verNo(v), fmtDate(v.date)), { danger: true, okText: tr('מחק'), title: tr('מחיקת גרסה') });
              if (!ok) return;
              await S.deleteVersion(v.id);
              if (only) { m.close(); nav('#/f/' + (plan.folderId || '')); } else render();
              onChange?.();
            },
          }, tr('מחק')))));
    });
    list.append(...originRows(planId, () => m.close(), (vid) => nav(`#/p/${planId}?v=${plan.currentVersionId}&cmp=${vid}`)));
  }
  render();
  m = UI.openModal({
    title: tr('גרסאות – ') + dn(plan.name), body: h('div', {}, h('div', { class: 'scope-row' }, sortBtn), list), wide: true,
    buttons: [{ text: tr('סגור'), value: true }, ...(canEdit() ? [{ text: tr('העלה גרסה חדשה'), kind: 'primary', icon: 'upload', keepOpen: true, onClick: async () => { const v = await addVersionDialog(planId); if (v) { render(); onChange?.(); } return false; } }] : [])],
  });
}

// ---------- התקנה ----------
export function installHelp() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const body = h('div', { class: 'stack' },
    h('p', { class: 'hint' }, tr('הדפדפן לא הציע התקנה ישירה. סיבות נפוצות: האפליקציה כבר מותקנת (פתחו אותה מהאייקון), חלון גלישה פרטית, או שהאתר נפתח בדפדפן שאינו Chrome.')),
    ios ? h('ol', { class: 'steps' }, h('li', {}, tr('פתחו את האתר ב-Safari (לא בדפדפן אחר).')), h('li', {}, tr('לחצו על כפתור השיתוף (ריבוע עם חץ למעלה).')), h('li', {}, tr('בחרו "הוסף למסך הבית".')), h('li', {}, tr('פתחו את האפליקציה מהאייקון במסך הבית.')))
      : h('ol', { class: 'steps' }, h('li', {}, tr('פתחו את האתר ב-Chrome.')), h('li', {}, tr('תפריט ⋮ ← "התקן אפליקציה" או "הוסף למסך הבית".')), h('li', {}, tr('פתחו את האפליקציה מהאייקון.'))),
    h('p', { class: 'warn' }, tr('חשוב: האחסון של האפליקציה המותקנת נפרד מהאחסון של הדפדפן. תוכניות שנפתחו בדפדפן לא יופיעו מקומית באפליקציה המותקנת. עם חשבון ענן הן יורדות שוב אוטומטית ב-Drive; במצב מקומי (בלי חשבון) – התקינו קודם ורק אחר כך העלו תוכניות.')));
  return UI.modal({ title: tr('התקנה כאפליקציה'), body, buttons: [{ text: tr('סגור'), value: true }] });
}
