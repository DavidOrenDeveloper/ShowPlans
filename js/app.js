// נקודת הכניסה: אתחול, ניתוב לפי hash, רישום Service Worker
import { t as tr } from './i18n.js';
import { swReady, hadController } from './pwa.js';
import { verifyAfterBoot, watchForUpdates } from './update.js';
import * as S from './store.js';
import * as UI from './ui.js';
import * as A from './actions.js';
import * as db from './db.js';
import { setPasswordHandler, getLib } from './pdfio.js';
import { mountBrowser, show, installApp } from './browser.js';
import { settingsDialog } from './settings.js';
import { openViewer, closeViewer } from './viewer.js';
import { h } from './util.js';
import { initCloud, cloud, dbNameFor, isCloud, isAdmin, isFrozen } from './cloud.js';
import { loginScreen, newPasswordScreen, maybeImportLocal, frozenScreen } from './cloud-ui.js';
import { startSync } from './cloud-sync.js';
import { ensureConsent } from './privacy.js';
import { IOS } from './layer.js';

window.__navCount = 0;
let viewerRoot;

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), q: new URLSearchParams(qs || '') };
}

async function route() {
  const { parts, q } = parseHash();
  const head = parts[0];
  if (head === 'p' && parts[1]) {
    const num = (k) => (q.get(k) != null ? parseFloat(q.get(k)) : undefined);
    await openViewer(viewerRoot, parts[1], {
      page: q.get('page') ? parseInt(q.get('page'), 10) : undefined,
      v: q.get('v') || undefined, cmp: q.get('cmp') || undefined, query: q.get('q') || undefined,
      pick: q.get('pick') === '1', print: q.get('print') === '1', x: num('x'), y: num('y'), z: num('z'), sel: q.get('sel') || undefined,
    });
    return;
  }
  await closeViewer();
  if (head === 'search') show({ mode: 'search', q: q.get('q') || '' });
  else if (head === 'storage') show({ mode: 'storage' });
  else if (head === 'inbox') { show({ mode: 'folder', id: null }); handleInbox(); }
  else show({ mode: 'folder', id: head === 'f' ? parts[1] || null : null });
}

// קבצים שהתקבלו דרך "שתף אל האפליקציה" (Android בלבד, לא נבדק במכשיר אמיתי)
async function handleInbox() {
  try {
    const cache = await caches.open('shared-inbox');
    const keys = await cache.keys();
    if (!keys.length) { history.replaceState(null, '', '#/f/'); return; }
    const files = [];
    for (const k of keys) {
      const res = await cache.match(k);
      const blob = await res.blob();
      const name = decodeURIComponent(k.url.split('/').pop());
      files.push(new File([blob], name, { type: 'application/pdf' }));
    }
    history.replaceState(null, '', '#/f/');
    const r = await UI.folderPicker({ title: tr('נתקבלו {0} קבצים – לאיזו תיקייה לייבא?', files.length), okText: tr('ייבא לכאן') });
    if (r) await A.importFiles(files, r.id);
    for (const k of keys) await cache.delete(k);
  } catch (e) { console.warn('inbox', e); }
}

async function registerSW() {
  const reg = await swReady;
  if (!reg) return;
  watchForUpdates(reg, hadController);
}

async function main() {
  setPasswordHandler(UI.askPassword);
  try {
    await initCloud();
    if (cloud.recovery && cloud.user) await newPasswordScreen();
    if (cloud.needLogin) await loginScreen();
    if (cloud.mode === 'cloud' && cloud.user && !(await ensureConsent())) return;
    db.useDb(dbNameFor());
    S.hooks.personal = () => isCloud() && !isAdmin();
    S.hooks.frozen = isFrozen;
  } catch (e) { console.error('cloud init', e); }
  try {
    await S.init();
  } catch (e) {
    console.error(e);
    document.getElementById('boot').replaceChildren(h('div', { class: 'boot-err' }, tr('לא ניתן לפתוח את האחסון המקומי (IndexedDB). ייתכן שהדפדפן במצב גלישה פרטית או שהאחסון חסום.'), h('br'), String(e.message || e)));
    return;
  }
  const app = document.getElementById('app');
  viewerRoot = h('div', { id: 'viewer-root' });
  mountBrowser(app);
  document.body.append(viewerRoot);
  window.addEventListener('hashchange', () => { window.__navCount++; route(); });
  document.getElementById('boot')?.remove();
  const onFrozen = () => { if (isFrozen()) location.hash = '#/f/'; S.refresh(); frozenScreen(isFrozen()); };
  if (isFrozen()) { history.replaceState(null, '', '#/f/'); frozenScreen(true); }
  cloud.onFrozen = onFrozen;
  await route();
  try { // אחרי החלפת שפה (טעינה מחדש) חוזרים לחלון ההגדרות שהיה פתוח
    if (sessionStorage.getItem('plans.reopen') === 'settings') { sessionStorage.removeItem('plans.reopen'); settingsDialog({ installApp }); }
  } catch { /* ignore */ }
  (window.requestIdleCallback || ((f) => setTimeout(f, 800)))(() => { getLib().catch(() => {}); }); // מנוע ה-PDF מוכן לפני שפותחים תוכנית
  registerSW();
  verifyAfterBoot();
  // אם הדף קרס בפעם הקודמת (למשל מחוסר זיכרון בזום גבוה) – אין מי שיכתוב ליומן, אז בפתיחה הבאה רושמים מה היה בעיצומו
  try {
    const clean = localStorage.getItem('plans.clean'), cr = JSON.parse(localStorage.getItem('plans.crumb') || 'null');
    if (clean === '0' && cr && cr.ph === 'detail') { import('./diag.js').then((D) => D.warn('crash-suspect', 'הדף נסגר באמצע רינדור בהגדלה גבוהה – מורידים את רזולוציית הרינדור המרבית במכשיר', cr)); try { const cur = parseFloat(localStorage.getItem('plans.safeK')) || 64; localStorage.setItem('plans.safeK', String(Math.max(8, Math.min(cur, Math.floor((cr.k || 64) * 0.6))))); } catch { /* ignore */ } }
    // אייפון: כל סגירה לא נקייה אחרי שימוש בתצוגת תוכנית (גם באמצע צביטה, לפני שהתחיל רינדור) = כנראה קריסת זיכרון – עוברים לרמת חיסכון גבוהה יותר (עד 3)
    if (clean === '0' && cr && IOS) { try { const lv = Math.min(3, (parseInt(localStorage.getItem('plans.lowmem'), 10) || 0) + 1); localStorage.setItem('plans.lowmem', String(lv)); import('./diag.js').then((D) => D.warn('crash-suspect-ios', 'הדף נסגר באייפון אחרי זום/הזזה – רמת חיסכון בזיכרון ' + lv, cr)); } catch { /* ignore */ } }
    localStorage.removeItem('plans.crumb'); localStorage.setItem('plans.clean', '0');
    const mark = (v) => { try { localStorage.setItem('plans.clean', v); } catch { /* ignore */ } };
    addEventListener('pagehide', () => mark('1'));
    // באייפון pagehide לא תמיד מגיע (סגירת דפדפן מתוך וואטסאפ, מעבר אפליקציה) – אז גם הסתרת הדף נחשבת יציאה נקייה
    document.addEventListener('visibilitychange', () => mark(document.visibilityState === 'hidden' ? '1' : '0'));
  } catch { /* ignore */ }
  db.requestPersist();
  if (isCloud()) { try { await startSync(); if (!isFrozen()) await maybeImportLocal(); } catch (e) { console.warn('sync start', e); } }
}

// אייפון מתעלם מ-maximum-scale=1: צביטה על סרגל הכלים/שוליים הגדילה את כל הדף (כולל קנבסי התוכנית) בזום של ספארי עצמו –
// זה גרם לתקיעה, מסך אפור וקריסה. חוסמים את הזום המובנה; הזום של התוכנית עצמה (pointer events) ממשיך לעבוד כרגיל
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });

window.addEventListener('unhandledrejection', (e) => {
  const m = e.reason?.message || '';
  if (/הרשאה|permission/i.test(m)) { UI.toast(m, { type: 'error', ms: 4500 }); e.preventDefault(); }
});

main();
