// ה-Viewer: זום עמוק וחד, גרירה, Pinch, סימונים, מדידות, קישורים, השוואה, חיפוש, גרסאות
import { pushLayer } from './backstack.js';
import { t as tr, CHEV_FWD, CHEV_BACK, toggleLang, langButtonLabel } from './i18n.js';
import { dn, onNamesChange } from './names.js';
import * as OCR from './ocr.js';
import * as S from './store.js';
import * as db from './db.js';
import * as UI from './ui.js';
import * as diag from './diag.js';
import * as A from './actions.js';
import { openPdf, pageText, destroyDoc, shxItems, shxWords } from './pdfio.js';
import * as SS from './smartsearch.js';
import { Layer, mkCtx } from './layer.js';
import { h, icon, uid, clamp, clone, fmtDate, natural } from './util.js';
import {
  svg, LAYER_OF, RECT_TYPES, dist, drawItem, hitItem, handlesOf, boundsOf, corners, textBox,
  paperName, mpuFromRatio, fmtLen, kindOf, isMeas, MEAS_TOOLS, measureValue,
  canRotate, rotHandle, rotCenter, rotateItem, itemAngle, rotCorners, rotPt, rotPivot, itemRot, BOX_ROT, END_TYPES, normDeg, selFrame, inFrame, frameEls,
} from './markup.js';
import { APP_VERSION } from './version.js';
import { makeFloat, grip } from './float.js';
import { recognize, snapAngle } from './shape-recog.js';
const calAt = (c) => c.at || c.updatedAt || 0; // מתי הוגדרה הסקאלה
const LINE_TOOLS = new Set(['line', 'arrow', 'measure', 'calibrate']);
const AIM_TOOLS = new Set(['measure', 'calibrate', 'area', 'polyline', 'path', 'arc', 'circle']);
const TWO_PT_TOOLS = new Set(['measure', 'calibrate', 'circle']); // כלים שמסמנים שתי נקודות
const POLY_TYPES = new Set(['area', 'polyline', 'path']); // סוגי טיוטה מרובי נקודות
const POLY_TOOLS = new Set(['area', 'polyline', 'path', 'arc']); // כלים שדורשים דיוק: במגע – נקודה מעל האצבע + זכוכית מגדלת
// לחיצה כפולה בכלי ציור בוחרת סימון קיים מהסוג של הכלי (לחיצה אחת מוסיפה סימון חדש, גם מעל סימון קיים)
const REL_TYPES = { pen: ['pen'], line: ['line'], polyline: ['polyline'], arrow: ['arrow'], rect: ['rect'], ellipse: ['ellipse'], text: ['text'], highlight: ['highlight'], measure: ['measure'], area: ['area'], path: ['path'], arc: ['path'], circle: ['circle'], link: ['link'] };
const LOUPE_TYPES = new Set(['drag', 'pen', 'move', 'handle', 'rotate', 'seg']); // במגע: זכוכית מגדלת מעל האצבע (האצבע מסתירה את מה שמזיזים)
const snap45 = (a, p) => { const dx = p.x - a.x, dy = p.y - a.y, len = Math.hypot(dx, dy), r = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4); return { x: a.x + Math.cos(r) * len, y: a.y + Math.sin(r) * len }; };
import { prefs, savePrefs, COLORS, WIDTHS } from './prefs.js';
import { installStyle } from './viewer-style.js';
import { installPrint } from './viewer-print.js';
import * as CS from './cloud-sync.js';
import { isCloud, isAdmin } from './cloud.js';
import { exportMeasurementsXlsx } from './xlsx-export.js';
import { installCompare } from './viewer-compare.js';
import { installZones } from './viewer-zones.js';
import { installArea } from './viewer-area.js';
import { installGroups } from './viewer-groups.js';
import { installTextSel } from './viewer-textsel.js';
import { installMeasList } from './viewer-measlist.js';
import { installExc } from './viewer-exc.js';
import { canExc, canExcEdit, exceptionsScreen, EXC_COLOR } from './exceptions.js';
import * as SH from './item-share-ui.js';
import { SplitHost } from './split.js';

const PT = 96 / 72; // "100%" = גודל אמיתי ב-96 DPI
const GAP = 24;
const MAXS = PT * 64; // תקרה מוחלטת (6400%); בפועל מוגבל לפי גודל התוכנית והמכשיר – ראו maxScale()
const TOOLS = [
  { id: 'pan', icon: 'move', label: tr('הזזה') },
  { id: 'select', icon: 'cursor', label: tr('בחירה') },
  { id: 'textsel', icon: 'textSel', label: tr('בחירת טקסט') },
  { sep: true },
  { id: 'pen', icon: 'pen', label: tr('עט') },
  { id: 'line', icon: 'line', label: tr('קו') },
  { id: 'polyline', icon: 'polyline', label: tr('קו נקודות') },
  { id: 'arrow', icon: 'arrow', label: tr('חץ') },
  { id: 'rect', icon: 'rect', label: tr('מלבן') },
  { id: 'ellipse', icon: 'circle', label: tr('עיגול') },
  { id: 'text', icon: 'type', label: tr('טקסט') },
  { id: 'highlight', icon: 'highlight', label: tr('הדגשה') },
  { id: 'eraser', icon: 'eraser', label: tr('מחק') },
  { sep: true },
  { id: 'measure', icon: 'ruler', label: tr('מרחק') },
  { id: 'area', icon: 'polygon', label: tr('שטח') },
  { id: 'path', icon: 'route', label: tr('מסלול') },
  { id: 'arc', icon: 'arc', label: tr('קשת') },
  { id: 'circle', icon: 'circleMeas', label: tr('מעגל') },
  { sep: true },
  { id: 'link', icon: 'link', label: tr('קישור') },
  { sep: true },
  { id: 'exc', icon: 'flag', label: tr('חריג') },
  { sep: true },
  { id: 'region', icon: 'crop', label: tr('אזור') },
];

const lastView = new Map();
// סיבוב תצוגה לכל עמוד (0/90/180/270), נשמר במכשיר. הקובץ והסימונים לא משתנים – זה רק אופן ההצגה.
const ROT_KEY = 'plans.rot';
const rotOf = (vid, n) => { try { return ((JSON.parse(localStorage.getItem(ROT_KEY) || '{}')[vid + ':' + n] | 0) % 360 + 360) % 360; } catch { return 0; } };
const saveRot = (vid, n, r) => {
  try {
    const m = JSON.parse(localStorage.getItem(ROT_KEY) || '{}');
    if (r) { delete m[vid + ':' + n]; m[vid + ':' + n] = r; } else delete m[vid + ':' + n];
    const ks = Object.keys(m); for (const k of ks.slice(0, Math.max(0, ks.length - 500))) delete m[k];
    localStorage.setItem(ROT_KEY, JSON.stringify(m));
  } catch { /* ignore */ }
};


let cur = null;
let split = null; // תצוגה מפוצלת פעילה (SplitHost) – במקום cur
let pickCtx = null;
const ASSIST_TYPES = new Set(['seg', 'seg2', 'poly', 'drag', 'pen', 'aim']), EDGE_TYPES = new Set(['seg', 'drag', 'pen', 'move', 'handle', 'txtsel']);
export function startPick(ctx) { pickCtx = ctx; }
if (typeof window !== 'undefined') window.__viewer = () => cur;
// Ctrl+P: חלון ההדפסה של האפליקציה, ולא הדפסת הדף של הדפדפן (שיוצאת ריקה עם כותרת וקישור). בתוך חלון ההדפסה = "הדפס"
if (typeof window !== 'undefined') window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !(e.code === 'KeyP' || e.key.toLowerCase() === 'p')) return;
  e.preventDefault(); e.stopPropagation();
  if (e.repeat) return;
  const open = document.querySelectorAll('.modal-back.show');
  if (open.length) { open[open.length - 1].querySelector('.print-modal .modal-foot .btn.primary')?.click(); return; }
  if (document.querySelector('.modal-back')) return;
  const v = split && !split.dead ? split.active : cur;
  if (v) v.printDialog(); else UI.toast(tr('כדי להדפיס, פתחו קודם תוכנית'));
}, true);

export async function openViewer(root, planId, opts = {}) {
  if (split && !split.dead) { await split.routeOpen(planId, opts); return; }
  if (cur && cur.planId === planId) { await cur.handleOpts(opts); return; }
  await closeViewer();
  cur = new Viewer(root, planId, opts);
  await cur.init();
}
export async function closeViewer() {
  if (split) { const s = split; split = null; await s.teardown(); }
  if (cur) { const c = cur; cur = null; await c.destroy(); }
}
// כניסה לתצוגה מפוצלת מתוך צופה רגיל: בוחרים תוכנית שנייה, והתוכנית הנוכחית נשארת באותה נקודת תצוגה
async function enterSplit(v) {
  const p = await UI.planPicker({ title: tr('איזו תוכנית לפתוח לצד התוכנית הזו?'), startFolderId: v.plan?.folderId || null });
  if (!p || cur !== v) return;
  const root = v.root, keep = { page: v.pageNum, view: v.page ? v.viewCenter() : undefined, v: v.version?.id }, pid = v.planId;
  cur = null; await v.destroy();
  split = new SplitHost(Viewer, root, { onExit: (st) => exitSplit(root, st || { planId: pid, opts: keep }) });
  await split.add(pid, keep);
  await split.add(p.id, {});
}
async function exitSplit(root, st) {
  split = null;
  if (!st) { location.hash = '#/f/'; return; }
  try { history.replaceState(history.state, '', '#/p/' + st.planId); } catch { /* ignore */ }
  cur = new Viewer(root, st.planId, st.opts);
  await cur.init();
}

class Viewer {
  constructor(root, planId, opts, host = null) {
    this.root = root; this.planId = planId; this.opts = opts; this.host = host; this.dead = false;
    this.scale = 1; this.tx = 0; this.ty = 0; this.W = 1; this.H = 1; this.vw = 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.tool = 'pan'; this.fitMode = 'page';
    try { this.cont = localStorage.getItem('plans.cont') === '1'; } catch { this.cont = false; }
    this.ptrs = new Map(); this.gesture = null; this.pinch = null;
    this.items = { markups: [], measurements: [], links: [] };
    this.calibs = new Map(); this.history = []; this.redoStack = [];
    this.selected = null; this.draft = null;
    this.pageToken = 0; this.searchToken = 0; this.textCache = new Map();
    this.cmp = null; this.split = false; this.lastTap = { t: 0, x: 0, y: 0 };
    this.eraseSet = null; this.styleOpen = false; this._editBefore = null;
    this.rot = 0; this.region = null; this.cmpEditMode = null;
  }

  // ---------- בנייה ----------
  build() {
    this.titleEl = h('div', { class: 'v-title', title: this.host ? tr('לחצו כדי להחליף תוכנית בתצוגה הזו') : tr('לחצו לשם המלא, לגרסאות ולשינוי שם') });
    this.titleEl.addEventListener('click', () => (this.host ? this.host.pickFor(this) : A.planTitleDialog(this.planId, { versionId: this.version?.id, onCompare: (vid) => this.openCompare(vid) }).then(() => { this.plan = S.P.plans.get(this.planId) || this.plan; this.updateTitle(); })));
    const btn = (ic, label, fn) => h('button', { class: 'icon-btn', 'aria-label': label, title: label, onclick: fn }, icon(ic));
    this.stage = h('div', { class: 'v-stage' });
    this.layerA = new Layer();
    this.layerB = new Layer();
    this.layerB.el.style.display = 'none';
    this.layerN = new Layer(); this.layerP = new Layer();
    this.svg = svg('svg', { class: 'v-overlay', preserveAspectRatio: 'none' });
    this.gSearch = svg('g'); this.gCmp = svg('g'); this.gItems = svg('g'); this.gDraft = svg('g'); this.gSel = svg('g');
    // כל מה שמצויר במערכת הקואורדינטות של העמוד (סימונים, חיפוש, בחירה) נמצא בתוך gRot, שמסתובב יחד עם התוכנית
    this.gTxt = svg('g'); this.gRot = svg('g', { id: 'vrot-' + uid() }); this.gRot.append(this.gSearch, this.gTxt, this.gCmp, this.gItems, this.gDraft, this.gSel);
    this.gRegion = svg('g');
    this.svg.append(this.gRot, this.gRegion);
    this.loading = h('div', { class: 'v-loading' }, tr('טוען תוכנית…'));
    this.stage.append(this.layerA.el, this.layerB.el, this.layerN.el, this.layerP.el, this.svg, this.loading);

    this.topbar = h('header', { class: 'v-top' },
      this.host ? btn('x', tr('סגור תצוגה זו'), () => this.host.close(this)) : btn('back', tr('חזרה'), () => this.goBack()),
      this.titleEl,
      this.host ? btn('folder', tr('החלף תוכנית בתצוגה הזו'), () => this.host.pickFor(this)) : null,
      btn('search', tr('חיפוש בתוכנית'), () => this.openPanel('search')),
      btn('grid', tr('עמודים'), () => this.openPanel('pages')),
      btn('layers', tr('שכבות'), () => this.layersDialog()),
      btn('compare', tr('השוואת תוכניות'), () => this.openCompare()),
      btn('clock', tr('גרסאות'), () => A.versionsDialog(this.planId, { onChange: () => this.afterVersionsChange() })),
      btn('print', tr('הדפסה'), () => this.printDialog()),
      this.host ? btn('split', tr('תצוגה מפוצלת'), (e) => this.host.menu(this, e.currentTarget)) : null,
      btn('more', tr('עוד'), (e) => this.moreMenu(e.currentTarget)));
    // במסכים צרים מעבירים כפתורים משניים לתפריט ⋮ כדי שיישאר מקום לשם התוכנית
    this.topbar.querySelectorAll([tr('שכבות'), tr('השוואת תוכניות'), tr('גרסאות'), tr('הדפסה')].map((x) => `[aria-label="${x}"]`).join(',')).forEach((b) => b.classList.add('nh'));

    this.zoomLabel = h('button', { class: 'zl', onclick: () => this.setZoom100() }, '100%');
    const zbtn = (ic, label, dir) => { const b = btn(ic, label, () => {}); b.onclick = null; this.holdZoom(b, dir); return b; };
    this.zoomBar = h('div', { class: 'v-zoom v-float' }, grip(),
      zbtn('zoomIn', tr('הגדל (לחיצה ארוכה = הגדלה רציפה)'), 1),
      this.zoomLabel,
      zbtn('zoomOut', tr('הקטן (לחיצה ארוכה = הקטנה רציפה)'), -1),
      this.fsBtn = btn('expand', tr('מסך מלא'), () => this.toggleFullscreen()),
      this.splitBtn = btn('split', tr('תצוגה מפוצלת: פתיחת 2–3 תוכניות במקביל'), () => this.splitEnter()),
      btn('rotate', tr('סובב את התוכנית ב-90° (בכל לחיצה)'), () => this.rotate()),
      btn('maximize', tr('התאמה למסך: עמוד שלם / רוחב / גובה (לחיצות חוזרות מחליפות)'), () => this.cycleFit()),
      this.contBtn = btn('scroll', tr('גלילה רציפה (עמודים ברצף) / עמוד בודד'), () => this.setCont(!this.cont)));

    this.pageLabel = h('button', { class: 'pl', onclick: () => this.pagePrompt() }, '1 / 1');
    this.pageBar = h('div', { class: 'v-pages v-float' }, grip(),
      btn(CHEV_BACK, tr('עמוד קודם'), () => this.goPage(this.pageNum - 1)),
      this.pageLabel,
      btn(CHEV_FWD, tr('עמוד הבא'), () => this.goPage(this.pageNum + 1)));

    this.props = h('div', { class: 'v-props' });
    this.toolbar = h('div', { class: 'v-tools' });
    this.buildToolbar();
    this.panel = h('aside', { class: 'v-panel hidden' });
    this.cmpBar = h('div', { class: 'v-cmp hidden' });
    this.pickBar = h('div', { class: 'v-pick hidden' });
    this.exitImm = h('button', { class: 'v-exit-imm', 'aria-label': tr('הצג סרגלים'), onclick: () => this.el.classList.remove('immersive') }, icon('chevD'));

    this.sbarLabel = h('span', { class: 'sl' }, '');
    this.sbar = h('div', { class: 'v-sbar v-float hidden' }, grip(),
      btn('chevU', tr('תוצאה קודמת'), () => this.gotoMatch(this.search.idx - 1)),
      this.sbarLabel,
      btn('chevD', tr('תוצאה הבאה'), () => this.gotoMatch(this.search.idx + 1)),
      btn('list', tr('רשימת תוצאות'), () => this.openPanel('search')),
      btn('x', tr('סיום חיפוש'), () => this.clearSearch()));
    this.regionBar = h('div', { class: 'v-region v-float hidden' });
    this.sideBtn = this.host ? null : h('button', { class: 'v-sidetab', 'aria-label': tr('תפריט האפליקציה והגדרות'), title: tr('תפריט האפליקציה והגדרות'), onclick: (e) => this.openAppMenu(e.currentTarget) }, icon('chevR', 18));
    this.mid = h('div', { class: 'v-mid' }, this.stage, this.zoomBar, this.pageBar, this.sbar, this.regionBar, this.panel, this.sideBtn);
    this.exitFs = h('button', { class: 'v-exit-fs', 'aria-label': tr('כיווץ מסך מלא'), onclick: () => this.exitFullscreenMode() }, icon('x', 18), h('span', {}, tr('כיווץ מסך מלא')));
    // במסך מלא: חץ קטן שפותח/סוגר את כלי העריכה והאפשרויות מעל התוכנית
    this.fsToolsBtn = h('button', { class: 'v-fs-tools', 'aria-label': tr('כלי עריכה ואפשרויות'), onclick: () => { this.el.classList.toggle('fs-tools'); this._quietUntil = performance.now() + 250; } }, icon('chevU', 20));
    // במסך מלא בזמן השוואה: כפתור ייעודי שמציג/מסתיר את פקדי ההשוואה מעל התוכנית
    this.fsCmpBtn = h('button', { class: 'v-fs-cmp', 'aria-label': tr('פקדי ההשוואה'), title: tr('פקדי ההשוואה'), onclick: () => { this.el.classList.toggle('fs-cmp'); this._quietUntil = performance.now() + 250; requestAnimationFrame(() => this.cmpScrollHint?.()); } }, icon('compare', 18), h('span', {}, tr('השוואה')));
    this.el = h('div', { class: 'viewer' }, this.topbar, this.pickBar, this.mid,
      this.cmpBar, this.props, this.toolbar, this.exitImm, this.exitFs, this.fsToolsBtn, this.fsCmpBtn);
    this.root.append(this.el);
    makeFloat(this.zoomBar, { key: 'zoom', handle: '.fl-grip' }); makeFloat(this.pageBar, { key: 'pages', handle: '.fl-grip' });
    makeFloat(this.sbar, { key: 'sbar', handle: '.fl-grip' }); makeFloat(this.regionBar, { key: 'region', handle: '.fl-grip' });
    makeFloat(this.panel, { key: 'panel', handle: '.pn-head', resize: true, minW: 230, minH: 160 });
    this.el.classList.toggle('cont', !!this.cont); this.contBtn.classList.toggle('on', !!this.cont);
    this.fsBtn.classList.add('only-single'); this.splitBtn.classList.add('only-single');
    if (this.host) { // תצוגה בתוך פיצול: הסרגל התחתון משותף ויושב אצל המארח, ונכנסים אליו כשהתצוגה פעילה
      this.el.classList.add('pane');
      this.props.remove(); this.toolbar.remove();
      this.el.addEventListener('pointerdown', () => this.host.setActive(this), true);
    }
    this._onPop = () => {
      if (window.__layerPop) return; // "אחורה" שנוצל לסגירת תפריט/חלון
      if (!this._sPush) return;
      this._sPush = false;
      if (this.panelMode === 'search') { this.closePanel(); this.pushSearch(); } // שלב 1: סוגר את לוח החיפוש, הסימונים נשארים
      else this.clearSearch(); // שלב 2: מנקה את החיפוש
    };
    window.addEventListener('popstate', this._onPop);

    const s = this.stage;
    const ptrCtrl = (e) => { this._ptrCtrl = !!(e.ctrlKey || e.metaKey); };
    s.addEventListener('pointerdown', (e) => { ptrCtrl(e); this.onDown(e); });
    s.addEventListener('pointermove', (e) => { ptrCtrl(e); this.onMove(e); });
    s.addEventListener('pointerup', (e) => this.onUp(e));
    s.addEventListener('pointercancel', (e) => this.onUp(e, true));
    s.addEventListener('lostpointercapture', (e) => { if (this.ptrs.has(e.pointerId)) this.onUp(e, true); });
    s.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    s.addEventListener('contextmenu', (e) => { e.preventDefault(); this.rightClickMenu(e); });
    s.addEventListener('pointerleave', (e) => { if (!this.hovBar(e.relatedTarget)) this._hov = null; });
    // באמצע מדידה בלי לחיצה: גם מעל הסרגלים והכפתורים שליד קצה המסך התוכנית ממשיכה לזוז
    this._hovMove = (e) => {
      if (e.pointerType === 'touch' || this.gesture || !this.draft || this.stage.contains(e.target)) return;
      if (e.buttons || !this.hovBar(e.target)) { this._hov = null; return; }
      this.onMove(e);
    };
    this._hovStop = () => { if (!this.gesture) this._hov = null; };
    window.addEventListener('pointermove', this._hovMove, true);
    window.addEventListener('pointerdown', this._hovStop, true);
    document.documentElement.addEventListener('pointerleave', this._hovStop);
    s.addEventListener('dblclick', (e) => { if (POLY_TOOLS.has(this.tool)) { e.preventDefault(); this.finishArea(true); } else if (this.selected && this.selected.type === 'text') this.startInline(); else if (this.selected && this.selected.exc && this.tool !== 'exc') this.excOpen(this.selected); });
    // Ctrl אמיתי מהמקלדת (צביטה במשטח מגע שולחת גלגלת עם ctrlKey בלי ללחוץ על Ctrl – אותה משאירים כזום)
    this.keyFn = (e) => { if (e.key === 'Control' || e.key === 'Meta') this.ctrlHeld = true; this.onKey(e); };
    this.keyUpFn = (e) => { if (e.code === 'Space') this.spaceDown = false; if (e.key === 'Shift') this.shiftDown = false; if (e.key === 'Control' || e.key === 'Meta') this.ctrlHeld = false; };
    this._blurFn = () => { this.ctrlHeld = false; this._ptrCtrl = false; };
    window.addEventListener('blur', this._blurFn);
    // Ctrl נקלט גם בשלב הלכידה של החלון – כדי ששום רכיב אחר (שדה, תפריט, עורך טקסט) לא "יבלע" אותו
    this._ctrlCap = (e) => { if (e.key === 'Control' || e.key === 'Meta') this.ctrlHeld = e.type === 'keydown'; };
    window.addEventListener('keydown', this._ctrlCap, true); window.addEventListener('keyup', this._ctrlCap, true);
    document.addEventListener('keydown', this.keyFn);
    document.addEventListener('keyup', this.keyUpFn);
    this.ro = new ResizeObserver(() => this.onResize());
    this.ro.observe(this.stage);
    this._onFsChange = () => this.onFsChange();
    document.addEventListener('fullscreenchange', this._onFsChange);
    this.offItems = S.onItems((vids) => { if (this.version && vids && vids.includes(this.version.id)) this.reloadItems(); });
    if (isCloud()) SH.getPeople().then(() => { if (this.items) this.renderProps(); });
    this.measure();
    this.renderProps();
  }

  buildToolbar() {
    this.toolBtns = {};
    this.toolbar.textContent = '';
    this.grpBtn = h('button', { class: 'tool grp-tool', title: tr('קבוצות סימונים: מה להציג ובאיזו קבוצה לסמן'), onclick: () => this.openPanel('groups') }, icon('layers', 22), h('span', {}, tr('קבוצות')));
    this.toolbar.append(this.grpBtn, h('span', { class: 'tsep' }));
    for (const t of TOOLS) {
      if (t.sep) { this.toolbar.append(h('span', { class: 'tsep' })); continue; }
      const b = h('button', { class: 'tool', 'data-tool': t.id, title: t.label, onclick: () => this.setTool(t.id) }, icon(t.icon, 22), h('span', {}, t.label));
      this.toolBtns[t.id] = b;
      this.toolbar.append(b);
    }
    this.toolbar.append(h('span', { class: 'tsep' }));
    this.undoBtn = h('button', { class: 'tool', title: tr('בטל'), onclick: () => this.undo() }, icon('undo', 22), h('span', {}, tr('בטל')));
    this.redoBtn = h('button', { class: 'tool', title: tr('שחזר'), onclick: () => this.redo() }, icon('redo', 22), h('span', {}, tr('חזור')));
    this.toolbar.append(this.undoBtn, this.redoBtn);
    this.updateToolUI();
    this.updateUndo();
  }

  async init() {
    const plan = S.P.plans.get(this.planId);
    if (!plan) { UI.toast(tr('התוכנית לא נמצאה'), { type: 'error' }); location.hash = '#/f/'; return; }
    this.plan = plan;
    this.build();
    const o = this.opts;
    const vid = o.v && S.P.versions.get(o.v)?.planId === plan.id ? o.v : plan.currentVersionId;
    await this.loadVersion(vid, o);
  }

  async handleOpts(o) {
    this.opts = o;
    if (o.pick) this.showPickBar();
    const vid = o.v && S.P.versions.get(o.v)?.planId === this.planId ? o.v : null;
    if (vid && vid !== this.version?.id) { await this.loadVersion(vid, o); return; }
    if (!this.doc) return;
    if (o.page && o.page !== this.pageNum) await this.goPage(o.page, { view: this.viewOf(o), fresh: true });
    else if (o.view || o.x != null) { const v = this.viewOf(o); if (v) this.applyView(v); }
    if (o.query) this.runSearch(o.query, true);
    if (o.cmp) this.openCompare(o.cmp);
    if (o.sel) this.gotoItemId(o.sel);
    if (o.print) { try { history.replaceState(history.state, '', '#/p/' + this.planId); } catch { /* ignore */ } this.printDialog(); }
  }
  viewOf(o) {
    if (o.view) return o.view;
    if (o.x != null && o.y != null && o.z != null) return { cx: o.x, cy: o.y, scale: o.z };
    return null;
  }

  async loadVersion(vid, o = {}) {
    const ver = S.P.versions.get(vid);
    this.version = ver;
    this.loading.style.display = '';
    this.loading.textContent = tr('טוען תוכנית…');
    if (ver) { const n0 = o.page || lastView.get(vid + ':last') || 1; this.layerA.prefetch(vid, n0, rotOf(vid, n0)); }
    const blob = await S.getFileBlob(vid);
    if (!blob || !ver || ver.broken) { this.showFallback(blob ? tr('ה-Viewer הפנימי לא הצליח לפתוח את הקובץ הזה.') : tr('הקובץ לא נמצא באחסון המקומי.')); return; }
    let doc;
    try { doc = await openPdf(blob, { interactive: true }); } catch (e) {
      console.error(e);
      this.showFallback(e?.name === 'PasswordException' ? tr('הקובץ מוגן בסיסמה.') : tr('ה-Viewer הפנימי לא הצליח לפתוח את הקובץ הזה.'));
      return;
    }
    if (this.dead) { destroyDoc(doc); return; }
    destroyDoc(this.doc);
    this.doc = doc; this.numPages = doc.numPages; this.textCache.clear();
    this.search = null;
    const [mk, ms, ln, cal] = await Promise.all(['markups', 'measurements', 'links', 'calibrations'].map((s) => db.byIndex(s, 'versionId', vid)));
    this.items = { markups: mk, measurements: ms, links: ln };
    this.setCals(cal); this.fixMyCals();
    this.history = []; this.redoStack = [];
    this.updateUndo(); this.updateTitle();
    const first = clamp(o.page || lastView.get(vid + ':last') || 1, 1, this.numPages);
    await this.goPage(first, { view: this.viewOf(o), fresh: !!o.page });
    if (o.pick) this.showPickBar();
    if (o.query) this.runSearch(o.query, true);
    if (o.cmp) this.openCompare(o.cmp);
    if (o.sel) this.gotoItemId(o.sel);
    if (o.print) { try { history.replaceState(history.state, '', '#/p/' + this.planId); } catch { /* ignore */ } this.printDialog(); }
  }

  // פתיחה ממסך החריגים / מאזהרת מחיקה: קופצים לסימון ובוחרים אותו
  gotoItemId(id) {
    const it = [...(this.items?.markups || []), ...(this.items?.measurements || [])].find((x) => x.id === id);
    if (it) this.measGo(it).catch(() => {});
  }

  showFallback(msg) {
    this.loading.style.display = 'none';
    const box = h('div', { class: 'v-fallback' },
      icon('alert', 44), h('h3', {}, tr('לא ניתן להציג את התוכנית')), h('p', {}, msg),
      h('p', { class: 'hint' }, tr('הקובץ המקורי שמור ולא שונה. אפשר להוריד אותו או לפתוח אותו באפליקציית PDF אחרת.')),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => A.openWithDialog(this.plan, this.version?.id) }, icon('share', 18), tr('פתח באמצעות…')),
        h('button', { class: 'btn', onclick: () => A.downloadVersion(this.version?.id, this.plan.name) }, icon('download', 18), tr('הורד'))));
    this.stage.append(box);
    this.updateTitle();
  }

  updateTitle() {
    if (!this._nameSub) this._nameSub = onNamesChange(() => { if (this.plan) this.updateTitle(); });
    const vs = S.versionsOf(this.planId);
    const v = this.version;
    const isCur = v && this.plan.currentVersionId === v.id;
    this.titleEl.replaceChildren(
      h('b', { title: this.plan.name }, dn(this.plan.name), h('span', { class: 'ted' }, icon(this.host ? 'swap' : 'edit', 13))),
      h('small', {}, [v && vs.length + S.verBase(this.planId) > 1 ? `V${S.verNo(v)}/${vs.length + S.verBase(this.planId)} · ${fmtDate(v.date)}` : null, v && !isCur ? tr('גרסה ישנה') : null].filter(Boolean).join(' · ') || S.planPathText(this.plan)));
    this.titleEl.classList.toggle('old', !!(v && !isCur));
  }
  afterVersionsChange() {
    if (!S.P.plans.has(this.planId)) return;
    if (this.version && !S.P.versions.has(this.version.id)) { this.loadVersion(this.plan.currentVersionId, {}); return; }
    this.updateTitle();
  }

  goBack() {
    if (this.panelMode === 'search') { this.closePanel(); return; }
    if (this.search) { this.clearSearch(); return; }
    if (this.host) { this.host.close(this); return; }
    if (pickCtx && this.opts.pick) pickCtx = null;
    if (window.__navCount > 0) history.back();
    else location.hash = '#/f/' + (this.plan.folderId || '');
  }

  // ---------- מדידות תצוגה ----------
  measure() {
    this.W = this.stage.clientWidth || 1;
    this.H = this.stage.clientHeight || 1;
    this.vw = this.split ? this.W / 2 : this.W;
    if (this.split) {
      this.layerA.el.style.clipPath = `inset(0 ${this.W - this.vw}px 0 0)`;
      this.layerB.el.style.clipPath = `inset(0 0 0 ${this.vw}px)`;
      this.layerB.sx = this.vw;
    } else {
      this.layerA.el.style.clipPath = ''; this.layerB.el.style.clipPath = ''; this.layerB.sx = 0;
    }
    if (this.cmp) this.updateZoneClips?.();
  }
  onResize() {
    // בזמן מעבר למסך מלא / יציאה ממנו הדפדפן שולח הרבה אירועי שינוי גודל. מחכים שהמעבר יסתיים ומחשבים פעם אחת.
    const left = (this._quietUntil || 0) - performance.now();
    if (left > 0) { clearTimeout(this._rt); this._rt = setTimeout(() => this.doResize(), left + 30); return; }
    this.doResize();
  }
  doResize() {
    const w = this.W, hh = this.H;
    this.measure();
    this.el.querySelectorAll('.floated').forEach((x) => x._place?.());
    if (w === this.W && hh === this.H) return;
    if (!this.page) return;
    if (this.fitMode) this.fit(this.fitMode); else this.setView(this.scale, this.tx, this.ty);
  }
  maxScale() { return MAXS; } // זום מלא (עד 6400%). את חדות הרינדור במכשיר חלש מווסתת שכבת העמוד (ראו safeK ב-layer.js), לא תקרת הזום
  minScale() { return Math.min(this.vw / this.pw, this.H / this.ph) * 0.4; }
  clampView(s, tx, ty) {
    const M = 60, pw = this.pw * s, ph = this.ph * s;
    tx = pw <= this.vw ? (this.vw - pw) / 2 : clamp(tx, this.vw - pw - M, M);
    if (this.cont) { // גלילה רציפה: מותר לגלול עד סוף העמוד הסמוך
      const up = this.layerP.page ? (this.layerP.ph + GAP) * s : 0, dn = this.layerN.page ? (this.layerN.ph + GAP) * s : 0;
      ty = clamp(ty, this.H - ph - M - dn - (this.bottomPad || 0), M + up);
      return [tx, ty];
    }
    const bp = this.bottomPad || 0; // מקום נוסף למטה כשחלונית העיצוב פתוחה, כדי שאפשר יהיה להעלות פריט מעליה
    ty = ph <= this.H ? (bp ? clamp(ty, (this.H - ph) / 2 - bp, (this.H - ph) / 2) : (this.H - ph) / 2) : clamp(ty, this.H - ph - M - bp, M);
    return [tx, ty];
  }
  setView(scale, tx, ty, { keepFit = false } = {}) {
    if (!this.page) return;
    scale = clamp(scale, this.minScale(), this.maxScale());
    [tx, ty] = this.clampView(scale, tx, ty);
    if (this.cont) {
      const sh = this.maybeShift(scale, tx, ty);
      if (sh) { [tx, ty] = this.clampView(scale, sh[0], sh[1]); }
    }
    if (!keepFit) this.fitMode = null;
    this.scale = scale; this.tx = tx; this.ty = ty;
    this.applyTransform();
    this.positionInline?.();
    this.scheduleDetail();
    this.updateZoomUI();
  }
  applyTransform() {
    const { scale, tx, ty, vw, H, dpr } = this;
    this.svg.style.width = vw + 'px';
    this.svg.setAttribute('viewBox', `${-tx / scale} ${-ty / scale} ${vw / scale} ${H / scale}`);
    this.layerA.place(scale, tx, ty, dpr);
    if (this.cmp) this.layerB.place(scale, tx, ty, dpr);
    if (this.chEls) this.chEls.forEach((c) => { c.style.display = 'none'; }); // בזמן הזזה/זום מציגים את התוכנית הרגילה, ההדגשה מתעדכנת אחרי שהתנועה נעצרת
    if (this.region) this.renderRegion();
    if (this.cmp) this.placeZones?.();
    const cc = this.cmp; if (this.cmpEditMode || (cc && ((cc.regs && cc.regs.length) || (cc.zones && cc.zones.length)))) this.scheduleCmpEdits?.();
    if (this.cont) { this.layerN.place(scale, tx, ty, dpr); this.layerP.place(scale, tx, ty, dpr); }
    if (this.selected || this.draft) { this.renderSel(); this.renderDraft(); }
  }
  scheduleDetail(delay = 140) {
    clearTimeout(this.dt);
    this.dt = setTimeout(() => this.renderDetails(), delay);
  }
  renderDetails() {
    if (!this.page) return;
    // כיתובי המדידות נשארים בגודל קריא בכל זום: אחרי שהזום נעצר מציירים אותם מחדש לפי הזום החדש
    // (בלי זה, מדידה שנוצרה בזום גבוה קיבלה כיתוב זעיר אחרי התרחקות, והוא הופיע רק אחרי הזזת קצה)
    if (this._itemsSc && Math.abs(Math.log(this.scale / this._itemsSc)) > 0.05 && !this.inl
      && (this.items.measurements.some((i) => i.page === this.pageNum) || this.items.markups.some((i) => i.page === this.pageNum && i.type === 'polyline' && i.showLen))) this.renderItems();
    const { scale, tx, ty, W, H, dpr } = this;
    this.layerA.renderDetail(scale, tx, ty, W, H, dpr);
    if (this.cmp && (this.cmp.mode === 'changes' || this.cmp.mode === 'sidechanges' || this.cmp.mode === 'blink')) this.renderChanges();
    else if (this.cmp) this.layerB.renderDetail(scale, tx, ty, W, H, dpr);
    if (this.cmp) this.renderZoneDetails?.();
    if (this.cont) {
      const nTop = ty + (this.ph + GAP) * scale, pBot = ty - GAP * scale;
      if (this.layerN.page && nTop < H) this.layerN.renderDetail(scale, tx, ty, W, H, dpr); else this.layerN.removeDetail();
      if (this.layerP.page && pBot > 0) this.layerP.renderDetail(scale, tx, ty, W, H, dpr); else this.layerP.removeDetail();
    }
  }
  // ---------- גלילה רציפה ----------
  placeNeighbors() {
    const N = this.layerN, P = this.layerP;
    N.dx = (this.pw - N.pw) / 2; N.dy = this.ph + GAP;
    P.dx = (this.pw - P.pw) / 2; P.dy = -(P.ph + GAP);
  }
  async loadNeighbors() {
    const show = this.cont && !this.cmp && !this.split;
    for (const [L, n] of [[this.layerN, this.pageNum + 1], [this.layerP, this.pageNum - 1]]) {
      if (!show || n < 1 || n > this.numPages) { if (L.n) L.clear(); continue; }
      if (L.n === n) continue;
      const tok = this.pageToken;
      L.clear();
      const pg = await this.doc.getPage(n);
      if (tok !== this.pageToken || this.dead || !this.cont) return;
      L.n = n;
      L.rot = rotOf(this.version.id, n); L.cacheId = this.version.id;
      L.setPage(pg);
    }
    this.placeNeighbors();
    this.applyTransform();
    this.scheduleDetail(60);
  }
  maybeShift(scale, tx, ty) {
    const mid = this.H / 2;
    let dir = 0;
    if (this.layerN.page && this.layerN.n === this.pageNum + 1 && ty + (this.ph + GAP / 2) * scale < mid) dir = 1;
    else if (this.layerP.page && this.layerP.n === this.pageNum - 1 && ty - (GAP / 2) * scale > mid) dir = -1;
    if (!dir) return null;
    const oldpw = this.pw, oldph = this.ph;
    this.storeView();
    if (dir > 0) { const t = this.layerP; this.layerP = this.layerA; this.layerA = this.layerN; this.layerN = t; }
    else { const t = this.layerN; this.layerN = this.layerA; this.layerA = this.layerP; this.layerP = t; }
    (dir > 0 ? this.layerN : this.layerP).clear();
    this.layerA.dx = this.layerA.dy = 0;
    this.pageNum += dir; this.page = this.layerA.page; this.layerA.n = this.pageNum;
    this.pw = this.layerA.pw; this.ph = this.layerA.ph;
    this.rot = this.layerA.rot || 0; this.updateRotTransform();
    this.pageToken++;
    this.selected = null; this.draft = null; this.gesture = this.gesture && this.gesture.type === 'pan' ? this.gesture : null; this.eraseSet = null;
    const ntx = tx + (oldpw - this.pw) * scale / 2;
    const nty = dir > 0 ? ty + (oldph + GAP) * scale : ty - (this.ph + GAP) * scale;
    this.placeNeighbors();
    this.renderItems(); this.renderProps(); this.updatePageUI();
    lastView.set(this.version.id + ':last', this.pageNum);
    if (this.panelMode === 'pages') this.markThumb();
    if (this.search) this.renderSearchHits();
    this.loadNeighbors();
    return [ntx, nty];
  }
  setCont(on, { quiet = false } = {}) {
    if (on && (this.cmp || this.split)) { UI.toast(tr('גלילה רציפה לא זמינה בזמן השוואת תוכניות')); return; }
    this.cont = !!on;
    try { localStorage.setItem('plans.cont', on ? '1' : '0'); } catch { /* ignore */ }
    this.el.classList.toggle('cont', this.cont);
    this.contBtn?.classList.toggle('on', this.cont);
    if (!this.cont) { this.layerN.clear(); this.layerP.clear(); this.fit('page'); }
    else { this.fit('width'); this.loadNeighbors(); }
    if (!quiet) UI.toast(this.cont ? tr('גלילה רציפה: גוללים מעלה/מטה בין העמודים') : tr('מצב עמוד בודד'), { ms: 1800 });
  }
  fit(mode) {
    if (!this.page) return;
    this.fitMode = mode;
    const s = mode === 'width' ? this.vw / this.pw : mode === 'height' ? this.H / this.ph : Math.min(this.vw / this.pw, this.H / this.ph) * 0.98;
    this.setView(s, (this.vw - this.pw * s) / 2, mode === 'width' ? 0 : (this.H - this.ph * s) / 2, { keepFit: true });
  }
  // כפתור התאמה אחד שמחליף בין: עמוד שלם → רוחב → גובה (מדלג על מצבים שנראים זהים)
  cycleFit() {
    if (!this.page) return;
    const sw = this.vw / this.pw, sh = this.H / this.ph, sp = Math.min(sw, sh) * 0.98;
    const all = [['page', sp, tr('כל העמוד במסך')], ['width', sw, tr('התאמה לרוחב המסך')], ['height', sh, tr('התאמה לגובה המסך')]];
    const kept = [];
    for (const m of all) if (!kept.some((k) => Math.abs(k[1] / m[1] - 1) < 0.04)) kept.push(m);
    const i = kept.findIndex((k) => k[0] === this.fitMode);
    const next = kept[(i + 1) % kept.length];
    this.fit(next[0]);
    UI.toast(next[2], { ms: 1400 });
  }
  async renameDialog() {
    await A.renamePlanDialog(this.planId);
    this.plan = S.P.plans.get(this.planId) || this.plan;
    this.updateTitle();
  }
  // לחיצה קצרה: זום בצעד; לחיצה ארוכה: זום רציף וחלק (מהיר יותר ככל שממשיכים) סביב מרכז התצוגה
  holdZoom(b, dir) {
    let raf = 0, t0 = 0, timer = 0, held = false, last = 0;
    const stop = () => { clearTimeout(timer); cancelAnimationFrame(raf); raf = 0; };
    const loop = (now) => {
      const dt = Math.min(50, now - last); last = now;
      const rate = 0.0010 + Math.min(0.0012, (now - t0) / 1.5e6); // לוגריתמי לאלפית שנייה
      this.zoomAt(this.vw / 2, this.H / 2, Math.exp(dir * rate * dt));
      raf = requestAnimationFrame(loop);
    };
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault(); held = false; stop();
      try { b.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      timer = setTimeout(() => { held = true; t0 = last = performance.now(); raf = requestAnimationFrame(loop); }, 280);
    });
    const up = () => { const was = held; stop(); if (!was && timer) { /* קצר */ } held = false; };
    b.addEventListener('pointerup', (e) => { const was = held; stop(); held = false; if (!was) this.zoomBy(dir > 0 ? 1.6 : 1 / 1.6); });
    b.addEventListener('pointercancel', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.zoomBy(dir > 0 ? 1.6 : 1 / 1.6); } });
  }
  setZoom100() { this.zoomAt(this.vw / 2, this.H / 2, PT / this.scale); }
  zoomBy(f) { this.zoomAt(this.vw / 2, this.H / 2, f); }
  zoomAt(x, y, f) {
    const ns = clamp(this.scale * f, this.minScale(), this.maxScale());
    const px = (x - this.tx) / this.scale, py = (y - this.ty) / this.scale;
    this.setView(ns, x - px * ns, y - py * ns);
  }
  // מרכז התצוגה בקואורדינטות העמוד המקורי (בלתי תלוי בסיבוב התצוגה)
  viewCenter() { const o = this.d2o((this.vw / 2 - this.tx) / this.scale, (this.H / 2 - this.ty) / this.scale); return { cx: o.x, cy: o.y, scale: this.scale }; }
  applyView(v) { const d = this.o2d(v.cx, v.cy); this.setView(v.scale, this.vw / 2 - d.x * v.scale, this.H / 2 - d.y * v.scale); }
  updateZoomUI() { this.zoomLabel.textContent = Math.round((this.scale / PT) * 100) + '%'; }

  // ---------- עמודים ----------
  async goPage(n, { view = null, fresh = false } = {}) {
    if (!this.doc) return;
    n = clamp(n, 1, this.numPages);
    const token = ++this.pageToken;
    this.storeView();
    this.loading.style.display = '';
    const page = await this.doc.getPage(n);
    if (token !== this.pageToken || this.dead) return;
    this.pageNum = n; this.page = page;
    if (this.cont) { this.layerN.clear(); this.layerP.clear(); }
    this.selected = null; this.draft = null; this.gesture = null; this.eraseSet = null; this._hov = null;
    this.tsClear?.({ quiet: true });
    this.clearRegion();
    this.rot = rotOf(this.version.id, n); this.layerA.rot = this.rot;
    this.measure();
    this.layerA.cacheId = this.version.id;
    this.layerA.onPreview = () => { if (token === this.pageToken) this.loading.style.display = 'none'; };
    this.layerA.setPage(page).then(() => { if (token === this.pageToken) this.loading.style.display = 'none'; });
    this.pw = this.layerA.pw; this.ph = this.layerA.ph;
    this.updateRotTransform();
    if (this.cmp) this.loadCompareLayer();
    const saved = lastView.get(`${this.version.id}:${n}`);
    if (view) this.applyView(view);
    else if (saved && !fresh) this.applyView(saved);
    else this.fit(this.cont ? 'width' : 'page');
    lastView.set(this.version.id + ':last', n);
    this.renderItems(); this.renderProps(); this.updatePageUI();
    this.scheduleDetail(30);
    if (this.panelMode === 'pages') this.markThumb();
    if (this.search) this.renderSearchHits();
    if (this.cont) this.loadNeighbors();
  }
  storeView() {
    if (this.page && this.version) lastView.set(`${this.version.id}:${this.pageNum}`, this.viewCenter());
  }
  updatePageUI() {
    this.pageLabel.textContent = `${this.pageNum} / ${this.numPages}`;
    this.pageBar.style.display = this.numPages > 1 ? '' : 'none';
    this.updateZoomUI();
  }
  async pagePrompt() {
    const v = await UI.promptBox({ title: tr('מעבר לעמוד'), label: tr('מספר עמוד (1–{0})', this.numPages), value: String(this.pageNum), okText: tr('עבור') });
    const n = parseInt(v, 10);
    if (n >= 1 && n <= this.numPages) this.goPage(n);
  }

  // ---------- קואורדינטות ----------
  rotOfPage(n) { return rotOf(this.version.id, n); }
  local(e) { const r = this.stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  viewX(x) { return this.split && x > this.vw ? x - this.vw : x; }
  // נקודת מסך -> קואורדינטות העמוד המקורי (לפני סיבוב התצוגה), שבהן שמורים כל הסימונים
  toPage(pt) { return this.d2o((this.viewX(pt.x) - this.tx) / this.scale, (pt.y - this.ty) / this.scale); }
  // "תצוגה" = הקואורדינטות אחרי סיבוב התצוגה (pw×ph); "מקור" = לפני הסיבוב (ow×oh)
  get ow() { return this.rot % 180 ? this.ph : this.pw; }
  get oh() { return this.rot % 180 ? this.pw : this.ph; }
  o2d(x, y) {
    switch (this.rot) { case 90: return { x: this.oh - y, y: x }; case 180: return { x: this.ow - x, y: this.oh - y }; case 270: return { x: y, y: this.ow - x }; default: return { x, y }; }
  }
  d2o(X, Y) {
    switch (this.rot) { case 90: return { x: Y, y: this.oh - X }; case 180: return { x: this.ow - X, y: this.oh - Y }; case 270: return { x: this.ow - Y, y: X }; default: return { x: X, y: Y }; }
  }
  rotMatrix(rot = this.rot, ow = this.ow, oh = this.oh) {
    switch (rot) { case 90: return `matrix(0 1 -1 0 ${oh} 0)`; case 180: return `matrix(-1 0 0 -1 ${ow} ${oh})`; case 270: return `matrix(0 -1 1 0 0 ${ow})`; default: return ''; }
  }
  updateRotTransform() { this.gRot.setAttribute('transform', this.rotMatrix()); }
  // סיבוב התוכנית ב-90° עם כיוון השעון (נשמר לעמוד הזה). הקובץ והסימונים לא משתנים – זה רק אופן ההצגה.
  rotate() {
    if (!this.page || this.dead) return;
    if (this.draft) this.cancelDraft();
    const oldPh = this.ph, B = this.cmp && this.layerB.page ? this.layerB : null, bh = B ? B.ph : 0;
    const reg = this.region ? { ...this.region } : null;
    this.rot = (this.rot + 90) % 360;
    saveRot(this.version.id, this.pageNum, this.rot);
    this.layerA.rot = this.rot;
    this.layerA.setPage(this.page);
    this.pw = this.layerA.pw; this.ph = this.layerA.ph;
    this.updateRotTransform();
    if (B) { // תוכנית ההשוואה מסתובבת יחד עם הפתוחה, וההיסט שלה מתעדכן בהתאם
      const ndx = oldPh - B.dy - B.s * bh, ndy = B.dx;
      B.rot = (B.rot + 90) % 360; B.setPage(B.page); B.dx = ndx; B.dy = ndy;
      this.zonesRotateView(oldPh, bh);
    }
    if (reg) this.region = { x0: oldPh - reg.y1, y0: reg.x0, x1: oldPh - reg.y0, y1: reg.x1 };
    this.hideChanges();
    this.fit(this.cont ? 'width' : 'page');
    this.renderItems();
    if (this.search) this.renderSearchHits();
    if (this.cont) this.loadNeighbors();
    this.scheduleDetail(30);
    this.updateRegionUI();
    UI.toast(tr('סיבוב: {0}°', this.rot), { ms: 1200 });
  }

  // ---------- מחוות ----------
  onWheel(e) {
    e.preventDefault();
    if (!this.page) return;
    // Ctrl אמיתי (ולא צביטה במשטח מגע, שגם היא נשלחת כגלגלת עם ctrlKey): לפי המקלדת, לפי אירוע העכבר האחרון, או לפי צורת האירוע –
    // גלגלת עכבר שולחת צעדים שלמים וגדולים, צביטה שולחת ערכים קטנים ושבורים. בלי זה, אחרי שהמקש "לא נקלט" Ctrl + גלגלת עשה זום ענק
    const wheelish = e.deltaMode !== 0 || (!e.deltaX && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40);
    const realCtrl = (e.ctrlKey || e.metaKey) && (this.ctrlHeld || this._ptrCtrl || wheelish);
    if (realCtrl && !e.shiftKey) { // Ctrl + גלגלת: גלילה למעלה ולמטה (גלגלת למטה = החלק התחתון של התוכנית)
      const d = (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * (e.deltaMode === 1 ? 16 : 1);
      this.setView(this.scale, this.tx, this.ty - d);
      return;
    }
    if (e.shiftKey && !e.ctrlKey) { // Shift + גלגלת: הזזה ימינה ושמאלה (כמו ב-Foxit)
      const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode === 1 ? 16 : 1);
      this.setView(this.scale, this.tx - d, this.ty);
      return;
    }
    if (e.altKey && this.cmp && this.layerB.page) { // Alt + גלגלת: שינוי גודל של תוכנית אחת (היעד שנבחר), סביב הסמן
      const p0 = this.local(e);
      this.alBegin();
      this.relZoom(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 16 : 1) * 0.0018), this.viewX(p0.x), p0.y);
      clearTimeout(this._alT); this._alT = setTimeout(() => { this.alEnd(true); this.scheduleDetail(30); this.cmpUI?.refresh?.(); }, 300);
      return;
    }
    const pt = this.local(e);
    const k = e.ctrlKey ? 0.012 : 0.0018;
    const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 16 : 1) * k);
    this.zoomAt(this.viewX(pt.x), pt.y, f);
  }
  onDown(e) {
    if (!this.page) return;
    if (e.pointerType === 'mouse' && e.button > 2) return;
    this._ptrType = e.pointerType;
    try { this.stage.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const pt = this.local(e);
    if (e.isPrimary && this.ptrs.size) { this.ptrs.clear(); this.pinch = null; this.assist = null; if (this.gesture) this.abortGesture(); } // אצבע ראשונה חדשה = אין נגיעות אחרות; מנקה נגיעה "תקועה" שגרמה לקפיצות
    this.ptrs.set(e.pointerId, pt);
    // יד שנייה בזמן שהראשונה באמצע שרטוט/מדידה: היד השנייה מזיזה ומגדילה את התוכנית, והמדידה נשארת בידך הראשונה
    const g0 = this.gesture;
    if (g0 && ASSIST_TYPES.has(g0.type) && e.pointerId !== g0.id && !this.pinch && (this.assist || this.drawing(g0))) {
      if (!this.assist) this.assist = { pts: new Map() };
      if (this.assist.pts.size < 2) { this.assist.pts.set(e.pointerId, pt); this.assistReset(); }
      return;
    }
    if (this.ptrs.size === 2) { this.abortGesture(); this.startPinch(); return; }
    if (this.ptrs.size > 2) return;
    const forcePan = e.button === 1 || e.button === 2 || this.spaceDown;
    const t0 = performance.now();
    if (forcePan || this.tool === 'pan') {
      // בהשוואה: כפתור שמאלי בעכבר = הזזת שתי התוכניות יחד (כל התצוגה), כפתור ימני = הזזת תוכנית אחת בלבד (הנבחרת).
      // במגע/עט: ההזזה היא של שתיהן, או של תוכנית אחת כשנבחר הכפתור "ישנה"/"חדשה" בסרגל ההשוואה.
      const mouse = e.pointerType === 'mouse';
      const align = !!(this.cmp && this.layerB.page && (mouse ? (e.button === 2 && !this.spaceDown) : (this.alignDrag && this.tool === 'pan')));
      this.gesture = { type: align ? 'align' : 'pan', id: e.pointerId, x: pt.x, y: pt.y, sx: pt.x, sy: pt.y, t0, moved: false, mouse, btn: mouse ? e.button : 0 };
      if (align) { this.alBegin(); this.startAlignPreview(); }
      return;
    }
    this.toolDown(pt, e);
  }
  abortGesture() {
    const g = this.gesture;
    if (g && (g.type === 'move' || g.type === 'handle' || g.type === 'rotate') && this.selected) { const b = clone(g.before); if (!('rot' in b)) delete this.selected.rot; Object.assign(this.selected, b); this.renderItems(); }
    this.hideLoupe();
    this.assist = null;
    if (g && g.hold) clearTimeout(g.hold);
    if (g && g.type === 'erase') { this.eraseSet = null; this.renderItems(); }
    if (g && g.type === 'region') { if (g.hd === 'new') this.clearRegion(); else { this.region = g.r0; this.renderRegion(); } }
    if (g && g.type === 'cmpedit') this.gDraft.textContent = '';
    if (g && g.type === 'cmpzone') { this.gDraft.textContent = ''; if (this.zoneDraft) this.renderZoneDraft(); }
    if (g && g.type === 'align') { this.alEnd(); this.endAlignPreview(); }
    if (g && g.type === 'aim') this.aimEnd();
    if (g && (g.type === 'drag' || g.type === 'pen' || g.type === 'seg')) this.draft = null;
    this.gesture = null;
    this.renderDraft();
  }
  startPinch() {
    const [a, b] = [...this.ptrs.values()];
    if (this.cmp && this.alignDrag && this.tool === 'pan' && this.layerB.page) { // הזזת תוכנית אחת של תוכנית ההשוואה: צביטה = שינוי גודל שלה (סביב מרכז הצביטה), הזזה = הזזה שלה
      this.alBegin(); this.startAlignPreview();
      this.pinch = { mode: 'align', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      return;
    }
    const sel = this.selected;
    if (sel && sel.type === 'text' && this.canEditItem(sel)) { // צביטה על טקסט נבחר משנה את גודל הטקסט ולא את הזום
      const mid = this.toPage({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const bb = textBox(sel), pad = 80 / this.scale;
      if (mid.x >= bb.x0 - pad && mid.x <= bb.x1 + pad && mid.y >= bb.y0 - pad && mid.y <= bb.y1 + pad) {
        this.pinch = { mode: 'text', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, f0: sel.fontSize, before: clone(sel) };
        return;
      }
    }
    this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, s0: this.scale, tx0: this.tx, ty0: this.ty };
  }
  doPinch() {
    const [a, b] = [...this.ptrs.values()];
    const p = this.pinch;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    if (p.mode === 'align') { // צביטה: שינוי גודל + הזזה של התוכנית שנבחרה, בצעדים קטנים
      const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.relMove(c.x - p.c0.x, c.y - p.c0.y);
      this.relZoom(d / p.d0, this.viewX(c.x), c.y);
      p.d0 = d; p.c0 = c;
      return;
    }
    if (p.mode === 'text') {
      this.selected.fontSize = Math.max(2, p.f0 * clamp(d / p.d0, 0.15, 10));
      this.renderItems();
      return;
    }
    const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const ns = clamp(p.s0 * (d / p.d0), this.minScale(), this.maxScale());
    const c0x = this.viewX(p.c0.x), cx = this.viewX(c.x);
    const px = (c0x - p.tx0) / p.s0, py = (p.c0.y - p.ty0) / p.s0;
    this.setView(ns, cx - px * ns, c.y - py * ns);
  }
  // האם האצבע הראשונה כבר באמצע שרטוט (זזה ממקום הנגיעה)? אם לא – אצבע שנייה היא צביטה/הזזה רגילה של התוכנית
  drawing(g) {
    if (performance.now() - (g.t || 0) < 300) return false; // שתי אצבעות שנוגעות כמעט יחד = צביטה (זום/הזזה), לא התחלת סימון
    if (g.type === 'aim') return true; // מדידה/כיול במגע: אחרי שהאצבע הראשונה מכוונת (החזקה מכוונת), היד השנייה מזיזה ומגדילה את התוכנית
    if (g.type === 'pen') return !!(this.draft && this.draft.pts.length > 3);
    const q = this.ptrs.get(g.id);
    return !!g.moved || (!!q && Math.hypot(q.x - g.sx, q.y - g.sy) > 12 && (g.type === 'drag' || g.type === 'seg'));
  }
  assistReset() {
    const a = this.assist; if (!a) return;
    const l = [...a.pts.values()];
    a.n = l.length;
    a.c = { x: l.reduce((s, q) => s + q.x, 0) / l.length, y: l.reduce((s, q) => s + q.y, 0) / l.length };
    a.d = l.length > 1 ? Math.hypot(l[0].x - l[1].x, l[0].y - l[1].y) || 1 : 0;
  }
  assistMove() {
    const a = this.assist; if (!a) return;
    const l = [...a.pts.values()];
    if (l.length !== a.n) { this.assistReset(); return; }
    const c = { x: l.reduce((s, q) => s + q.x, 0) / l.length, y: l.reduce((s, q) => s + q.y, 0) / l.length };
    const d = l.length > 1 ? Math.hypot(l[0].x - l[1].x, l[0].y - l[1].y) || 1 : 0;
    const ns = l.length > 1 && a.d ? clamp(this.scale * (d / a.d), this.minScale(), this.maxScale()) : this.scale;
    const px = (this.viewX(a.c.x) - this.tx) / this.scale, py = (a.c.y - this.ty) / this.scale;
    this.setView(ns, this.viewX(c.x) - px * ns, c.y - py * ns);
    a.c = c; a.d = d;
    this.refreshPrimary();
  }
  // אחרי שהתצוגה זזתה מתחת לאצבע הראשונה (יד שנייה / גלילה בקצה): מעדכנים את הקו הנמשך לפי מיקום האצבע
  refreshPrimary() {
    const g = this.gesture; if (!g) return;
    const pt = this.ptrs.get(g.id); if (!pt) return;
    if (g.type === 'seg' && !g.moved) { g.p0 = this.toPage(pt); g.sx = pt.x; g.sy = pt.y; return; }
    this.onMove({ pointerId: g.id }, pt);
  }
  // הזזה אוטומטית כשמתקרבים לקצה בזמן ציור / מדידה / הזזת סימון. המהירות עולה בהדרגה ככל שמתקרבים לקצה
  // (וכשגוררים אל מחוץ לחלון – עוד קצת), אבל תמיד מוגבלת כדי שאפשר יהיה לשלוט בה
  // סרגל או כפתור של התצוגה הזו (לא חלונית, תפריט, או תצוגה אחרת בפיצול)
  hovBar(t) {
    if (!t || !t.closest || t.closest('.v-panel')) return false;
    const pane = t.closest('.viewer.pane');
    return this.el.contains(t) || !!(this.host && this.host.el && this.host.el.contains(t) && !pane);
  }
  edgeCheck(g, pt) {
    const W = this.stage.clientWidth, H = this.stage.clientHeight, M = 56;
    const ex = pt.x < M ? -(M - pt.x) / M : pt.x > W - M ? (pt.x - (W - M)) / M : 0;
    const ey = pt.y < M ? -(M - pt.y) / M : pt.y > H - M ? (pt.y - (H - M)) / M : 0;
    if (!ex && !ey) { g.edge = null; g.edgeT = 0; return; }
    // כמה קרובים לקצה המסך ממש (0 עד 1): שם, ורק שם, מתווספת המהירות המרבית
    const b = this.stage.getBoundingClientRect();
    const top = (e, gap, out) => (!e ? 0 : gap > 8 ? clamp(out / (gap - 2), 0, 1) ** 2 : clamp(Math.abs(e) * (M / (M - 2)), 0, 1) ** 6);
    g.edge = {
      ex: clamp(ex, -2.5, 2.5), ey: clamp(ey, -2.5, 2.5),
      bx: ex < 0 ? top(ex, b.left, -pt.x) : top(ex, window.innerWidth - b.right, pt.x - W),
      by: ey < 0 ? top(ey, b.top, -pt.y) : top(ey, window.innerHeight - b.bottom, pt.y - H),
    };
    if (!g.edgeT) g.edgeT = performance.now();
    if (!this.edgeRaf) this.edgeRaf = requestAnimationFrame(() => this.edgeStep());
  }
  edgeStep() {
    this.edgeRaf = 0;
    const g = this.gesture;
    let o = null;
    if (g) { if (g.edge && !this.assist && EDGE_TYPES.has(g.type) && !(g.type === 'seg' && !g.moved) && !((g.type === 'move' || g.type === 'handle') && (!g.moved || g.ro))) o = g; }
    else if (this._hov && this._hov.edge && this.draft && (this.draft.wait || POLY_TYPES.has(this.draft.type))) o = this._hov; // עכבר בלי לחיצה, באמצע מדידה/קו נקודות
    if (!o) return;
    const now = performance.now(), dt = Math.min(0.05, (now - (o.edgeLast || now)) / 1000);
    o.edgeLast = now;
    if (now - o.edgeT >= (this._ptrType === 'touch' ? 300 : 150)) { // רק אחרי שנשארים בקצה רגע, כדי לא לזוז בנגיעה רגילה
      const sp = (r, b) => { if (!r) return 0; const a = Math.min(Math.abs(r), 1), v = 30 + 150 * a * a + 180 * b; /* בקצה המסך עצמו: פי 2 */ return Math.sign(r) * (o === g ? Math.max(v, Math.min(520, 30 + 150 * r * r)) : v) * dt; };
      this.setView(this.scale, this.tx - sp(o.edge.ex, o.edge.bx), this.ty - sp(o.edge.ey, o.edge.by));
      if (o === g) this.refreshPrimary();
      else { this.draft.hover = this.orthoPt(this.toPage(o.pt)); this.renderDraft(); }
    }
    this.edgeRaf = requestAnimationFrame(() => this.edgeStep());
  }
  onMove(e, forced) {
    if (!forced && typeof e.shiftKey === 'boolean') this.shiftDown = e.shiftKey;
    const pt = forced || this.local(e);
    if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, pt);
    if (this.assist && this.assist.pts.has(e.pointerId) && !forced) { this.assist.pts.set(e.pointerId, pt); this.assistMove(); return; }
    if (this.pinch && this.ptrs.size >= 2) { this.doPinch(); return; }
    const g = this.gesture;
    if (!g) {
      if (e.pointerType === 'mouse' && this.page) this.hoverCursor(this.toPage(pt));
      if (this.draft && (this.draft.wait || POLY_TYPES.has(this.draft.type))) {
        this.draft.hover = this.orthoPt(this.toPage(pt)); this.renderDraft();
        if (!forced && e.pointerType !== 'touch') { this._hov = this._hov || {}; this._hov.pt = pt; this.edgeCheck(this._hov, pt); }
      } else this._hov = null;
      return;
    }
    if (g.id !== e.pointerId) return;
    const p = this.toPage(pt);
    const dx = pt.x - g.x, dy = pt.y - g.y;
    const ps = (a) => (this.shiftDown && a && this.tool !== 'circle' ? snap45(a, p) : p); // Shift: קו ישר בקפיצות של 45°
    switch (g.type) {
      case 'pan':
        if (Math.hypot(pt.x - g.sx, pt.y - g.sy) > 6) g.moved = true;
        if (g.moved) this.setView(this.scale, this.tx + dx, this.ty + dy);
        g.x = pt.x; g.y = pt.y;
        break;
      case 'align':
        this.relMove(dx, dy);
        g.x = pt.x; g.y = pt.y; g.moved = true;
        break;
      case 'drag': this.draft.pts[1] = LINE_TOOLS.has(this.draft.type) ? ps(this.draft.pts[0]) : p; this.renderDraft(); this.edgeCheck(g, pt); break;
      case 'pen': {
        if (g.snapped) { // אחרי זיהוי: קו ישר ממשיך לעקוב אחרי האצבע (עם הצמדה ל-0/45/90°)
          if (g.snap.type === 'line') { this.draft.pts[1] = snapAngle(this.draft.pts[0], p); this.renderDraft(); }
          else if (g.snap.type === 'polyline' && !g.snap.closed) { const q = this.draft.pts; q[q.length - 1] = snapAngle(q[q.length - 2], p); this.renderDraft(); } // מסלול מיושר: הנקודה האחרונה ממשיכה לעקוב אחרי האצבע
          break;
        }
        const last = this.draft.pts[this.draft.pts.length - 1];
        this.edgeCheck(g, pt);
        if (dist(last, p) * this.scale > 1.5) { this.draft.pts.push(p); this.renderDraft(); }
        if (Math.hypot(pt.x - g.anchor.x, pt.y - g.anchor.y) > 6) { g.anchor = { x: pt.x, y: pt.y }; this.armHold(g); }
        break;
      }
      case 'erase': this.eraseAt(g.last, p); g.last = p; break;
      case 'region': this.regionMove(g, pt); break;
      case 'cmpedit': this.cmpEditMove(g, p); break;
      case 'cmpzone': this.zoneMove(g, p, pt); break;
      case 'aim': this.aimMove(pt); break;
      case 'seg':
        if (g.moved || Math.hypot(pt.x - g.sx, pt.y - g.sy) > 8) { g.moved = true; this.draft = { type: this.tool, pts: [g.p0, ps(g.p0)] }; this.renderDraft(); this.edgeCheck(g, pt); }
        break;
      case 'seg2': case 'poly': case 'text':
        if (g.moved || Math.hypot(pt.x - g.sx, pt.y - g.sy) > 10) {
          if (!g.moved) { g.moved = true; g.x = g.sx; g.y = g.sy; }
          this.setView(this.scale, this.tx + (pt.x - g.x), this.ty + (pt.y - g.y));
          g.x = pt.x; g.y = pt.y;
        } else if (g.type === 'seg2') { this.draft.pts[1] = ps(this.draft.pts[0]); this.renderDraft(); }
        break;
      case 'move': {
        if (!g.moved && Math.hypot(pt.x - g.sx, pt.y - g.sy) > 5) g.moved = true;
        if (!g.moved || g.ro) break;
        const ddx = p.x - g.p0.x, ddy = p.y - g.p0.y;
        this.selected.pts = g.before.pts.map((q) => ({ ...q, x: q.x + ddx, y: q.y + ddy }));
        this.renderItems();
        if (!forced) this.edgeCheck(g, pt);
        break;
      }
      case 'handle': {
        const it = this.selected;
        if (it.type === 'text') { // ידית פינה: שינוי גודל טקסט
          const a0 = g.before.pts[0], bb = textBox(g.before);
          const d0 = Math.hypot(bb.x1 - a0.x, bb.y1 - a0.y) || 1, d1 = Math.hypot(p.x - a0.x, p.y - a0.y);
          it.fontSize = Math.max(2, g.before.fontSize * (d1 / d0));
        } else if (RECT_TYPES.has(it.type) && itemRot(g.before)) { // מלבן מסובב: הפינה הנגדית נשארת במקומה, והצלעות נשארות בזווית של הצורה
          const R = itemRot(g.before), c0 = rotPivot(g.before), O = rotPt(corners(g.before.pts)[(g.idx + 2) % 4], c0, R);
          const C = { x: (O.x + p.x) / 2, y: (O.y + p.y) / 2 }, v = rotPt({ x: p.x - O.x, y: p.y - O.y }, { x: 0, y: 0 }, -R);
          it.pts = [{ x: C.x - v.x / 2, y: C.y - v.y / 2 }, { x: C.x + v.x / 2, y: C.y + v.y / 2 }];
        } else if (RECT_TYPES.has(it.type)) { const c = corners(g.before.pts); it.pts = [c[(g.idx + 2) % 4], p]; } else if (it.type === 'circle' && g.idx === 0) { const q0 = g.before.pts[0], q1 = g.before.pts[1]; it.pts = [p, { x: p.x + q1.x - q0.x, y: p.y + q1.y - q0.y }]; } // מעגל: הידית במרכז מזיזה את כולו
        else it.pts = g.before.pts.map((q, i) => (i === g.idx ? (q.m ? { ...p, m: true } : p) : q));
        g.moved = true;
        this.renderItems();
        if (!forced) this.edgeCheck(g, pt);
        break;
      }
      case 'rotate': { // ידית הסיבוב: הזווית לפי מיקום הסמן סביב המרכז. Shift = קפיצות של 15°, ובלי Shift נצמד ל-0/45/90… כשקרובים
        const it = this.selected;
        const d = ((Math.atan2(p.y - g.c.y, p.x - g.c.x) - g.a0) * 180) / Math.PI;
        let tot = g.ang0 + d;
        if (this.shiftDown) tot = Math.round(tot / 15) * 15;
        else { const s45 = Math.round(tot / 45) * 45; if (Math.abs(tot - s45) < 3) tot = s45; }
        Object.assign(it, rotateItem(g.before, tot - g.ang0));
        if (!it.rot) delete it.rot;
        g.moved = true; g.ang = normDeg(tot);
        this.renderItems();
        break;
      }
      case 'txtsel':
        if (g.moved || Math.hypot(pt.x - g.sx, pt.y - g.sy) > 4) { g.moved = true; g.p1 = p; this.tsBox(g.p0, p); if (!forced) this.edgeCheck(g, pt); }
        break;
    }
    // במגע: זכוכית מגדלת מעל האצבע בזמן ציור, הזזה, שינוי גודל וסיבוב – כדי לראות מה נמצא מתחת לאצבע
    if (this._ptrType === 'touch' && this.gesture === g && LOUPE_TYPES.has(g.type) && (g.moved || g.type === 'drag' || g.type === 'pen') && !g.ro) this.showLoupe(pt, pt);
  }
  onUp(e, cancelled = false) {
    const pt = this.local(e);
    this.ptrs.delete(e.pointerId);
    if (this.assist) {
      if (this.assist.pts.delete(e.pointerId)) { if (this.assist.pts.size) this.assistReset(); else this.assist = null; return; }
      this.assist = null; // האצבע הראשונה עזבה: ממשיכים רגיל (היד השנייה כבר לא משפיעה)
    }
    if (this.pinch) {
      if (this.ptrs.size < 2) {
        const pm = this.pinch;
        this.pinch = null;
        if (pm.mode === 'text') { this.commitMod(pm.before, this.selected).then(() => this.renderProps()); return; }
        if (pm.mode === 'align') { this.alEnd(); this.endAlignPreview(); this.scheduleDetail(30); this.cmpUI?.refresh?.(); }
        if (this.ptrs.size === 1) { const [id, q] = [...this.ptrs][0]; const al = !!(this.cmp && this.alignDrag && this.tool === 'pan'); this.gesture = { type: al ? 'align' : 'pan', id, x: q.x, y: q.y, sx: q.x, sy: q.y, moved: true, t0: 0 }; if (al) { this.alBegin(); this.startAlignPreview(); } }
      }
      return;
    }
    const g = this.gesture;
    if (typeof e.shiftKey === 'boolean') this.shiftDown = e.shiftKey;
    if (!g || g.id !== e.pointerId) return;
    this.gesture = null;
    if (LOUPE_TYPES.has(g.type)) this.hideLoupe();
    if (this._tap1 && Math.hypot(pt.x - this._tap1.x, pt.y - this._tap1.y) > 14) this._tap1 = null; // גרירה, לא הקשה – לא חלק מלחיצה כפולה
    if (cancelled) { this.gesture = g; this.abortGesture(); return; }
    let p = this.toPage(pt);
    switch (g.type) {
      case 'pan':
        if (g.moved && g.mouse) this._rcMoved = performance.now();
        if (g.btn === 2 || g.btn === 1) { if (!g.moved && g.btn === 2) this.onRightTap(pt); break; } // כפתור ימני/אמצעי: לא לחיצה רגילה
        if (!g.moved && performance.now() - g.t0 < 600) this.onTap(pt);
        else if (g.moved && !g.mouse) this.maybeSwipe(g, pt);
        break;
      case 'align': this.alEnd(); this.endAlignPreview(); if (g.moved && g.mouse) this._rcMoved = performance.now(); this.scheduleDetail(30); this.cmpUI?.refresh?.(); break;
      case 'region': this.regionUp(g, pt); break;
      case 'cmpedit': this.cmpEditUp(g, p, pt); break;
      case 'cmpzone': this.zoneUp(g, p, pt); break;
      case 'aim': this.aimUp(); break;
      case 'drag': {
        const d = this.draft; this.draft = null;
        if (d && this.shiftDown && LINE_TOOLS.has(d.type)) d.pts[1] = snap45(d.pts[0], p);
        if (d && d.exc && dist(d.pts[0], d.pts[1]) * this.scale < 8) { const r = 26 / this.scale, c = d.pts[0]; d.pts = [{ x: c.x - r, y: c.y - r }, { x: c.x + r, y: c.y + r }]; } // הקשה בכלי חריג: ריבוע סביב הנקודה
        if (d && dist(d.pts[0], d.pts[1]) * this.scale >= 8) this.commitNew(d); else this.renderDraft();
        break;
      }
      case 'pen': {
        clearTimeout(g.hold);
        const d = this.draft; this.draft = null;
        if (d && d.pts.length >= 2) this.commitNew(d); else this.renderDraft();
        break;
      }
      case 'erase': this.commitErase(); break;
      case 'seg':
        if (g.moved) { const d = this.draft; this.draft = null; if (d && this.shiftDown && d.type !== 'circle') d.pts[1] = snap45(d.pts[0], p); if (d && dist(d.pts[0], d.pts[1]) * this.scale >= 8) this.commitNew(d); else this.renderDraft(); }
        else { this.draft = { type: this.tool, pts: [g.p0, g.p0], wait: true, hover: g.p0 }; this.renderDraft(); this.renderProps(); }
        break;
      case 'seg2':
        if (!g.moved) {
          const d = this.draft;
          if (this.shiftDown && d.type !== 'circle') p = snap45(d.pts[0], p);
          if (dist(d.pts[0], p) * this.scale < 4) return;
          this.draft = null; d.pts = [d.pts[0], p]; delete d.wait; delete d.hover; this.commitNew(d);
        }
        break;
      case 'poly': if (!g.moved) this.addAreaPoint(p); break;
      case 'txtsel': if (g.moved) this.tsSelectBox(g.p0, p); else this.tsSelectAt(p); break;
      case 'text':
        if (g.moved) break;
        // על טקסט קיים: מחכים רגע – אם תגיע לחיצה שנייה זו בחירה של הטקסט הקיים ולא טקסט חדש
        clearTimeout(this._txtT);
        if (this.hitAll(p).some((x) => x.type === 'text')) this._txtT = setTimeout(() => { this._txtT = null; if (this.tool === 'text' && !this.dead) this.placeText(p); }, 340);
        else this.placeText(p);
        break;
      case 'move': case 'handle': case 'rotate':
        if (g.moved && !g.ro) this.commitMod(g.before, this.selected).then(() => { if (g.type !== 'move') this.renderProps(); else this.renderSel(); });
        else if (g.type === 'rotate') this.renderSel();
        else if (!g.moved && g.type === 'move' && g.cyc) this.cycleBeneath(g.stack);
        else if (!g.moved && g.type === 'move' && g.wasSel && !g.ro && this.selected && this.selected.type === 'text') this.startInline(); // נגיעה בטקסט שכבר נבחר: עריכה ישירות על התוכנית
        break;
    }
  }
  maybeSwipe(g, pt) {
    if (this.numPages < 2 || this.cmp) return;
    if (this.pw * this.scale > this.vw * 1.02) return;
    const dx = pt.x - g.sx, dy = pt.y - g.sy;
    if (Math.abs(dx) > 90 && Math.abs(dy) < 50) this.goPage(this.pageNum + (dx < 0 ? 1 : -1));
  }
  onTap(pt) {
    const p = this.toPage(pt);
    const now = performance.now();
    const lt = this.lastTap;
    if (this.tool === 'pan' && prefs.show.links) {
      const l = this.items.links.filter((it) => it.page === this.pageNum).reverse().find((it) => hitItem(it, p, 6 / this.scale));
      if (l) { this.followLink(l); return; }
    }
    if (this.tool === 'pan' && now - lt.t >= 320) { // לחיצה על סימון במצב הזזה: בוחרת אותו (עריכה/מחיקה)
      const it = this.hit(p);
      if (it && it.layer !== 'links') { this.lastTap = { t: now, x: pt.x, y: pt.y }; this.tool = 'select'; this.updateToolUI(); this.select(it); return; }
    }
    if (now - lt.t < 320 && Math.hypot(pt.x - lt.x, pt.y - lt.y) < 30 && this._ptrType === 'mouse') { // עכבר: כמו במפות – כל לחיצה כפולה מקרבת
      this.zoomAt(this.viewX(pt.x), pt.y, 2);
      this.lastTap = { t: 0, x: 0, y: 0 };
      return;
    }
    if (now - lt.t < 320 && Math.hypot(pt.x - lt.x, pt.y - lt.y) < 30) {
      const fitS = Math.min(this.vw / this.pw, this.H / this.ph) * 0.98;
      if (this.scale > fitS * 1.6) this.fit('page'); else this.zoomAt(this.viewX(pt.x), pt.y, 2.5);
      this.lastTap = { t: 0, x: 0, y: 0 };
      return;
    }
    this.lastTap = { t: now, x: pt.x, y: pt.y };
  }
  // לחיצה כפולה בכפתור ימני: התרחקות (זום החוצה) סביב הנקודה, כמו במפות
  onRightTap(pt) {
    if (this.draft && (this.draft.wait || POLY_TYPES.has(this.draft.type))) return; // באמצע מדידה הכפתור הימני פותח תפריט
    const now = performance.now(), r = this._rTap;
    if (r && now - r.t < 380 && Math.hypot(pt.x - r.x, pt.y - r.y) < 30) { this._rTap = null; this.zoomAt(this.viewX(pt.x), pt.y, 0.5); }
    else this._rTap = { t: now, x: pt.x, y: pt.y };
  }
  onKey(e) {
    if (e.target.matches?.('input, textarea, select') || document.querySelector('.modal-back')) return;
    if (this.host && this.host.active !== this) return; // מקשים פועלים רק על התצוגה הפעילה
    const k = e.key;
    if (k === 'Shift') this.shiftDown = true;
    if (e.code === 'Space') { this.spaceDown = true; e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyZ' || k.toLowerCase() === 'z')) { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; } // לפי המקש הפיזי: עובד גם במקלדת בעברית
    if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyY' || k.toLowerCase() === 'y')) { e.preventDefault(); this.redo(); return; }
    if (this.tool === 'cmpzone' && this.zoneKey(e)) { e.preventDefault(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC' && this.txtSel?.text && !String(window.getSelection?.() || '')) { e.preventDefault(); this.tsCopy(); return; }
    if (k === 'Escape' && this.txtSel) { this.tsClear(); return; }
    if (k === 'Escape') {
      if (this.region) this.clearRegion();
      else if (this.draft) this.cancelDraft();
      else if (this.selected) this.select(null);
      else if (this.tool !== 'pan') { this.tool = 'pan'; this.updateToolUI(); this.renderProps(); }
      else this.goBack();
      return;
    }
    if (k === 'Backspace' && this.draft && POLY_TYPES.has(this.draft.type)) { e.preventDefault(); this.undoPoint(); return; }
    if (k === 'Delete' || k === 'Backspace') { if (this.selected) this.deleteSelected(); return; }
    if (k === 'Enter' && this.draft && POLY_TYPES.has(this.draft.type)) { this.finishArea(); return; }
    if (e.code === 'KeyA' && this.tool === 'path' && !e.ctrlKey && !e.metaKey) { this.toggleArc(); return; }
    if (k === '+' || k === '=') this.zoomBy(1.4);
    else if (k === '-') this.zoomBy(1 / 1.4);
    else if (k === '0') this.setZoom100();
    else if (k.toLowerCase() === 'f') this.fit('page');
    else if (k.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) this.rotate();
    else if (k.toLowerCase() === 'w') this.fit('width');
    else if (k === 'PageDown') this.goPage(this.pageNum + 1);
    else if (k === 'PageUp') this.goPage(this.pageNum - 1);
    else if (k === 'ArrowLeft') this.setView(this.scale, this.tx + 80, this.ty);
    else if (k === 'ArrowRight') this.setView(this.scale, this.tx - 80, this.ty);
    else if (k === 'ArrowUp') this.setView(this.scale, this.tx, this.ty + 80);
    else if (k === 'ArrowDown') this.setView(this.scale, this.tx, this.ty - 80);
  }

  // ---------- כלים ----------
  setTool(t) {
    if (t !== 'pan' && t !== 'select' && t !== 'region' && t !== 'textsel' && !CS.canMarkPlan(this.planId)) { UI.toast(tr('בתוכנית הזו יש לך הרשאת צפייה בלבד. סימון דורש הרשאת סימון מהמנהל'), { type: 'error' }); return; }
    if (this.cmp && this.cmpNoteMode && ['text', 'eraser', 'measure', 'area', 'path', 'arc', 'circle', 'calibrate', 'link'].includes(t)) { UI.toast(tr('בהשוואה אפשר לצייר חץ / מלבן / עיגול / הדגשה / עט / קו. כדי להשתמש בכלי הזה כבו את "צייר על ההשוואה בלבד"'), { ms: 5000 }); return; }
    if (t === 'exc' && !canExcEdit()) { UI.toast(canExc() ? tr('יש לך הרשאת צפייה בלבד בחריגים') : tr('אין לך הרשאה לחריגים'), { type: 'error' }); return; }
    if (t === 'link' && !CS.canEditPlanItems(this.planId)) { UI.toast(tr('קישורים בין תוכניות דורשים הרשאת עריכה מלאה'), { type: 'error' }); return; }
    if (MEAS_TOOLS.has(t) && !this.calibs.get(this.pageNum)) { this.needCalibration(t); return; }
    if (this.draft) { this.draft = null; this.renderDraft(); }
    if (this.tool === 'region' && t !== 'region') this.clearRegion();
    if (this.tool === 'textsel' && t !== 'textsel') this.tsClear({ quiet: true });
    if (this.tool === 'cmpedit' && t !== 'cmpedit') { this.cmpEditMode = null; this.syncCmpEditUI?.(); }
    if (this.tool === 'cmpzone' && t !== 'cmpzone') this.endZoneDraw(true);
    this.tool = t;
    this.arcMode = t === 'arc'; // בכלי "קשת" כל הקטע הוא קשת; בכלי "מסלול" מעבר בין קו ישר לקשת נעשה בכפתור
    if (t === 'region' && !this.region) UI.toast(tr('גררו על התוכנית כדי לסמן אזור. אחר כך אפשר להזיז, לשנות גודל, להתקרב – ולשמור כתמונה או להדפיס'), { ms: 4500 });
    if (t !== 'select') this.select(null, true);
    this.updateToolUI(); this.renderProps();
  }
  updateToolUI() {
    const canMark = CS.canMarkPlan(this.planId), canEdit = CS.canEditPlanItems(this.planId);
    Object.entries(this.toolBtns).forEach(([id, b]) => {
      b.classList.toggle('on', id === this.tool);
      const off = id !== 'pan' && id !== 'select' && id !== 'region' && id !== 'textsel' && (!canMark || (id === 'link' && !canEdit));
      b.disabled = off; b.style.opacity = off ? '0.4' : '';
      if (id === 'exc' && !canExc()) b.style.display = 'none';
    });
    this.cmpExcBtn?.classList.toggle('primary', this.tool === 'exc');
    this.stage.dataset.tool = this.tool;
  }
  toolDown(pt, e) {
    const p0 = this.toPage(pt);
    if (this.tool === 'exc') { // חריג קיים: ידיות = שינוי גודל, הקשה = בחירה + גרירה, הקשה כפולה = פרטים
      const sel = this.selected, base = { id: e.pointerId, sx: pt.x, sy: pt.y, moved: false, t: performance.now() };
      const hd = sel && sel.exc && canExcEdit() && this.canEditItem(sel) && this.hitHandle(p0);
      if (hd) { this._excTap = null; this.gesture = this.handleGesture(hd, base, p0); return; }
      const hit = this.hitAll(p0).find((x) => x.exc);
      if (hit) {
        const t1 = this._excTap, now = performance.now();
        this._excTap = { id: hit.id, t: now };
        if (t1 && t1.id === hit.id && now - t1.t < 450) { this._excTap = null; this.select(hit); this.excOpen(hit); return; }
        if (hit !== this.selected) { this.select(hit); this.renderProps(); }
        this.gesture = { ...base, type: 'move', p0, before: clone(hit), wasSel: true, ro: !canExcEdit() || !this.canEditItem(hit) };
        return;
      }
      const hb = this.cmpExcHit?.(p0);
      if (hb) { this.excOpenB(hb); return; }
    }
    // לחיצה כפולה בכלי ציור: בוחרת סימון קיים מהסוג של הכלי (חץ -> חיצים, קו -> קווים, מרחק -> מדידות מרחק…). לחיצה אחת = סימון חדש
    const rel = REL_TYPES[this.tool], now = performance.now();
    if (rel) {
      const t1 = this._tap1;
      if (t1 && t1.tool === this.tool && now - t1.t < 400 && Math.hypot(pt.x - t1.x, pt.y - t1.y) < 30 && (t1.draftNew || !this.draft)) {
        const hit = this.hitAll(p0).find((x) => rel.includes(x.type) && x.id !== t1.created);
        if (hit) { this.dblSelect(hit, t1, pt, p0, e); return; }
      }
      this._tap1 = { t: now, x: pt.x, y: pt.y, tool: this.tool, draftNew: !this.draft, created: null };
    }
    // פריט שנבחר נשאר נבחר בכל כלי: ידיות (קצוות, פינות, סיבוב) עובדות מיד, גם על סימון שזה עתה צוייר.
    // הזזה של כל הסימון – כשנבחר במפורש (לחיצה כפולה / כלי בחירה). על סימון שרק צוייר, לחיצה מתחילה סימון חדש (אפשר לצייר מעליו).
    if (this.selected && this.tool !== 'select' && this.tool !== 'textsel' && !this.draft) {
      const sel = this.selected, canEdit = this.canEditItem(sel);
      const hd = canEdit && this.hitHandle(p0);
      if (hd) { this.gesture = this.handleGesture(hd, { id: e.pointerId, sx: pt.x, sy: pt.y, moved: false, t: performance.now() }, p0); return; }
      if (canEdit && this.grabs(sel, p0)) { this.gesture = { id: e.pointerId, sx: pt.x, sy: pt.y, moved: false, t: performance.now(), type: 'move', p0, before: clone(sel), wasSel: true }; return; }
      const fs = this.autoSel && sel.id === this.autoSel;
      this.select(null);
      if (fs) this.dropFreshText(sel);
    }
    this.autoSel = null;
    const p = this.toPage(pt);
    const base = { id: e.pointerId, sx: pt.x, sy: pt.y, moved: false, t: performance.now() };
    if (AIM_TOOLS.has(this.tool) && e.pointerType !== 'mouse') { // מגע/עט: מכוונים בזכוכית מגדלת, הנקודה נקבעת בעזיבת האצבע
      this.gesture = { ...base, type: 'aim' };
      this.aimMove(pt);
      return;
    }
    switch (this.tool) {
      case 'select': {
        const hd = this.selected && this.canEditItem(this.selected) && this.hitHandle(p);
        if (hd) { this.gesture = this.handleGesture(hd, base, p); return; }
        const stack = this.hitAll(p);
        this._selPt = p;
        const cur = this.selected && stack.find((x) => x.id === this.selected.id);
        const it = cur || stack[0] || (this.selected && this.grabs(this.selected, p) ? this.selected : null); // נגיעה על הפריט שכבר נבחר משאירה אותו; נגיעה חוזרת ללא הזזה עוברת לסימן שמתחתיו
        const was = this.selected;
        if (it) { if (it !== this.selected) this.select(it); this.gesture = { ...base, type: 'move', p0: p, before: clone(it), stack, cyc: !!cur && stack.length > 1, ro: !this.canEditItem(it), wasSel: it === was }; return; }
        this.select(null);
        this.gesture = { type: 'pan', id: e.pointerId, x: pt.x, y: pt.y, sx: pt.x, sy: pt.y, t0: performance.now(), moved: false, mouse: e.pointerType === 'mouse' };
        return;
      }
      case 'region': this.regionDown(pt, e, base); return;
      case 'textsel': this.gesture = { ...base, type: 'txtsel', p0: p }; return;
      case 'cmpedit': this.gesture = { ...base, type: 'cmpedit', p0: p }; return;
      case 'cmpzone': this.gesture = { ...base, type: 'cmpzone', p0: p }; return;
      case 'text': this.gesture = { ...base, type: 'text', x: pt.x, y: pt.y }; return;
      case 'measure': case 'calibrate': case 'circle':
        if (this.draft && this.draft.wait) { this.gesture = { ...base, type: 'seg2', x: pt.x, y: pt.y }; return; }
        this.gesture = { ...base, type: 'seg', p0: p }; return;
      case 'area': case 'polyline': case 'path': case 'arc': this.gesture = { ...base, type: 'poly', x: pt.x, y: pt.y }; return;
      case 'eraser': this.eraseSet = new Set(); this.gesture = { ...base, type: 'erase', last: p }; this.eraseAt(p, p); return;
      case 'pen':
        this.draft = { type: 'pen', pts: [p] };
        this.gesture = { ...base, type: 'pen', anchor: { x: pt.x, y: pt.y } };
        this.armHold(this.gesture);
        return;
      default: this.draft = { type: this.tool === 'exc' ? 'rect' : this.tool, pts: [p, p], ...(this.tool === 'exc' ? { exc: true } : {}) }; this.gesture = { ...base, type: 'drag' };
    }
  }

  // ידית: קצה/פינה (שינוי צורה) או ידית הסיבוב
  handleGesture(hd, base, p0) {
    const sel = this.selected;
    if (hd.rot) {
      const c = rotCenter(sel);
      return { ...base, type: 'rotate', c, a0: Math.atan2(p0.y - c.y, p0.x - c.x), ang0: itemAngle(sel, BOX_ROT.has(sel.type) ? 0 : this.rot), before: clone(sel) };
    }
    return { ...base, type: 'handle', idx: hd.idx, before: clone(sel) };
  }
  // לחיצה כפולה בכלי ציור על סימון מהסוג של הכלי: מבטלים את מה שהלחיצה הראשונה התחילה ובוחרים את הסימון הקיים (אפשר מיד לגרור אותו)
  dblSelect(hit, t1, pt, p0, e) {
    this._tap1 = null;
    clearTimeout(this._txtT); this._txtT = null;
    if (t1.draftNew && this.draft) { this.draft = null; this.renderDraft(); }
    if (t1.created) this.dropCreated(t1.created);
    this.autoSel = null;
    this.select(hit);
    this._dblSel = performance.now();
    this.gesture = { id: e.pointerId, sx: pt.x, sy: pt.y, moved: false, t: performance.now(), type: 'move', p0, before: clone(hit), wasSel: true, ro: !this.canEditItem(hit) };
  }
  // מוחק בשקט סימון שנוצר בטעות בלחיצה הראשונה של לחיצה כפולה (בלי להשאיר צעד ב"בטל")
  async dropCreated(id) {
    const it = [...this.items.markups, ...this.items.measurements, ...this.items.links].find((x) => x.id === id);
    if (!it) return;
    if (this.inl && this.inl.id === id) this.endInline(false);
    if (this.freshText && this.freshText.id === id) this.freshText = null;
    if (this.selected && this.selected.id === id) this.selected = null;
    await this.setItemState(it, null);
    const h2 = this.history[this.history.length - 1];
    if (h2 && h2.after && h2.after.id === id && !h2.before) this.history.pop();
    this.updateUndo();
  }

  // ---------- פריטים ----------
  visibleItems() {
    const out = [];
    for (const l of ['markups', 'measurements', 'links']) {
      if (!prefs.show[l]) continue;
      for (const it of this.items[l]) if (it.page === this.pageNum && this.itemShown(it) && !(this.inl && this.inl.id === it.id)) out.push(it);
    }
    return out;
  }
  // ---------- של מי הסימונים (מצב ענן) ----------
  // ברירת מחדל: מנהל רואה רק את שלו (ובוחר להוסיף עובדים); עובד רואה את מה שהגיע אליו (שלו + מה ששותף איתו)
  // מוצג = של כותב שבחרו להציג + בקבוצת סימונים שמוצגת (ראו viewer-groups.js). חל גם על הדפסה, ייצוא ושיתוף
  itemShown(it) { return this.itemShownAuthor(it) && (it.layer === 'links' || this.grpOn(it.grp)); }
  itemShownAuthor(it) {
    if (!isCloud() || it.layer === 'links' || !it.ownerId) return true;
    const f = prefs.authors;
    if (f === 'all') return true;
    if (Array.isArray(f)) return f.includes(it.ownerId);
    return isAdmin() && !S.getViewAs() ? it.ownerId === CS.myId() : true; // בצפייה כעובד המנהל רואה את כל הסימונים
  }
  canEditItem(it) { return CS.itemAccess(it, it.layer || 'markups') === 'edit'; }
  canShareHere() { return isCloud() && (isAdmin() || CS.canEditPlanItems(this.planId)); }
  async reloadItems() {
    const ver = this.version; if (!ver) return;
    if (this.gesture || this.draft || this._editBefore) { clearTimeout(this._ri); this._ri = setTimeout(() => this.reloadItems(), 800); return; }
    const [mk, ms, ln, cal] = await Promise.all(['markups', 'measurements', 'links', 'calibrations'].map((s) => db.byIndex(s, 'versionId', ver.id)));
    if (this.version !== ver) return;
    this.items = { markups: mk, measurements: ms, links: ln };
    this.setCals(cal); this.fixMyCals();
    const sig0 = this.selected ? JSON.stringify(this.selected) : '';
    if (this.selected) this.selected = [...mk, ...ms, ...ln].find((x) => x.id === this.selected.id) || null;
    this.renderItems();
    if ((this.selected ? JSON.stringify(this.selected) : '') === sig0) return; // לא השתנה כלום (למשל אחרי שמירה של עצמנו): לא בונים מחדש את הסרגל והחלונית
    if (!(document.activeElement && document.activeElement.classList.contains('txt-inline'))) this.renderProps(); // לא מאפסים שדה טקסט שמקלידים בו
  }
  // כיולים: לכל משתמש כיול משלו. כיול שלי > כיול ישן (לפני הפיצול) > כיול משותף (של המנהל, או של עובד שהמנהל אישר בתוכנית הזו; החדש קובע). מדידה של מישהו אחר מוצגת לפי הכיול שלו
  setCals(list) {
    this.calList = list;
    const me = S.hooks.owner() || undefined, rank = (c) => (c.ownerId === me ? 3 : !c.ownerId ? 2 : this.calShared(c) ? 1 : 0), m = new Map();
    for (const c of list) { const k = rank(c), o = m.get(c.page); if (k > 0 && (!o || k > rank(o) || (k === rank(o) && calAt(c) > calAt(o)))) m.set(c.page, c); }
    this.calibs = m;
  }
  calShared(c) { return !!c.shared && (!c.wk || S.calShareOn(this.planId, c.ownerId)); }
  // הסקאלה שמישהו אחר שיתף לעמוד (המנהל, או עובד שאושר)
  sharedCal(page) { const me = S.hooks.owner(); return isCloud() ? (this.calList || []).filter((c) => c.page === page && c.ownerId !== me && this.calShared(c)).sort((a, b) => calAt(b) - calAt(a))[0] : null; }
  // עובד: הסקאלות שלי משותפות רק אם המנהל אישר בתוכנית הזו (גם אם ההגדרה השתנתה אחרי שנשמרו)
  async fixMyCals() {
    if (!isCloud() || isAdmin() || !CS.canMarkPlan(this.planId)) return;
    const me = S.hooks.owner(), on = S.calShareOn(this.planId, me);
    for (const c of (this.calList || []).filter((x) => x.ownerId === me && (!x.wk || !!x.shared !== on))) { c.at = calAt(c); c.wk = true; c.shared = on || undefined; await S.putItem('calibrations', c); }
  }
  async saveCal(pg, data, shared) {
    const wk = isCloud() && !isAdmin();
    const c = { id: this.calId(pg), versionId: this.version.id, planId: this.planId, page: pg, ...data, at: S.hooks.now(), wk: wk || undefined, shared: (wk ? S.calShareOn(this.planId, S.hooks.owner()) : shared) || undefined, _rev: 1 }; // _rev: הגדרה מחדש אחרי איפוס מחזירה את הרשומה שנמחקה בענן
    await S.putItem('calibrations', c); this.setCals([...(this.calList || []).filter((x) => x.id !== c.id), c]);
  }
  async dropCal(cal) { await S.delItem('calibrations', cal.id); this.setCals((this.calList || []).filter((c) => c.id !== cal.id)); this.renderItems(); this.renderProps(); }
  calFor(it, page = it.page) {
    const own = it.ownerId && (this.calList || []).find((c) => c.page === page && c.ownerId === it.ownerId);
    return own || this.calibs.get(page);
  }
  refScale() { return 380 / Math.min(this.pw, this.ph); } // קנה מידה ייחוס (פיקסלים לנקודת עמוד ברוחב מסך רגיל)
  calId(pg) { const me = S.hooks.owner(); return me ? `${this.version.id}:${pg}:${me}` : `${this.version.id}:${pg}`; }
  // גודל כיתוב מדידה לא תלוי ברמת הזום: בין 12 ל-30 פיקסלים על המסך
  fixedMeasure(it) {
    if (!isMeas(it.type) && !(it.type === 'polyline' && it.showLen)) return it;
    const sc = this.scale || 1;
    // עובי הקו (ואיתו סימוני הקצה והנקודות) נשאר סביר על המסך בכל זום. בלי זה, בהגדלה גדולה הקו הפך לעבה בעשרות/מאות פיקסלים והדפדפן קרס
    const wMax = Math.max(6, (prefs.mw || 2.5) * 2);
    const base = it.type === 'polyline' ? it : { ...it, width: clamp(it.width || 2 / sc, 1.2 / sc, wMax / sc) };
    if (it.tsz) return { ...base, fontSize: it.tsz / this.refScale() }; // גודל שנקבע ידנית: לא מוגבל
    return { ...base, fontSize: clamp(it.fontSize || 15 / sc, 12 / sc, 30 / sc) };
  }
  async exportXlsx() {
    const rows = [];
    const owners = new Map();
    try { for (const p of await (await import('./item-share-ui.js')).getPeople?.() || []) owners.set(p.id, p.display_name || p.email); } catch { /* ignore */ }
    const mine = S.hooks.owner();
    for (const it of [...this.items.measurements, ...this.items.markups.filter((x) => x.type === 'polyline' && x.showLen)]) {
      if (!this.itemShown(it)) continue;
      const cal = this.calFor(it);
      let value = null;
      if (cal && cal.mpu) value = measureValue(it, cal.mpu);
      rows.push({ title: it.title || '', type: it.type, page: it.page, plan: this.plan?.name || '', value, owner: it.ownerId && it.ownerId !== mine ? owners.get(it.ownerId) || '' : '', group: it.grp || '' });
    }
    if (!rows.length) { UI.toast(tr('אין מדידות לייצוא בתוכנית הזו')); return; }
    await exportMeasurementsXlsx(rows, tr('מדידות') + ' - ' + (this.plan?.name || ''));
    UI.toast(tr('הקובץ נוצר: {0} מדידות', rows.length));
  }
  ctx() {
    return {
      cal: this.calibs.get(this.pageNum), unit: prefs.unit,
      planName: (t) => { if (!t) return ''; const p = S.P.plans.get(t.planId); return p ? p.name : null; },
    };
  }
  renderItems() {
    this.gItems.textContent = '';
    this._itemsSc = this.scale;
    this.measNumbers();
    const cx = this.ctx();
    for (const it of this.visibleItems()) {
      const node = drawItem(this.withNo(this.fixedMeasure(it)), { ...cx, cal: this.calFor(it, this.pageNum) });
      if (this.eraseSet && this.eraseSet.has(it.id)) node.setAttribute('opacity', '0.22');
      this.gItems.append(node);
    }
    this.renderSel();
    this.grpSync?.();
    this.mlSync?.();
  }
  renderDraft() {
    this.gDraft.textContent = '';
    this.drawAim();
    const d = this.draft;
    if (!d) return;
    const sc = this.scale;
    if (d.wait) this.drawFirstPoint(d.pts[0]);
    if (d.type === 'calibrate') {
      const pts = d.wait && d.hover ? [d.pts[0], d.hover] : d.pts;
      this.gDraft.append(drawItem({ type: 'line', pts, color: '#d81b60', width: 2 / sc }, this.ctx()));
      return;
    }
    const it = this.newItem(d, true);
    let pts = d.pts;
    const isPoly = POLY_TYPES.has(d.type);
    if (isPoly && d.hover) pts = [...d.pts, d.hover];
    else if (d.wait && d.hover) pts = [d.pts[0], d.hover];
    this.gDraft.append(drawItem(this.fixedMeasure({ ...it, pts }), this.ctx()));
    if (isPoly) d.pts.forEach((q) => this.gDraft.append(svg('circle', { cx: q.x, cy: q.y, r: 5 / sc, fill: '#fff', stroke: '#d81b60', 'stroke-width': 2 / sc })));
  }
  // ---------- כיוון מדויק במגע: הנקודה מוצגת מעל האצבע ("סמן מוזז") + זכוכית מגדלת ----------
  aimPoint(pt) { const off = Math.min(72, Math.max(0, pt.y - 8)); return { x: pt.x, y: pt.y - off }; }
  aimMove(pt) {
    const a = this.aimPoint(pt), p = this.toPage(a);
    this.aim = p; this.aimScreen = a;
    const d = this.draft;
    if (d && (d.wait || POLY_TYPES.has(d.type))) d.hover = p;
    this.renderDraft();
    this.showLoupe(a, pt);
  }
  aimUp() {
    const p = this.aim; this.aimEnd();
    if (!p) return;
    const t = this.tool;
    if (TWO_PT_TOOLS.has(t)) {
      const d = this.draft;
      if (!d || !d.wait) { this.draft = { type: t, pts: [p, p], wait: true, hover: p }; this.renderDraft(); this.renderProps(); return; }
      if (dist(d.pts[0], p) * this.scale < 4) { this.renderDraft(); return; }
      this.draft = null; d.pts = [d.pts[0], p]; delete d.wait; delete d.hover; this.commitNew(d);
    } else this.addAreaPoint(p);
  }
  aimEnd() { this.aim = null; this.aimScreen = null; this.hideLoupe(); this.renderDraft(); }
  drawAim() {
    if (!this.aim) return;
    const sc = this.scale, a = this.aim, r = 7 / sc, L = 22 / sc, g = 5 / sc;
    for (const [col, w] of [['#fff', 4.5], ['#d81b60', 1.6]]) {
      const st = { stroke: col, 'stroke-width': w / sc, fill: 'none', 'stroke-linecap': 'round' };
      this.gDraft.append(svg('circle', { cx: a.x, cy: a.y, r, ...st }));
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) this.gDraft.append(svg('line', { x1: a.x + dx * (r + g * 0.2), y1: a.y + dy * (r + g * 0.2), x2: a.x + dx * L, y2: a.y + dy * L, ...st }));
    }
  }
  drawFirstPoint(q) {
    const sc = this.scale;
    this.gDraft.append(svg('circle', { cx: q.x, cy: q.y, r: 6 / sc, fill: 'none', stroke: '#fff', 'stroke-width': 4.5 / sc }));
    this.gDraft.append(svg('circle', { cx: q.x, cy: q.y, r: 6 / sc, fill: 'none', stroke: '#d81b60', 'stroke-width': 2 / sc }));
    this.gDraft.append(svg('circle', { cx: q.x, cy: q.y, r: 1.6 / sc, fill: '#d81b60' }));
  }
  // זכוכית מגדלת עגולה מעל האצבע: התוכנית + כל הסימונים (כולל מה שמזיזים/מציירים עכשיו), מוגדלים סביב הנקודה a.
  // finger = מיקום האצבע (הזכוכית מעליה, ואם אין מקום למעלה – לצד האצבע)
  showLoupe(a, finger) {
    const SZ = 128, Z = 2.2;
    if (!this.loupe) {
      const cv = h('canvas', { width: SZ * 2, height: SZ * 2 });
      const ov = svg('svg', { class: 'lp-ov', preserveAspectRatio: 'none', width: SZ, height: SZ });
      const use = svg('use'); ov.append(use);
      const cross = svg('svg', { class: 'lp-ov', viewBox: `0 0 ${SZ} ${SZ}`, width: SZ, height: SZ });
      const c = SZ / 2, st = { stroke: '#d81b60', 'stroke-width': 1.4, 'stroke-linecap': 'round' };
      for (const [x1, y1, x2, y2] of [[c, 8, c, c - 7], [c, c + 7, c, SZ - 8], [8, c, c - 7, c], [c + 7, c, SZ - 8, c]]) cross.append(svg('line', { x1, y1, x2, y2, ...st, stroke: '#fff', 'stroke-width': 3.6 }), svg('line', { x1, y1, x2, y2, ...st }));
      cross.append(svg('circle', { cx: c, cy: c, r: 1.8, fill: '#d81b60' }));
      this.loupe = h('div', { class: 'v-loupe' }, cv); this.loupe.append(ov, cross);
      // העיצוב החיוני מוגדר כאן ולא רק ב-CSS: עיגול קטן וחתוך. אם קובץ ה-CSS ישן/חסר, הזכוכית לא הופכת למשטח לבן ענק שמסתיר את התוכנית
      Object.assign(this.loupe.style, { position: 'absolute', zIndex: 7, width: SZ + 'px', height: SZ + 'px', boxSizing: 'content-box', borderRadius: '50%', overflow: 'hidden', border: '3px solid #fff', boxShadow: '0 2px 10px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.3)', pointerEvents: 'none', background: '#fff', display: 'none' });
      for (const el of [cv, ov, cross]) { Object.assign(el.style, { position: 'absolute', left: 0, top: 0, width: SZ + 'px', height: SZ + 'px', overflow: 'hidden' }); }
      this._lp = { cv, ov, use, cross };
      this.stage.append(this.loupe);
    }
    const { cv, ov, use, cross } = this._lp, lp = this.loupe;
    cross.style.display = this.aim ? 'none' : ''; // במדידה יש כבר כוונת משלה (מוגדלת בתוך הזכוכית)
    use.setAttribute('href', '#' + this.gRot.id);
    lp.style.display = 'block';
    const W = this.stage.clientWidth, Hh = this.stage.clientHeight, GAPY = 44; // מספיק גבוה כדי שהאצבע לא תסתיר את הזכוכית
    let left = finger.x - SZ / 2, top = Math.min(a.y, finger.y) - SZ - GAPY;
    if (top < 4) { top = clamp(finger.y - SZ / 2, 4, Hh - SZ - 4); left = finger.x < W / 2 ? finger.x + 56 : finger.x - SZ - 56; } // אין מקום למעלה: לצד האצבע
    lp.style.left = clamp(left, 4, W - SZ - 4) + 'px'; lp.style.top = top + 'px';
    // שכבת התוכנית
    const x = cv.getContext('2d'); x.setTransform(2, 0, 0, 2, 0, 0);
    x.fillStyle = '#fff'; x.fillRect(0, 0, SZ, SZ);
    const L = this.layerA, vis = (c) => c && c.isConnected && c.style.display !== 'none';
    const c = vis(L.detail) ? L.detail : vis(L.base) ? L.base : null;
    if (c) {
      const sr = this.stage.getBoundingClientRect(), cr = c.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0) {
        const kx = c.width / cr.width, ky = c.height / cr.height, S = SZ / Z;
        const sx = (sr.left + a.x - S / 2 - cr.left) * kx, sy = (sr.top + a.y - S / 2 - cr.top) * ky;
        try { x.drawImage(c, sx, sy, S * kx, S * ky, 0, 0, SZ, SZ); } catch { /* ignore */ }
      }
    }
    // שכבת הסימונים: אותה קבוצת SVG של התצוגה (use), בהגדלה סביב הנקודה
    const S = SZ / (Z * this.scale), ux = (this.viewX(a.x) - this.tx) / this.scale, uy = (a.y - this.ty) / this.scale;
    ov.setAttribute('viewBox', `${ux - S / 2} ${uy - S / 2} ${S} ${S}`);
  }
  hideLoupe() { if (this.loupe) this.loupe.style.display = 'none'; }
  newItem(d, preview = false) {
    const sc = this.scale;
    const type = d.type;
    const it = {
      id: preview ? 'draft' : uid(), versionId: this.version.id, planId: this.planId, page: this.pageNum, type, layer: LAYER_OF[type],
      pts: d.pts.map((p) => ({ x: +p.x.toFixed(2), y: +p.y.toFixed(2), ...(p.m ? { m: true } : {}) })), created: Date.now(), ownerId: S.hooks.owner() || undefined,
    };
    const kind = kindOf(type);
    if (kind === 'text') {
      it.color = prefs.tcolor; it.op = prefs.top; if (prefs.tbg) { it.bg = prefs.tbg; it.bgOp = prefs.tbgop; } if (prefs.thalo) { it.halo = prefs.thalo; it.haloW = prefs.thalow; } it.mb = 1; it.text = d.text || ''; it.fontSize = prefs.tsize / sc; it.width = 1 / sc;
      { const fb = (prefs.tbold ? 1 : 0) | (prefs.titalic ? 2 : 0) | (prefs.tunder ? 4 : 0) | (prefs.tstrike ? 8 : 0); if (fb && it.text) it.fm = fb.toString(16).repeat(it.text.length); if (!preview && !prefs.keep) { prefs.tbold = prefs.titalic = prefs.tunder = prefs.tstrike = false; savePrefs(); } } // מודגש/נטוי שנבחרו לפני ההוספה חלים על הטקסט הזה בלבד
    } else if (kind === 'hl') {
      it.color = prefs.hcolor; it.fillOp = prefs.hop; it.width = 1 / sc;
    } else if (kind === 'shape') {
      // העובי יחסי לתוכנית ולא לזום הנוכחי: קו שמצוירים אחרי הגדלה/הקטנה יוצא באותו עובי בדיוק (קודם הוא יצא דק/עבה יותר)
      it.color = prefs.color; it.width = prefs.w / this.refScale(); it.op = prefs.op;
      if (!d.fromPen && (type === 'rect' || type === 'ellipse')) { it.fill = prefs.fill; it.fillOp = prefs.fillOp; }
      if (type === 'polyline') { it.fontSize = 14 / (380 / Math.min(this.pw, this.ph)); if (d.closed) it.closed = true; }
      if (END_TYPES.has(type) && !(type === 'polyline' && d.closed)) { // קצוות לקו (חץ / עיגול…) – לפי הכלי (קו שזוהה מהעט מקבל את הקצוות של העט)
        const e2 = (prefs.ends || {})[d.fromPen ? 'pen' : type] || [];
        if (e2[0]) it.ls = e2[0]; if (e2[1]) it.le = e2[1];
      }
    }
    if (isMeas(type)) {
      const ref = this.refScale();
      it.color = prefs.mcolor || '#d81b60'; it.width = (prefs.mw || 2.5) / ref; it.fontSize = 15 / ref; it.tcolor = prefs.mtcolor || '#111111'; if (prefs.mop != null && prefs.mop < 1) it.op = prefs.mop; if (prefs.mhalo) it.halo = prefs.mhalo;
      if (prefs.mtsize) { it.tsz = prefs.mtsize; it.fontSize = prefs.mtsize / ref; }
      if (this.measTitle && prefs.mtkeep !== false) it.title = this.measTitle;
      if (type === 'path' && prefs.mseg) it.seg = 1;
    }
    if (type === 'link') { it.color = '#1d4e89'; it.width = 2 / sc; it.fontSize = 14 / sc; }
    if (d.exc) { // עיצוב החריג: לפי מה שהמשתמש בחר בפעם האחרונה (prefs.excStyle), אחרת ברירת מחדל
      const xs = prefs.excStyle || {}, ref = this.refScale();
      it.color = xs.color || EXC_COLOR; it.width = (xs.w || 2.2) / ref; it.fontSize = (xs.ls || 8) / ref; it.op = xs.op == null ? 1 : xs.op;
      it.fill = xs.fill === undefined ? EXC_COLOR : xs.fill; it.fillOp = xs.fillOp == null ? 0.07 : xs.fillOp;
      if (xs.lbl === false) it.lbl = false; if (xs.lcolor) it.lcolor = xs.lcolor;
    }
    if (it.layer === 'markups' || it.layer === 'measurements') { // קבוצת הסימונים שבה מסמנים עכשיו
      const g = this.grpActive();
      if (g) it.grp = g;
      if (!preview && !this.grpOn(g)) { this.grpSt().hidden.delete(g); this.grpSave(); this.grpSync(true); }
    }
    return it;
  }
  async commitNew(d) {
    if (d.type === 'calibrate') { this.calibrateFromPoints(d.pts); return; }
    if (d.type === 'link') { await this.createLink(d); return; }
    if (d.exc) { await this.excCreate(d); return; } // חריג (גם בהשוואה – נשמר על הגרסה שנבחרה)
    if (this.cmpNoteActive(d.type)) { this.addCmpNote(d); return; } // סימון על ההשוואה בלבד
    const it = this.newItem(d);
    await this.addItem(it);
    // הפריט שנוצר נשאר נבחר: שינוי צבע/גודל חל עליו, ורק נגיעה במקום אחר מתחילה פריט חדש
    if (this.items[it.layer].includes(it)) { if (isMeas(it.type) && prefs.mtkeep === false) this._askTitle = it.id; this.autoSel = it.id; this.select(it, true); }
    this.renderDraft(); this.renderProps();
  }
  async addItem(it) {
    if (!CS.canMarkPlan(this.planId)) { UI.toast(tr('אין לך הרשאת סימון בתוכנית הזו'), { type: 'error' }); return; }
    if (this._tap1 && performance.now() - this._tap1.t < 450) this._tap1.created = it.id; // נוצר מהקשה – אם תבוא לחיצה שנייה (בחירה), הוא יימחק
    await S.putItem(it.layer, it);
    this.items[it.layer].push(it);
    this.history.push({ before: null, after: clone(it) });
    this.redoStack = [];
    this.updateUndo(); this.renderItems();
  }
  async commitMod(before, after) {
    const a = clone(after);
    if (a.type === 'text' && before.fontSize !== a.fontSize) { prefs.tsize = Math.max(8, Math.round(a.fontSize * this.scale)); savePrefs(); }
    await S.putItem(a.layer, a);
    this.history.push({ before: clone(before), after: a });
    this.redoStack = [];
    this.updateUndo(); this.renderItems();
  }
  async setItemState(from, to) {
    const src = to || from;
    const arr = this.items[src.layer];
    const i = arr.findIndex((x) => x.id === src.id);
    if (!to) { if (i >= 0) arr.splice(i, 1); await S.delItem(src.layer, src.id); if (this.selected?.id === src.id) this.selected = null; }
    else { const c = clone(to); if (i >= 0) arr[i] = c; else arr.push(c); await S.putItem(src.layer, c); if (this.selected?.id === c.id) this.selected = c; }
    this.renderItems(); this.renderProps();
  }
  async applyEntry(c, undo) {
    const list = c.multi ? (undo ? [...c.multi].reverse() : c.multi) : [c];
    for (const e of list) await (undo ? this.setItemState(e.after, e.before) : this.setItemState(e.before, e.after));
    if (c.grpSt) this.grpRestore(undo ? c.grpSt.before : c.grpSt.after); // קבוצות סימונים (שינוי שם / מחיקה)
  }
  cmpHistActive() { const c = this.cmp; return !!(c && (this.cmpNoteMode || c.hist.length || c.redo.length)); }
  async undo() { if (this.cmpHistActive()) { this.cmpUndo(); return; } const c = this.history.pop(); if (!c) return; await this.applyEntry(c, true); this.redoStack.push(c); this.updateUndo(); }
  async redo() { if (this.cmpHistActive()) { this.cmpRedo(); return; } const c = this.redoStack.pop(); if (!c) return; await this.applyEntry(c, false); this.history.push(c); this.updateUndo(); }
  updateUndo() {
    if (!this.undoBtn) return;
    const cm = this.cmpHistActive() ? this.cmp : null;
    this.undoBtn.disabled = cm ? !cm.hist.length : !this.history.length;
    this.redoBtn.disabled = cm ? !cm.redo.length : !this.redoStack.length;
  }

  hit(p) {
    const tol = 12 / this.scale;
    const list = this.visibleItems();
    for (let i = list.length - 1; i >= 0; i--) if (hitItem(list[i], p, tol)) return list[i];
    return null;
  }
  // כל הסימונים שנמצאים בנקודה (מהעליון לתחתון) – כדי להגיע גם לסימן שמוסתר מתחת לסימן אחר (למשל טקסט מתחת להדגשה)
  hitAll(p) {
    const tol = 12 / this.scale, out = [];
    const list = this.visibleItems();
    for (let i = list.length - 1; i >= 0; i--) if (hitItem(list[i], p, tol)) out.push(list[i]);
    return out;
  }
  cycleBeneath(stack) {
    if (!this.selected) return;
    let list = stack;
    if (!list || list.length < 2) {
      const b = boundsOf(this.selected), p = this._selPt || { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
      list = this.hitAll(p);
      if (!list.some((x) => x.id === this.selected.id)) list = this.hitAll({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
    }
    if (list.length < 2) { UI.toast(tr('אין סימן נוסף במקום הזה')); return; }
    const i = list.findIndex((x) => x.id === this.selected.id);
    const nx = list[(i + 1) % list.length];
    this.select(nx);
    UI.toast(tr('נבחר סימן {0} מתוך {1} במקום הזה', ((i + 1) % list.length) + 1, list.length), { ms: 1400 });
  }
  // האם הנקודה בתוך מסגרת הבחירה (כל השטח שלה תופס את הסימון)
  selPad() { return (this._ptrType === 'touch' ? 13 : 8) / this.scale; }
  // סימון שזה עתה צויר: קו, חץ וטקסט נתפסים מיד. עט, מדידות וצורות סגורות – רק אחרי בחירה, כדי שאפשר יהיה להמשיך לצייר מעליהם ובתוכם
  canGrab(it) { return this.canEditItem(it) && (this.autoSel !== it.id || this.tool === 'select' || it.type === 'line' || it.type === 'arrow' || it.type === 'text'); }
  grabs(it, p) { return this.canGrab(it) && inFrame(selFrame(it, this.selPad()), p); }
  // סמן העכבר מראה מה תעשה לחיצה: הזזה בתוך המסגרת, ידית לשינוי צורה/סיבוב
  hoverCursor(p) {
    const it = this.selected;
    let c = '';
    if (it && !this.draft && !this.inl && this.tool !== 'pan' && this.tool !== 'textsel') { const hd = this.canEditItem(it) && this.hitHandle(p); c = hd ? 'pointer' : this.grabs(it, p) ? 'move' : ''; }
    if (this._cur !== c) { this._cur = c; this.stage.style.cursor = c; }
  }
  hitHandle(p) {
    if (this.inl) return null;
    const tol = (this._ptrType === 'touch' ? 24 : 16) / this.scale, it = this.selected;
    const hd = handlesOf(it).find((q) => Math.hypot(q.x - p.x, q.y - p.y) <= tol);
    if (hd) return hd;
    if (canRotate(it)) { const r = rotHandle(it, this.scale); if (Math.hypot(r.x - p.x, r.y - p.y) <= tol) return { rot: true }; }
    return null;
  }
  select(it, silent) {
    if (this._editBefore) this.commitEdit();
    if (this.inl && (!it || it.id !== this.inl.id)) this.endInline(true);
    this.selected = it;
    this.renderSel();
    if (!silent) this.renderProps();
  }
  renderSel() {
    this.gSel.textContent = '';
    const it = this.selected;
    if (!it || (this.inl && this.inl.id === it.id)) return; // בזמן עריכה המסגרת היחידה היא של העורך עצמו
    const sc = this.scale;
    this.gSel.append(...frameEls(selFrame(it, this.selPad()), sc, { grab: this.canGrab(it) }));
    const editable = this.canEditItem(it);
    if (editable && canRotate(it)) { // ידית סיבוב: עיגול עם חץ מעוגל מעל הסימון
      const r = rotHandle(it, sc), R = 11 / sc, k = 5.2 / sc;
      this.gSel.append(svg('line', { x1: r.base.x, y1: r.base.y, x2: r.x, y2: r.y, stroke: '#1d4e89', 'stroke-width': 1.5 / sc }));
      this.gSel.append(svg('circle', { cx: r.x, cy: r.y, r: R, fill: '#fff', stroke: '#1d4e89', 'stroke-width': 2 / sc, 'data-rot': 1 }));
      const a0 = -0.35 * Math.PI, a1 = 1.15 * Math.PI, P = (a) => `${r.x + Math.cos(a) * k} ${r.y + Math.sin(a) * k}`;
      this.gSel.append(svg('path', { d: `M${P(a0)} A${k} ${k} 0 1 1 ${P(a1)}`, fill: 'none', stroke: '#1d4e89', 'stroke-width': 1.7 / sc, 'stroke-linecap': 'round' }));
      const tip = { x: r.x + Math.cos(a1) * k, y: r.y + Math.sin(a1) * k }, ah = 2.6 / sc; // ראש החץ בסוף הקשת
      this.gSel.append(svg('polygon', { points: `${tip.x - ah},${tip.y - ah * 0.2} ${tip.x + ah},${tip.y - ah * 0.2} ${tip.x},${tip.y + ah * 1.3}`, fill: '#1d4e89' }));
      const g = this.gesture;
      if (g && g.type === 'rotate' && g.ang != null) { // הזווית בזמן הסיבוב
        const t = svg('text', { x: r.x, y: r.y - R - 6 / sc, 'font-size': 13 / sc, 'text-anchor': 'middle', fill: '#1d4e89', 'font-weight': 700, stroke: '#fff', 'stroke-width': 3.5 / sc, 'paint-order': 'stroke', direction: 'ltr', 'font-family': 'system-ui, Arial, sans-serif' });
        t.textContent = Math.round(g.ang) + '°'; this.gSel.append(t);
      }
    }
    handlesOf(it).forEach((hd) => this.gSel.append(svg('circle', { cx: hd.x, cy: hd.y, r: 8 / sc, fill: '#fff', stroke: '#1d4e89', 'stroke-width': 2.5 / sc })));
  }
  async deleteSelected() {
    const it = this.selected; if (!it) return;
    if (!this.canEditItem(it)) { UI.toast(tr('אין לך הרשאה למחוק את הפריט הזה'), { type: 'error' }); return; }
    this.selected = null;
    await this.setItemState(it, null);
    this.history.push({ before: clone(it), after: null });
    this.redoStack = [];
    this.updateUndo(); this.renderProps();
  }
  async modifySelected(mut) {
    const it = this.selected; if (!it) return;
    if (!this.canEditItem(it)) { UI.toast(tr('אין לך הרשאה לערוך את הפריט הזה'), { type: 'error' }); return; }
    const before = clone(it);
    mut(it);
    await this.commitMod(before, it);
    this.renderProps();
  }

  // ---------- טקסט ושטח ----------
  async placeText(p) {
    // הטקסט נוצר מיד על התוכנית עם טקסט לדוגמה: מקלידים בשדה בסרגל וצבע/גודל מתעדכנים בזמן אמת על התוכנית
    const ph = tr('טקסט');
    const it = this.newItem({ type: 'text', pts: [p], text: ph });
    await this.addItem(it);
    if (!this.items[it.layer].includes(it)) return;
    this.freshText = { id: it.id, ph };
    this.autoSel = it.id; this.select(it);
    if (this.startInline()) return;
    const inp = this.props.querySelector('.txt-inline');
    if (inp) { inp.focus(); inp.select(); }
  }
  // טקסט שנוצר ולא נכתב בו כלום (נשאר "טקסט") נמחק בשקט כשמתחילים טקסט אחר
  async dropFreshText(it) {
    const f = this.freshText; this.freshText = null;
    if (!f || !it || it.id !== f.id || (it.text !== f.ph && it.text !== '')) return;
    this.selected = null;
    await this.setItemState(it, null);
    const h2 = this.history[this.history.length - 1];
    if (h2 && h2.after && h2.after.id === it.id && !h2.before) this.history.pop();
    this.updateUndo(); this.renderItems();
  }
  // אם נבחר פריט – משנים אותו. אחרת – מעדכנים את ברירת המחדל.
  orthoPt(p) {
    const d = this.draft;
    if (!d || !POLY_TYPES.has(d.type) || (!(prefs.ortho && d.type === 'polyline') && !this.shiftDown) || !d.pts.length) return p;
    const last = d.pts[d.pts.length - 1];
    if (d.type === 'path' && (last.m || this.arcMode)) return p; // בקשת אין הצמדה לזוויות
    const ang = Math.atan2(p.y - last.y, p.x - last.x), step = Math.PI / 4, a2 = Math.round(ang / step) * step, len = Math.hypot(p.x - last.x, p.y - last.y);
    return { x: last.x + Math.cos(a2) * len, y: last.y + Math.sin(a2) * len };
  }
  addAreaPoint(p) {
    const type = this.tool === 'polyline' ? 'polyline' : (this.tool === 'path' || this.tool === 'arc') ? 'path' : 'area';
    if (!this.draft) this.draft = { type, pts: [] };
    const d = this.draft;
    const last = d.pts[d.pts.length - 1];
    if (type === 'path') { // מסלול: קטעים ישרים וקשתות. קשת = נקודה על הקשת (m) ואחריה נקודת הסיום שלה
      const pend = !!(last && last.m); // נקודה על קשת שמחכה לנקודת הסיום
      if (!pend && last && d.pts.length >= 2 && dist(last, p) * this.scale < 18) { this.finishArea(); return; } // לחיצה על הנקודה האחרונה = סיום
      if (!pend && d.pts.length >= 3 && dist(d.pts[0], p) * this.scale < 18) { d.pts.push({ x: d.pts[0].x, y: d.pts[0].y }); this.finishArea(); return; } // לחיצה על הראשונה = סגירת מסלול (היקף)
      p = this.orthoPt(p);
      if (last && dist(last, p) * this.scale < 4) return;
      if (pend) {
        d.pts.push({ x: p.x, y: p.y });
        if (this.tool === 'arc') { this.finishArea(); return; }
        this.arcMode = false; // אחרי קשת חוזרים לקו ישר
      } else if (this.arcMode && d.pts.length >= 1) d.pts.push({ x: p.x, y: p.y, m: true });
      else d.pts.push({ x: p.x, y: p.y });
      this.renderDraft(); this.renderProps();
      return;
    }
    if (type === 'polyline') {
      if (last && d.pts.length >= 2 && dist(last, p) * this.scale < 18) { this.finishArea(); return; } // לחיצה על הנקודה האחרונה = סיום
      if (d.pts.length >= 3 && dist(d.pts[0], p) * this.scale < 18) { d.closed = true; this.finishArea(); return; } // לחיצה על הראשונה = סגירת צורה
      p = this.orthoPt(p);
    } else {
      if (last && dist(last, p) * this.scale < 4) return;
      if (d.pts.length >= 3 && dist(d.pts[0], p) * this.scale < 14) { this.finishArea(); return; }
      p = this.orthoPt(p);
    }
    if (last && dist(last, p) * this.scale < 4) return;
    d.pts.push(p);
    this.renderDraft(); this.renderProps();
  }
  undoPoint() {
    const d = this.draft;
    if (!d || !d.pts) return;
    d.pts.pop();
    if (!d.pts.length) this.draft = null;
    this.renderDraft(); this.renderProps();
  }
  async finishArea(silent = false) {
    const d = this.draft;
    const need = d && (d.type === 'polyline' || d.type === 'path') ? 2 : 3;
    const pts = d ? (d.type === 'path' && d.pts.length && d.pts[d.pts.length - 1].m ? d.pts.slice(0, -1) : d.pts) : [];
    if (!d || pts.length < need) { if (!silent) UI.toast(need === 2 ? tr('קו דורש לפחות 2 נקודות') : tr('שטח דורש לפחות 3 נקודות')); return; }
    d.pts = pts;
    this.draft = null;
    if (this.tool === 'path') this.arcMode = false;
    delete d.hover;
    await this.commitNew(d);
    this.renderDraft(); this.renderProps();
  }
  cancelDraft() { this.draft = null; this.renderDraft(); this.renderProps(); }
  // מעבר בין קו ישר לקשת בכלי "מסלול"
  toggleArc() {
    if (this.tool !== 'path') return;
    const last = this.draft && this.draft.pts[this.draft.pts.length - 1];
    if (last && last.m) { UI.toast(tr('קודם סמנו את נקודת הסיום של הקשת')); return; }
    this.arcMode = !this.arcMode;
    this.renderDraft(); this.renderProps();
    UI.toast(this.arcMode ? tr('מצב קשת: סמנו נקודה על הקשת ואחריה את נקודת הסיום שלה') : tr('חזרה לקו ישר'), { ms: 2400 });
  }
  // סיום מדידה של שתי נקודות (מרחק / מעגל) בנקודה שבה נמצא הסמן
  finishTwoPoint() {
    const d = this.draft;
    if (!d || !d.wait) return;
    const end = d.hover;
    if (!end || dist(d.pts[0], end) * this.scale < 4) { UI.toast(tr('הזיזו את העכבר לנקודה השנייה ואז סיימו')); return; }
    this.draft = null; d.pts = [d.pts[0], end]; delete d.wait; delete d.hover;
    this.commitNew(d);
  }
  // קליק ימני בזמן מדידה: סיום או ביטול (בעכבר/עט; במגע יש כפתורים בשורת המאפיינים)
  rightClickMenu(e) {
    if (this._ptrType !== 'mouse' && this._ptrType !== 'pen') return;
    if (performance.now() - (this._rcMoved || 0) < 500) return; // גרירה בכפתור ימני = הזזת התוכנית, לא תפריט
    const d = this.draft;
    if (!d || !(d.wait || POLY_TYPES.has(d.type))) return;
    const meas = MEAS_TOOLS.has(this.tool) || this.tool === 'calibrate', poly = POLY_TYPES.has(d.type), items = [];
    if (poly) items.push({ label: meas ? tr('סיים מדידה') : tr('סיים'), icon: 'check', onClick: () => this.finishArea() });
    else if (d.wait && this.tool !== 'calibrate') items.push({ label: tr('סיים מדידה'), icon: 'check', onClick: () => this.finishTwoPoint() });
    if (poly && d.pts.length) items.push({ label: tr('בטל נקודה אחרונה'), icon: 'undo', onClick: () => this.undoPoint() });
    if (this.tool === 'path') items.push({ label: this.arcMode ? tr('המשך בקו ישר') : tr('המשך בקשת'), icon: 'arc', onClick: () => this.toggleArc() });
    items.push({ divider: true }, { label: this.tool === 'calibrate' ? tr('בטל כיול') : meas ? tr('בטל מדידה') : tr('בטל'), icon: 'x', danger: true, onClick: () => this.cancelDraft() });
    UI.menu({ x: e.clientX, y: e.clientY }, items);
  }
  // תפריט הצד: הגדרות ושאר מסכי האפליקציה, בלי לצאת מהתוכנית
  openAppMenu(anchor) {
    UI.menu(anchor, [
      { label: tr('הגדרות ועדכון (גרסה {0})', APP_VERSION), icon: 'settings', onClick: () => this.openSettings() },
      { label: langButtonLabel(), icon: 'globe', onClick: toggleLang },
      { label: tr('ניהול אחסון'), icon: 'drive', onClick: () => { location.hash = '#/storage'; } },
      ...(canExc() ? [{ label: tr('חריגים'), icon: 'flag', onClick: () => exceptionsScreen() }] : []),
      { label: tr('גיבוי ושחזור…'), icon: 'archive', onClick: async () => { try { (await import('./backup.js')).backupDialog(); } catch (err) { console.error(err); } } },
      { divider: true },
      { label: tr('חזרה לרשימת התוכניות'), icon: 'back', onClick: () => this.goBack() },
    ]);
  }
  async openSettings() {
    try {
      const [{ settingsDialog }, { installApp }] = await Promise.all([import('./settings.js'), import('./browser.js')]);
      settingsDialog({ installApp });
    } catch (err) { console.error(err); UI.toast(tr('לא ניתן לפתוח את ההגדרות'), { type: 'error' }); }
  }

  // ---------- עט: לחיצה ארוכה מיישרת לקו/צורה ----------
  armHold(g) {
    clearTimeout(g.hold);
    g.hold = setTimeout(() => this.snapPen(g), 650);
  }
  snapPen(g) {
    if (this.gesture !== g || g.snapped || !this.draft || this.draft.type !== 'pen') return;
    const r = recognize(this.draft.pts, this.scale);
    if (!r) {
      if (!g.hintShown) { g.hintShown = true; UI.toast(tr('לא זוהתה צורה – שחררו כרגיל כדי לשמור את הקו החופשי'), { ms: 2200 }); }
      return;
    }
    g.snapped = true; g.snap = r;
    navigator.vibrate?.(12);
    this.draft = { type: r.type, pts: r.pts.map((q) => ({ x: q.x, y: q.y })), closed: r.closed, fromPen: true };
    this.renderDraft();
  }

  // ---------- מחק ----------
  eraseAt(a, b) {
    const tol = 11 / this.scale, step = Math.max(2 / this.scale, 1e-3);
    const n = Math.max(1, Math.ceil(dist(a, b) / (step * 3)));
    let changed = false;
    const list = this.visibleItems();
    for (let i = 0; i <= n; i++) {
      const q = { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n };
      for (const it of list) if (!this.eraseSet.has(it.id) && this.canEditItem(it) && hitItem(it, q, tol)) { this.eraseSet.add(it.id); changed = true; }
    }
    if (changed) this.renderItems();
  }
  async commitErase() {
    const ids = this.eraseSet; this.eraseSet = null;
    if (!ids || !ids.size) { this.renderItems(); return; }
    const entries = [];
    for (const layer of ['markups', 'measurements', 'links']) for (const it of this.items[layer]) if (ids.has(it.id)) entries.push({ before: clone(it), after: null });
    for (const e of entries) await this.setItemState(e.before, null);
    this.history.push({ multi: entries }); this.redoStack = [];
    this.updateUndo(); this.renderProps();
    UI.toast(entries.length === 1 ? tr('נמחק פריט אחד (אפשר לבטל)') : tr('נמחקו {0} פריטים (אפשר לבטל)', entries.length), { ms: 1800 });
  }

  // ---------- כיול ומדידה ----------
  async needCalibration(nextTool) {
    if (!CS.canMarkPlan(this.planId)) { UI.toast(tr('נדרש כיול לעמוד הזה, אבל אין לך הרשאת סימון בתוכנית'), { type: 'error', ms: 5000 }); return; }
    if (isCloud() && !isAdmin()) { this.calibrateDialog(nextTool); return; } // עובד: ישר להגדרה, בלי הודעה
    const ok = await UI.confirmBox(tr('כדי למדוד צריך להגדיר סקאלה לעמוד הזה. האפליקציה לא מנחשת מידות – בחרו סקאלה (למשל 1:100) או כיילו לפי מרחק ידוע בתוכנית.'), { title: tr('נדרש כיול'), okText: tr('הגדר סקאלה') });
    if (ok) this.calibrateDialog(nextTool);
  }
  async calibrateDialog(nextTool) {
    if (!this.page) return;
    if (!CS.canMarkPlan(this.planId)) { UI.toast(tr('כיול דורש הרשאת סימון בתוכנית'), { type: 'error' }); return; }
    const cal = this.calibs.get(this.pageNum), me = S.hooks.owner(), own = (this.calList || []).find((c) => c.page === this.pageNum && c.ownerId === me);
    const worker = isCloud() && !isAdmin(), other = worker ? this.sharedCal(this.pageNum) : null;
    if (other && !(await this.askOtherCal(other, own))) { if (this.dead) return; if (nextTool) this.setTool(nextTool); return; }
    const paper = paperName(this.pw, this.ph);
    const wmm = Math.round((this.pw * 25.4) / 72), hmm = Math.round((this.ph * 25.4) / 72);
    const ratio = h('input', { type: 'number', min: 1, step: 1, value: cal?.ratio || '', placeholder: '100', inputMode: 'numeric' });
    const all = h('input', { type: 'checkbox' });
    const shareCal = h('input', { type: 'checkbox', checked: !!own?.shared });
    const cands = h('div', { class: 'row wrap' });
    let m;
    const applyRatio = async (n) => {
      if (!(n >= 1)) { UI.toast(tr('הזן מספר גדול מ-0'), { type: 'error' }); return; }
      const pages = all.checked ? Array.from({ length: this.numPages }, (_, i) => i + 1) : [this.pageNum];
      for (const pg of pages) {
        await this.saveCal(pg, { mpu: mpuFromRatio(n), source: 'ratio', ratio: n }, shareCal.checked);
      }
      this.renderItems(); this.renderProps();
      UI.toast(tr('הוגדרה סקאלה 1:{0}', n));
      m.close(); if (nextTool) this.setTool(nextTool);
    };
    const status = cal
      ? h('p', { class: 'ok' }, cal.source === 'ratio' ? tr('סקאלה נוכחית לעמוד: 1:{0}', cal.ratio) : tr('העמוד כויל ידנית לפי מרחק ידוע.'))
      : h('p', { class: 'warn' }, tr('לעמוד הזה עדיין אין כיול – מדידות לא יוצגו.'));
    const body = h('div', { class: 'stack' }, status,
      worker ? h('p', { class: 'hint' }, this.calScopeText()) : null,
      h('h4', {}, tr('1. סקאלה מהתוכנית')),
      h('p', { class: 'hint' }, tr('גודל העמוד בקובץ: {0}×{1} מ״מ{2}. סקאלה 1:N מדויקת רק אם ה-PDF נשמר בגודל הדף המקורי, ללא הקטנה. אם יש ספק – השתמשו בכיול ידני.', wmm, hmm, paper ? ` (${paper})` : tr(' (לא גודל נייר סטנדרטי)'))),
      h('div', { class: 'row' }, h('span', {}, '1 :'), ratio, h('button', { class: 'btn primary', onclick: () => applyRatio(parseFloat(ratio.value)) }, tr('החל'))),
      cands,
      h('label', { class: 'check' }, all, tr('החל על כל עמודי הקובץ')),
      isCloud() && isAdmin() ? h('label', { class: 'check' }, shareCal, tr('שתף את הכיול עם העובדים (אחרת הכיול שלי בלבד)')) : null,
      h('h4', {}, tr('2. כיול ידני')),
      h('p', { class: 'hint' }, tr('סמנו שתי נקודות בתוכנית שהמרחק ביניהן ידוע (למשל מידה כתובה), ואז הזינו את המרחק האמיתי.')),
      h('button', { class: 'btn', onclick: () => { m.close(); this.calShare = shareCal.checked; this.startCalibrateTool(all.checked, nextTool); } }, icon('ruler', 18), tr('סמן שתי נקודות')),
      cal && (!cal.ownerId || cal.ownerId === S.hooks.owner()) ? h('button', { class: 'btn danger', onclick: async () => { await this.dropCal(cal); m.close(); } }, tr('אפס כיול בעמוד')) : null,
      isCloud() && isAdmin() ? this.calShareBox() : null);
    m = UI.openModal({ title: tr('סקאלה וכיול'), body, buttons: [{ text: tr('סגור'), value: true }] });
    try { // הצעה בלבד: סקאלה שנמצאה בטקסט העמוד – חובה לאמת מול התוכנית
      const txt = await pageText(this.page);
      const found = new Set();
      for (const mm of txt.matchAll(/(?:^|[^\d:])1\s*[:：]\s*(\d{1,4})(?!\d)/g)) { const n = +mm[1]; if (n >= 2 && n <= 5000) found.add(n); }
      if (found.size) {
        cands.append(h('span', { class: 'hint' }, tr('נמצא בטקסט של העמוד (יש לאמת מול התוכנית):')));
        [...found].slice(0, 5).forEach((n) => cands.append(h('button', { class: 'btn sm', onclick: () => applyRatio(n) }, `1:${n}`)));
      }
    } catch { /* ignore */ }
  }
  calScopeText() { return S.calShareOn(this.planId, S.hooks.owner()) ? tr('הסקאלה שתגדירו תחול גם אצל שאר העובדים בתוכנית הזו (לפי הגדרת המנהל).') : tr('הסקאלה שתגדירו תחול רק אצלכם ולא תשפיע על אף אחד אחר.'); }
  // לעמוד יש סקאלה משותפת: העובד בוחר אם להשאיר אותה או להגדיר משלו. מחזיר true = ממשיכים להגדרה
  async askOtherCal(other, own) {
    const nm = (c) => (c.source === 'ratio' ? '1:' + c.ratio : tr('כיול ידני')), who = other.wk ? SH.nameOf(other.ownerId) : tr('המנהל');
    const r = await UI.modal({
      title: tr('יש כבר סקאלה לעמוד הזה'),
      body: h('div', { class: 'stack' },
        h('p', { class: 'msg' }, tr('סקאלה משותפת ({0}): {1}', who, nm(other))),
        own ? h('p', { class: 'msg' }, tr('הסקאלה שלכם, שבשימוש כרגע: {0}', nm(own))) : null,
        h('p', { class: 'hint' }, this.calScopeText())),
      buttons: own
        ? [{ text: tr('חזור לסקאלה המשותפת'), value: 'keep' }, { text: tr('שנה את הסקאלה שלי'), kind: 'primary', value: 'mine' }]
        : [{ text: tr('הגדר סקאלה משלי'), value: 'mine' }, { text: tr('השאר את הסקאלה המשותפת'), kind: 'primary', value: 'keep' }],
    });
    if (r === 'keep' && own) { await this.dropCal(own); UI.toast(tr('חזרתם לסקאלה המשותפת')); }
    return r === 'mine';
  }
  // מנהל: על מי משפיעה סקאלה שעובד מגדיר, לכל תוכנית בנפרד
  calShareBox() {
    const planId = this.planId, cs = S.R.plans.get(planId)?.calShare || {}, picked = new Set(cs.users || []);
    const sel = h('select', { 'aria-label': tr('סקאלה שעובדים מגדירים בתוכנית הזו') },
      [['self', tr('משפיעה רק על העובד שהגדיר אותה')], ['workers', tr('של כל עובד: משפיעה על כל העובדים')], ['some', tr('של עובדים שאבחר: משפיעה על כל העובדים')]].map(([v, t]) => h('option', { value: v }, t)));
    sel.value = cs.who || 'self';
    const list = h('div', { class: 'stack' });
    const save = async () => {
      try {
        await S.setPlanCalShare(planId, { who: sel.value, users: [...picked] });
        const ppl = await SH.getPeople(), isWk = (c) => c.wk || ppl.some((p) => p.id === c.ownerId && p.role !== 'admin'), vids = [];
        for (const v of S.versionsOf(planId)) for (const c of await db.byIndex('calibrations', 'versionId', v.id)) {
          const on = S.calShareOn(planId, c.ownerId);
          if (!c.ownerId || c.ownerId === S.hooks.owner() || !isWk(c) || (c.wk && !!c.shared === on)) continue;
          await S.putItem('calibrations', { ...c, at: calAt(c), wk: true, shared: on || undefined }); vids.push(v.id);
        }
        if (vids.length) S.emitItems(vids);
      } catch (e) { UI.toast(e.message, { type: 'error' }); }
    };
    const draw = async () => {
      list.replaceChildren(); if (sel.value !== 'some') return;
      list.append(h('small', { class: 'hint' }, tr('טוען עובדים…')));
      const ppl = (await SH.getPeople()).filter((p) => p.role !== 'admin');
      if (sel.value !== 'some') return;
      list.replaceChildren(...(ppl.length ? ppl.map((p) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: picked.has(p.id), onchange: (e) => { if (e.target.checked) picked.add(p.id); else picked.delete(p.id); save(); } }), p.display_name || p.email))
        : [h('small', { class: 'hint' }, tr('רשימת העובדים תופיע כשיהיה חיבור לאינטרנט.'))]));
    };
    sel.addEventListener('change', () => { draw(); save(); });
    draw();
    return h('div', { class: 'stack' }, h('h4', {}, tr('סקאלה שעובדים מגדירים בתוכנית הזו')), sel, list,
      h('p', { class: 'hint' }, tr('מי שהגדיר לעצמו סקאלה (גם אתם) ממשיך לראות את שלו.')));
  }
  startCalibrateTool(applyAll, nextTool) {
    this.calibAll = applyAll; this.calibNext = nextTool;
    this.tool = 'calibrate'; this.draft = null;
    this.updateToolUI(); this.renderProps();
    UI.toast(tr('סמנו שתי נקודות עם מרחק ידוע'), { ms: 4000 });
  }
  async calibrateFromPoints(pts) {
    this.draft = null; this.renderDraft();
    const len = dist(pts[0], pts[1]);
    const val = h('input', { type: 'number', step: 'any', min: 0, placeholder: tr('לדוגמה 3.5'), inputMode: 'decimal', autofocus: true });
    const unit = h('select', {}, h('option', { value: 'm' }, tr('מטר')), h('option', { value: 'cm' }, tr('ס״מ')), h('option', { value: 'mm' }, tr('מ״מ')));
    unit.value = prefs.unit;
    const r = await UI.modal({
      title: tr('המרחק האמיתי בין שתי הנקודות'), body: h('div', { class: 'form' }, h('div', { class: 'row' }, val, unit)),
      buttons: [{ text: tr('ביטול'), value: false }, { text: tr('כייל'), kind: 'primary', value: true }],
    });
    this.tool = 'pan'; this.updateToolUI();
    if (!r) { this.renderProps(); return; }
    const d = parseFloat(val.value);
    if (!(d > 0) || !(len > 0)) { UI.toast(tr('מרחק לא תקין'), { type: 'error' }); this.renderProps(); return; }
    const meters = unit.value === 'm' ? d : unit.value === 'cm' ? d / 100 : d / 1000;
    const pages = this.calibAll ? Array.from({ length: this.numPages }, (_, i) => i + 1) : [this.pageNum];
    for (const pg of pages) {
      await this.saveCal(pg, { mpu: meters / len, source: 'manual' }, this.calShare);
    }
    UI.toast(tr('הכיול נשמר'));
    this.renderItems();
    if (this.calibNext) { const t = this.calibNext; this.calibNext = null; this.setTool(t); } else this.renderProps();
  }

  // ---------- קישורים ----------
  async createLink(d) {
    const res = await this.linkDialog(null);
    if (!res) { this.renderDraft(); return; }
    const it = this.newItem(d);
    it.target = res.target;
    await this.addItem(it);
    this.renderProps();
    if (res.pick && !this.host) this.beginPick(it);
    else if (res.pick) UI.toast(tr('קביעת מיקום מדויק ליעד זמינה בתצוגה רגילה (לא מפוצלת)'), { ms: 4000 });
  }
  async linkDialog(existing) {
    let plan = existing ? S.P.plans.get(existing.target.planId) : null;
    if (!plan) plan = await UI.planPicker({ title: tr('לאן הקישור יוביל?') });
    if (!plan) return null;
    const ver = S.curVer(plan);
    const page = h('input', { type: 'number', min: 1, max: ver?.pageCount || 999, value: existing?.target?.page || 1, inputMode: 'numeric' });
    const r = await UI.modal({
      title: tr('קישור אל: ') + plan.name,
      body: h('div', { class: 'form' }, h('label', {}, tr('עמוד ביעד (1–{0})', ver?.pageCount || '?')), page,
        h('p', { class: 'hint' }, tr('אפשר גם לקבוע מיקום והגדלה מדויקים ביעד: בחרו "שמור וקבע מיקום ביעד".'))),
      buttons: [
        { text: tr('ביטול'), value: null },
        { text: tr('שמור'), kind: 'primary', value: 'save' },
        { text: tr('שמור וקבע מיקום ביעד'), value: 'pick' },
      ],
    });
    if (!r) return null;
    const old = existing?.target;
    const pg = clamp(parseInt(page.value, 10) || 1, 1, ver?.pageCount || 999);
    const target = { planId: plan.id, page: pg };
    if (old && old.planId === plan.id && old.page === pg && old.view) target.view = old.view;
    return { target, pick: r === 'pick' };
  }
  beginPick(link) {
    pickCtx = { linkId: link.id, returnHash: location.hash };
    const t = link.target;
    location.hash = `#/p/${t.planId}?page=${t.page}&pick=1`;
  }
  showPickBar() {
    if (!pickCtx) { this.pickBar.classList.add('hidden'); return; }
    this.pickBar.classList.remove('hidden');
    this.pickBar.replaceChildren(
      h('span', {}, tr('הזיזו והגדילו לתצוגה הרצויה ליעד הקישור, ואז לחצו "קבע כיעד"')),
      h('button', { class: 'btn sm primary', onclick: () => this.confirmPick() }, tr('קבע כיעד')),
      h('button', { class: 'btn sm', onclick: () => { const c = pickCtx; pickCtx = null; location.hash = c.returnHash; } }, tr('ביטול')));
  }
  async confirmPick() {
    const c = pickCtx; if (!c) return;
    const link = await db.get('links', c.linkId);
    if (link) {
      link.target = { ...link.target, planId: this.planId, page: this.pageNum, view: this.viewCenter() };
      await S.putItem('links', link);
    }
    pickCtx = null;
    UI.toast(tr('מיקום היעד נשמר'));
    location.hash = c.returnHash;
  }
  followLink(l) {
    const t = l.target;
    const plan = t && S.P.plans.get(t.planId);
    if (!plan) { UI.toast(tr('יעד הקישור נמחק'), { type: 'error' }); return; }
    const q = new URLSearchParams();
    q.set('page', t.page || 1);
    if (t.view) { q.set('x', t.view.cx.toFixed(2)); q.set('y', t.view.cy.toFixed(2)); q.set('z', t.view.scale.toFixed(4)); }
    if (this.host) { // בתצוגה מפוצלת הקישור נפתח באותה תצוגה, בלי לשנות את הכתובת
      const o = { page: t.page || 1 };
      if (t.view) o.view = t.view;
      if (plan.id === this.planId) this.handleOpts(o); else this.host.replace(this, plan.id, o);
      return;
    }
    location.hash = `#/p/${plan.id}?${q}`;
  }

  // ---------- לוחות צד: עמודים וחיפוש ----------
  openPanel(mode) {
    if (this.panelMode === mode && !this.panel.classList.contains('hidden')) { this.closePanel(); return; }
    this.panelMode = mode;
    this.updateSearchBar();
    this.panel.classList.remove('hidden');
    this.panel.querySelectorAll(':scope > :not(.fl-size)').forEach((x) => x.remove());
    const close = h('button', { class: 'icon-btn', 'aria-label': tr('סגור'), onclick: () => this.closePanel() }, icon('x'));
    if (mode === 'pages') {
      this.panel.append(h('div', { class: 'pn-head' }, h('b', {}, tr('עמודים')), close));
      this.thumbList = h('div', { class: 'thumb-list' });
      this.panel.append(this.thumbList);
      this.buildThumbs();
    } else if (mode === 'groups') {
      this.grpPanel(close);
    } else if (mode === 'meas') {
      this.mlPanel(close);
    } else {
      this.searchInput = h('input', { type: 'search', placeholder: tr('חיפוש טקסט בתוכנית…'), enterKeyHint: 'search', value: this.search?.q || '' });
      this.searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(this._st); this.runSearch(this.searchInput.value, true).then(() => { if (window.innerWidth < 800 && this.search?.matches.length) this.closePanel(); }); } });
      // חיפוש תוך כדי הקלדה (השהיה קצרה כדי לא לחפש בכל תו)
      this.searchInput.addEventListener('input', () => {
        clearTimeout(this._st);
        const q = this.searchInput.value.trim();
        if (!q) { this.clearSearch({ keepPanel: true }); return; }
        this._st = setTimeout(() => this.runSearch(q, true), 250);
      });
      this.searchInfo = h('div', { class: 'hint' });
      this.searchList = h('div', { class: 'result-list compact' });
      this.panel.append(h('div', { class: 'pn-head' }, h('b', {}, tr('חיפוש בתוכנית')), close),
        h('div', { class: 'pn-search' }, this.searchInput,
          h('button', { class: 'icon-btn', onclick: () => this.gotoMatch(this.search ? this.search.idx - 1 : 0), 'aria-label': tr('הקודם') }, icon('chevU')),
          h('button', { class: 'icon-btn', onclick: () => this.gotoMatch(this.search ? this.search.idx + 1 : 0), 'aria-label': tr('הבא') }, icon('chevD'))),
        this.searchInfo, this.searchList);
      if (this.search) this.renderSearchList();
      setTimeout(() => this.searchInput.focus(), 50);
      this.pushSearch();
    }
    this.el.classList.add('panel-open');
    this.panel._place?.();
  }
  updateSearchBar() {
    const s = this.search;
    const show = !!(s && s.matches.length) && this.panelMode !== 'search';
    this.sbar.classList.toggle('hidden', !show); if (show) this.sbar._place?.();
    if (show) this.sbarLabel.textContent = tr('{0} / {1}{2} · עמוד {3}', s.idx + 1, s.matches.length, s.matches.length >= 500 ? '+' : '', s.matches[s.idx]?.page ?? '');
  }
  pushSearch() { if (!this._sPush) { try { history.pushState({ vsearch: 1 }, ''); this._sPush = true; } catch { /* ignore */ } } }
  // מצב חיפוש: מנקה תוצאות וסימונים (וסוגר את רשומת ההיסטוריה שנוספה בשבילו)
  clearSearch({ keepPanel = false } = {}) {
    clearTimeout(this._st); this.searchToken++;
    this.search = null; this.renderSearchHits(); this.updateSearchBar();
    if (this._sPush) { this._sPush = false; try { history.back(); } catch { /* ignore */ } }
    if (keepPanel) { this.searchList?.replaceChildren(); if (this.searchInfo) this.searchInfo.textContent = ''; }
    else if (this.panelMode === 'search') this.closePanel();
  }
  closePanel() {
    this.panel.classList.add('hidden');
    this.grpBox = null; this.mlBox = null;
    this.panelMode = null;
    this.updateSearchBar();
    this.el.classList.remove('panel-open');
  }
  buildThumbs() {
    const io = new IntersectionObserver((es) => {
      for (const en of es) {
        if (!en.isIntersecting) continue;
        io.unobserve(en.target);
        this.thumbQueue = (this.thumbQueue || Promise.resolve()).then(() => this.renderThumbInto(+en.target.dataset.n, en.target.querySelector('canvas')));
      }
    }, { root: this.thumbList, rootMargin: '200px' });
    this.thumbIO?.disconnect();
    this.thumbIO = io;
    for (let i = 1; i <= this.numPages; i++) {
      const c = h('canvas', { width: 10, height: 14 });
      const d = h('button', { class: 'pg-thumb' + (i === this.pageNum ? ' cur' : ''), 'data-n': i, onclick: () => { this.goPage(i); if (window.innerWidth < 800) this.closePanel(); } }, c, h('span', {}, String(i)));
      this.thumbList.append(d);
      io.observe(d);
    }
  }
  // page.cleanup() זורק את רשימת הפעולות של העמוד; אם זה העמוד המוצג, הרינדור הבא מנתח מחדש את כל העמוד (בתוכנית CAD – כמיליון פעולות וגיגות של זבל)
  safeCleanup(page) {
    for (const L of [this.layerA, this.layerB]) if (L && L.page === page) return;
    try { page.cleanup(); } catch { /* ignore */ }
  }
  async renderThumbInto(i, canvas) {
    try {
      if (!this.doc || !canvas.isConnected) return;
      const page = await this.doc.getPage(i);
      const v1 = page.getViewport({ scale: 1 });
      const s = Math.min(240 / v1.width, 300 / v1.height) * Math.min(this.dpr, 2);
      const vp = page.getViewport({ scale: s });
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
      const cur = i === this.pageNum && this.layerA?.page === page && this.layerA.base;
      if (cur) { const g = canvas.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(cur, 0, 0, canvas.width, canvas.height); }
      else await page.render({ canvas: null, canvasContext: mkCtx(canvas.getContext('2d'), canvas.width, canvas.height, false), viewport: vp, background: '#fff' }).promise;
      this.safeCleanup(page);
    } catch { /* ignore */ }
  }
  markThumb() {
    this.thumbList?.querySelectorAll('.pg-thumb').forEach((d) => d.classList.toggle('cur', +d.dataset.n === this.pageNum));
    this.thumbList?.querySelector('.pg-thumb.cur')?.scrollIntoView({ block: 'nearest' });
  }

  async pageTextData(i) {
    if (this.textCache.has(i)) return this.textCache.get(i);
    const page = await this.doc.getPage(i);
    const tc = await page.getTextContent();
    const shx = await shxItems(page); // טקסט AutoCAD (SHX) שנשמר בהערות בלתי נראות
    let row = null;
    try { row = await db.get('textindex', `${this.version.id}:${i}`); } catch { /* ignore */ }
    if (!tc.items.some((it) => typeof it.str === 'string' && it.str.trim()) && !shx.length) { // עמוד סרוק: אם בוצע OCR משתמשים בו
      try {
        if (row && row.ocr && row.words) {
          this.safeCleanup(page);
          const words = row.words;
          const rects = (s, e) => words.filter((w) => w.e > s && w.s < e).map((w) => ({ x: w.x, y: w.y, w: w.w, h: w.h }));
          const d = { text: row.text, rects, ocr: true, words };
          this.textCache.set(i, d);
          return d;
        }
      } catch { /* ignore */ }
    }
    const vp = page.getViewport({ scale: 1 });
    let text = '';
    const ranges = [];
    const itRect = (it) => { if (!it.str.trim()) return null; const t = it.transform, hh = it.height || Math.hypot(t[2], t[3]), [a, b] = vp.convertToViewportPoint(t[4], t[5] - hh * 0.2), [c, d] = vp.convertToViewportPoint(t[4] + it.width, t[5] + hh * 0.95); return { x: Math.min(a, c), y: Math.min(b, d), w: Math.abs(c - a), h: Math.abs(d - b) }; };
    for (const it of tc.items) {
      if (typeof it.str !== 'string') continue;
      ranges.push({ start: text.length, end: text.length + it.str.length, it });
      text += it.str + (it.hasEOL ? ' ' : '');
    }
    // SHX: כל מילה עם מלבן משלה. טקסט פגום ששוחזר ב-OCR (row.shxFix) נכנס במקומו
    const regs = (row && row.regs) || [], covered = (r) => regs.some((q) => q.x + q.w / 2 >= r.x && q.x + q.w / 2 <= r.x + r.w && q.y + q.h / 2 >= r.y && q.y + q.h / 2 <= r.y + r.h);
    const fixes = ((row && row.shxFix) || []).filter((f) => !covered(f)); // אזור שזוהה ידנית גובר על השחזור האוטומטי
    const addWords = (it, str) => {
      if (!str) return;
      if (text && !/\s$/.test(text)) text += ' ';
      const b = text.length;
      for (const w of shxWords(it, str)) ranges.push({ start: b + w.s, end: b + w.e, r: w.r });
      text += str + ' ';
    };
    for (const it of shx) if (it.str) addWords(it, it.str);
    for (const f of fixes) addWords(f, f.t);
    const mid = regs.length ? [...ranges] : [];
    for (const q of regs) { // אזורים שזוהו ידנית (בלי לכפול מילים שכבר קיימות בקובץ כטקסט)
      const cx = q.x + q.w / 2, cy = q.y + q.h / 2;
      if (mid.some((g) => { const r = g.r || itRect(g.it); return r && cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h; })) continue;
      if (text && !/\s$/.test(text)) text += ' ';
      ranges.push({ start: text.length, end: text.length + q.t.length, r: { x: q.x, y: q.y, w: q.w, h: q.h } }); text += q.t + ' ';
    }
    const bad = shx.filter((it) => it.bad && !covered(it) && !fixes.some((f) => Math.abs(f.x - it.x) < 1 && Math.abs(f.y - it.y) < 1));
    const mc = document.createElement('canvas').getContext('2d');
    const RTL = /[\u0590-\u08FF]/;
    // חלק יחסי של רוחב המחרוזת עד אינדקס n (לפי מדידת פונט אמיתית, לא לפי מספר תווים)
    const frac = (str, n) => {
      if (n <= 0) return 0;
      if (n >= str.length) return 1;
      mc.font = '100px sans-serif';
      const tot = mc.measureText(str).width;
      return tot > 0 ? mc.measureText(str.slice(0, n)).width / tot : n / str.length;
    };
    const rects = (s, e) => {
      const out = [];
      for (const r of ranges) {
        if (r.end <= s || r.start >= e) continue;
        if (r.r) { out.push({ ...r.r }); continue; }
        if (!r.it.str.length) continue;
        const str = r.it.str;
        const a = Math.max(s - r.start, 0), b = Math.min(e - r.start, str.length);
        const t = r.it.transform;
        const rtl = r.it.dir === 'rtl' || (r.it.dir !== 'ltr' && RTL.test(str));
        let f0 = frac(str, a), f1 = frac(str, b);
        if (rtl) { const x = 1 - f1; f1 = 1 - f0; f0 = x; }
        const x0 = t[4] + r.it.width * f0, w = r.it.width * (f1 - f0);
        const hh = r.it.height || Math.hypot(t[2], t[3]);
        const [X1, Y1] = vp.convertToViewportPoint(x0, t[5] - hh * 0.2);
        const [X2, Y2] = vp.convertToViewportPoint(x0 + w, t[5] + hh * 0.95);
        out.push({ x: Math.min(X1, X2), y: Math.min(Y1, Y2), w: Math.abs(X2 - X1), h: Math.abs(Y2 - Y1) });
      }
      return out;
    };
    this.safeCleanup(page);
    const d = { text, rects, ranges, bad };
    this.textCache.set(i, d);
    return d;
  }
  async runSearch(q, jump) {
    q = (q || '').trim();
    if (!q || !this.doc) return;
    if (this.panelMode !== 'search') this.openPanel('search');
    if (this.searchInput && this.searchInput.value.trim() !== q) this.searchInput.value = q;
    const Q = SS.parseQuery(q);
    if (!Q) return;
    const token = ++this.searchToken;
    const s = { q, matches: [], idx: -1 };
    this.search = s;
    this.searchList?.replaceChildren();
    // חיפוש חכם: כמה מילים בכל סדר ולא בהכרח צמודות (נקבצות לפי קרבה), בלי רגישות ל-ו/י, אותיות סופיות, ניקוד ורישיות.
    // בסיבוב הראשון כל המילים חייבות להופיע באותו עמוד; אם אין כזה – סיבוב שני עם מקומות שיש בהם חלק מהמילים
    let partial = false;
    for (const any of Q.tokens.length > 1 ? [false, true] : [false]) {
      s.matches = [];
      for (let i = 1; i <= this.numPages; i++) {
        if (token !== this.searchToken || this.dead) return;
        if (this.searchInfo) this.searchInfo.textContent = tr('מחפש… עמוד {0} מתוך {1}', i, this.numPages);
        let d;
        try { d = await this.pageTextData(i); } catch { continue; }
        const nm = d.nm || (d.nm = SS.normMap(d.text));
        const occ = SS.findTokens(Q, nm, { any });
        if (!occ) continue;
        for (const g of SS.groups(Q, nm, occ)) {
          if (s.matches.length >= 500) break;
          const spans = g.spans.map((x) => SS.toOrig(nm, x.ts, x.te));
          const lo = Math.min(...spans.map((x) => x.start)), hi = Math.max(...spans.map((x) => x.end));
          const small = hi - lo <= 140;
          const from = small ? lo : spans[0].start, to = small ? hi : spans[0].end;
          const a = Math.max(0, from - 30), b = Math.min(d.text.length, to + 40);
          s.matches.push({ page: i, start: spans[0].start, end: spans[0].end, spans, snippet: d.text.slice(a, b), d });
        }
        if (i % 5 === 0) this.renderSearchList();
      }
      if (s.matches.length) { partial = any; break; }
    }
    this.renderSearchList();
    if (this.searchInfo) this.searchInfo.textContent = s.matches.length ? (partial ? tr('{0} תוצאות (אף עמוד לא מכיל את כל המילים, מוצגים מקומות עם חלק מהן)', s.matches.length) : tr('{0} תוצאות', s.matches.length)) : tr('לא נמצא טקסט תואם. אם הקובץ סרוק כתמונה – אפשר להפעיל זיהוי טקסט (OCR) מהתפריט ⋮.');
    if (jump && s.matches.length) {
      const first = s.matches.findIndex((m) => m.page >= this.pageNum);
      this.gotoMatch(first >= 0 ? first : 0);
    }
  }
  renderSearchList() {
    const s = this.search;
    if (!s || !this.searchList) return;
    this.searchList.replaceChildren(...s.matches.slice(0, 200).map((m, i) => h('button', { class: 'result' + (i === s.idx ? ' cur' : ''), onclick: async () => { await this.gotoMatch(i); if (window.innerWidth < 800) this.closePanel(); } },
      h('span', { class: 'col' }, h('b', {}, tr('עמוד {0}', m.page)), h('span', { class: 'snip' }, m.snippet)))));
  }
  async gotoMatch(i) {
    const s = this.search;
    if (!s || !s.matches.length) return;
    s.idx = (i + s.matches.length) % s.matches.length;
    const m = s.matches[s.idx];
    if (m.page !== this.pageNum) await this.goPage(m.page, { fresh: true });
    const r = m.d.rects(m.start, m.end)[0];
    if (r) {
      const sc = Math.max(this.scale, PT * 1.5), c = this.o2d(r.x + r.w / 2, r.y + r.h / 2);
      this.setView(sc, this.vw / 2 - c.x * sc, this.H / 2 - c.y * sc);
    }
    this.renderSearchHits(); this.renderSearchList(); this.updateSearchBar();
    this.searchList?.querySelector('.result.cur')?.scrollIntoView({ block: 'nearest' });
  }
  renderSearchHits() {
    this.gSearch.textContent = '';
    const s = this.search;
    if (!s) return;
    s.matches.forEach((m, i) => {
      if (m.page !== this.pageNum) return;
      for (const sp of (m.spans || [m])) for (const r of m.d.rects(sp.start, sp.end)) this.gSearch.append(svg('rect', { x: r.x, y: r.y, width: r.w, height: r.h, fill: i === s.idx ? '#ff9800' : '#ffeb3b', 'fill-opacity': 0.5, rx: r.h * 0.1 }));
    });
  }

  async ocrDialog() {
    if (!this.version) return;
    const vid = this.version.id;
    const info = h('p', { class: 'msg' }, tr('בודק אילו עמודים חסרי טקסט…'));
    const m = UI.openModal({ title: tr('זיהוי טקסט (OCR)'), body: info, buttons: [{ text: tr('סגור'), value: false }] });
    let r;
    try { r = await OCR.pagesNeedingOcr(vid); } catch (e) { info.textContent = tr('הבדיקה נכשלה: ') + (e.message || e); return; }
    if (!r) { info.textContent = tr('הקובץ עדיין לא הורד למכשיר.'); return; }
    const fix = r.fix || [];
    if (!r.need.length && !fix.length) { info.textContent = tr('לכל העמודים כבר יש טקסט שניתן לחיפוש – אין צורך ב-OCR.'); return; }
    const cur = this.pageNum;
    const choose = (pages, fixPages) => { m.close(); this.runOcr(vid, pages, fixPages); };
    const lines = fix.reduce((a, f) => a + f.n, 0);
    const txt = [];
    if (r.need.length) txt.push(tr('נמצאו {0} עמודים בלי טקסט (סרוקים כתמונה) מתוך {1}. הזיהוי רץ במכשיר (עברית ואנגלית), בלי לשלוח כלום החוצה, ולוקח מכמה שניות ועד כמה דקות לעמוד (גיליון גדול בטלפון לוקח יותר). הקובץ עצמו לא משתנה. הדיוק תלוי באיכות הסריקה – בכתב יד ובשרטוטים מסובכים הוא נמוך.', r.need.length, r.total));
    if (fix.length) txt.push(tr('בקובץ יש טקסט של AutoCAD בגופן SHX עברי ישן, ש-AutoCAD שמר בקובץ בצורה פגומה (חלק מהאותיות חסרות): {0} שורות ב-{1} עמודים. אי אפשר לחפש או לבחור אותו עד שמשחזרים אותו. השחזור מזהה (OCR) רק את השורות האלה, במכשיר ובלי לשלוח כלום החוצה. הקובץ עצמו לא משתנה. כדאי לבדוק את התוצאה – הזיהוי לא מושלם.', lines, fix.length));
    info.textContent = txt.join('\n\n');
    info.style.whiteSpace = 'pre-line';
    const foot = m.el.querySelector('.modal-foot');
    const curNeed = r.need.includes(cur) ? [cur] : [], curFix = fix.filter((f) => f.page === cur);
    const multi = r.total > 1 && (curNeed.length || curFix.length) && (r.need.length + fix.length > curNeed.length + curFix.length);
    const b1 = multi ? h('button', { class: 'btn', onclick: () => choose(curNeed, curFix) }, tr('העמוד הנוכחי בלבד')) : null;
    const b2 = h('button', { class: 'btn primary', onclick: () => choose(r.need, fix) }, r.need.length ? tr('כל {0} העמודים', new Set([...r.need, ...fix.map((f) => f.page)]).size) : tr('שחזר טקסט ({0} שורות)', lines));
    foot.prepend(b2); if (b1) foot.prepend(b1);
  }
  async runOcr(vid, pages, fixPages = []) {
    let cancel = false;
    const status = h('p', { class: 'msg' }, tr('טוען רכיבי זיהוי (בפעם הראשונה זה לוקח קצת)…'));
    const m = UI.openModal({ title: tr('מזהה טקסט…'), body: status, cancelable: false, buttons: [{ text: tr('עצור'), value: false, onClick: () => { cancel = true; status.textContent = tr('עוצר…'); return false; } }] });
    try {
      const res = pages.length ? await OCR.ocrVersion(vid, pages, {
        isCancelled: () => cancel || this.dead,
        onProgress: (p) => { if (p.page) status.textContent = tr('מזהה עמוד {0} ({1} מתוך {2}) · {3}%', p.page, p.done + 1, p.total, Math.round((p.part || 0) * 100)); },
      }) : { found: 0 };
      const fx = fixPages.length && !cancel && !this.dead ? await OCR.fixShxVersion(vid, fixPages, {
        isCancelled: () => cancel || this.dead,
        onProgress: (p) => { if (p.page) status.textContent = tr('משחזר טקסט AutoCAD: שורה {0} מתוך {1} (עמוד {2})…', p.done + 1, p.total, p.page); },
      }) : null;
      m.close();
      this.textCache.clear();
      const msg = [];
      if (pages.length) msg.push(res.found ? tr('זוהה טקסט ב-{0} עמודים. אפשר לחפש עכשיו.', res.found) : tr('לא זוהה טקסט (הסריקה ריקה או באיכות נמוכה מדי).'));
      if (fx) msg.push(tr('שוחזרו {0} מתוך {1} שורות טקסט AutoCAD. אפשר לבחור ולחפש אותן עכשיו.', fx.found, fx.lines));
      UI.toast(msg.join(' '), { ms: 6000 });
      if (this.search) this.runSearch(this.search.q, false);
    } catch (e) {
      m.close();
      console.error(e);
      UI.toast(tr('ה-OCR נכשל: ') + (e.message || e), { type: 'error', ms: 7000 });
    }
  }

  // ---------- תפריטים ----------
  layersDialog() {
    const mk = (key, label) => {
      const cb = h('input', { type: 'checkbox', checked: !!prefs.show[key], onchange: () => { prefs.show[key] = cb.checked; savePrefs(); this.renderItems(); } });
      return h('label', { class: 'check' }, cb, label);
    };
    const parts = [mk('markups', tr('סימונים (חצים, קווים, טקסט…)')), mk('measurements', tr('מדידות')), mk('links', tr('קישורים בין תוכניות')),
      h('button', { class: 'btn sm', onclick: () => { m?.close(true); if (!(this.panelMode === 'groups' && !this.panel.classList.contains('hidden'))) this.openPanel('groups'); } }, icon('layers', 16), tr('קבוצות סימונים (לוחות חשמל, שקעים…)'))];
    let m = null;
    if (isCloud()) {
      const owners = [...new Set([...this.items.markups, ...this.items.measurements].map((it) => it.ownerId).filter(Boolean))];
      const me = CS.myId();
      if (me && !owners.includes(me)) owners.unshift(me);
      owners.sort((a, b) => (a === me ? -1 : b === me ? 1 : 0));
      const cur = () => (prefs.authors === 'all' ? owners : Array.isArray(prefs.authors) ? prefs.authors : (isAdmin() && !S.getViewAs() ? [me] : owners));
      const boxes = [];
      const setSel = () => { const on = boxes.filter((b) => b.cb.checked).map((b) => b.id); prefs.authors = on.length === owners.length ? 'all' : on; savePrefs(); this.renderItems(); };
      parts.push(h('h3', {}, tr('סימונים ומדידות של')));
      for (const id of owners) {
        const cb = h('input', { type: 'checkbox', checked: cur().includes(id), onchange: setSel });
        boxes.push({ id, cb });
        parts.push(h('label', { class: 'check' }, cb, SH.nameOf(id)));
      }
      if (owners.length <= 1 && isAdmin()) parts.push(h('p', { class: 'hint' }, tr('סימונים של עובדים יופיעו כאן כשיהיו כאלה בגרסה הזו. כל עובד מסמן באופן פרטי, ואתה בוחר מה להציג.')));
      if (this.canShareHere()) {
        parts.push(h('div', { class: 'row wrap' },
          h('button', { class: 'btn sm primary', onclick: () => SH.shareDialog(this) }, icon('users', 16), tr('שיתוף סימונים…')),
          h('button', { class: 'btn sm', onclick: () => SH.sharesOverview(this) }, tr('שיתופים פעילים'))));
      }
    }
    parts.push(h('p', { class: 'hint' }, tr('הסימונים, המדידות והקישורים נשמרים בנפרד מקובץ ה-PDF ואינם משנים אותו.')));
    m = UI.openModal({ title: tr('שכבות תצוגה'), body: h('div', { class: 'stack' }, ...parts), buttons: [{ text: tr('סגור'), kind: 'primary', value: true }] });
  }
  moreMenu(anchor) {
    UI.menu(anchor, [
      { label: tr('גרסאות'), icon: 'clock', onClick: () => A.versionsDialog(this.planId, { onChange: () => this.afterVersionsChange() }) },
      { label: tr('השוואת תוכניות'), icon: 'compare', onClick: () => this.openCompare() },
      ...(canExc() ? [{ label: tr('חריגים בתוכנית הזו'), icon: 'flag', onClick: () => exceptionsScreen({ planId: this.planId }) }, { label: tr('כל החריגים (כל התוכניות)'), icon: 'flag', onClick: () => exceptionsScreen() }] : []),
      { label: tr('סובב ב-90°'), icon: 'rotate', onClick: () => this.rotate() },
      { label: tr('בחירת אזור: שמירה כתמונה / הדפסה'), icon: 'crop', onClick: () => this.setTool('region') },
      { label: this.cont ? tr('מצב עמוד בודד') : tr('גלילה רציפה (עמודים ברצף)'), icon: 'scroll', onClick: () => this.setCont(!this.cont) },
      { label: tr('זיהוי טקסט (OCR)…'), icon: 'search', onClick: () => this.ocrDialog() },
      { label: tr('קבוצות סימונים (מה להציג, באיזו קבוצה לסמן)'), icon: 'layers', onClick: () => this.openPanel('groups') },
      { label: tr('שכבות (הצגה/הסתרה)'), icon: 'layers', onClick: () => this.layersDialog() },
      ...(this.canShareHere() ? [{ label: tr('שיתוף סימונים עם עובדים…'), icon: 'users', onClick: () => SH.shareDialog(this) }] : []),
      { divider: true },
      { label: tr('הדפסה / שמירה כ-PDF עם הסימונים'), icon: 'print', onClick: () => this.printDialog() },
      { label: tr('שנה שם תוכנית'), icon: 'edit', onClick: () => this.renameDialog() },
      { label: tr('פתח באמצעות / שתף'), icon: 'share', onClick: () => A.openWithDialog(this.plan, this.version?.id) },
      { label: tr('הורד PDF מקורי'), icon: 'download', onClick: () => A.downloadVersion(this.version?.id, this.plan.name) },
      { label: tr('סקאלה וכיול לעמוד'), icon: 'ruler', onClick: () => this.calibrateDialog() },
      { label: tr('רשימת מדידות (ממוספרות, עם סיכום)'), icon: 'list', onClick: () => this.openPanel('meas') },
      { label: tr('ייצוא מדידות לאקסל'), icon: 'download', onClick: () => this.exportXlsx() },
      { label: tr('מסך מלא'), icon: 'maximize', onClick: () => this.toggleFullscreen() },
      ...(this.host ? [{ label: tr('אפשרויות תצוגה מפוצלת…'), icon: 'split', onClick: () => this.host.menu(this, this.topbar.lastElementChild) }] : [{ label: tr('תצוגה מפוצלת (2–3 תוכניות במקביל)'), icon: 'split', onClick: () => this.splitEnter() }]),
      { label: tr('מצב תצוגה נקי (הסתר סרגלים)'), icon: 'eye', onClick: () => this.el.classList.add('immersive') },
      { label: tr('פרטי תוכנית'), icon: 'info', onClick: () => A.planInfoDialog(this.planId) },
      { label: tr('הגדרות ועדכון (גרסה {0})', APP_VERSION), icon: 'settings', onClick: () => this.openSettings() },
      { label: langButtonLabel(), icon: 'globe', onClick: toggleLang },
      { divider: true },
      { label: tr('מחק את כל הסימונים בעמוד'), icon: 'trash', danger: true, onClick: () => this.clearPage() },
    ]);
  }
  async clearPage() {
    const list = this.items.markups.filter((i) => i.page === this.pageNum && this.grpOn(i.grp)); // סימונים בקבוצות מוסתרות לא נמחקים
    if (!list.length) { UI.toast(tr('אין סימונים בעמוד')); return; }
    if (!(await UI.confirmBox(tr('למחוק {0} סימונים בעמוד {1}? (מדידות וקישורים לא יימחקו)', list.length, this.pageNum), { danger: true, okText: tr('מחק') }))) return;
    const entries = list.map((it) => ({ before: clone(it), after: null }));
    for (const e of entries) await this.setItemState(e.before, null);
    this.history.push({ multi: entries });
    this.redoStack = [];
    this.updateUndo();
  }
  splitEnter() { if (!this.host) enterSplit(this); }
  toggleFullscreen() {
    if (this.host) { UI.toast(tr('מסך מלא זמין בתצוגה רגילה. אפשר לצאת מהתצוגה המפוצלת מכפתור התצוגה המפוצלת.'), { ms: 3500 }); return; }
    if (this.el.classList.contains('fs')) this.exitFullscreenMode(); else this.enterFullscreenMode();
  }
  enterFullscreenMode() {
    // הממשק מוסתר מיד (נשאר רק כפתור יציאה), בלי לבקש מסך מלא מהדפדפן
    this._fsT0 = performance.now(); this._quietUntil = this._fsT0 + 450;
    this.el.classList.add('fs');
    this.el.classList.remove('fs-tools', 'fs-cmp');
    this.panel?.classList.add('hidden');
    // "אחורה" של אנדרואיד מכווץ את המסך המלא (ולא יוצא מהתוכנית)
    this._fsLayer?.release();
    this._fsLayer = pushLayer(() => { this._fsLayer = null; this.exitFullscreenMode(); });
    // מסך מלא של האפליקציה בלבד: מסתירים את כל הסרגלים שלה. לא מבקשים מסך מלא מהדפדפן, כי אז Chrome מציג בעצמו
    // הודעה ("גררו מלמעלה ליציאה") שנשארת על המסך זמן רב ואי אפשר לשלוט בה. באפליקציה מותקנת זה כמעט זהה.
  }
  exitFullscreenMode() {
    // חוזרים מיד לממשק הרגיל, ורק אחר כך מבקשים מהדפדפן לצאת ממסך מלא, כדי שהלחיצה תרגיש מיידית
    this._fsT0 = performance.now(); this._quietUntil = this._fsT0 + 450;
    this.el.classList.remove('fs', 'fs-tools', 'fs-cmp');
    const l = this._fsLayer; this._fsLayer = null; l?.release();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  onFsChange() {
    this._quietUntil = performance.now() + 450;
    const inFs = !!document.fullscreenElement;
    if (!inFs && this.el?.classList.contains('fs')) { this.el.classList.remove('fs', 'fs-tools'); const l = this._fsLayer; this._fsLayer = null; l?.release(); } // יציאה בתנועת מערכת
    if (this._fsT0) { diag.info('fullscreen', inFs ? tr('נכנס למסך מלא') : tr('יצא ממסך מלא'), { ms: Math.round(performance.now() - this._fsT0) }); this._fsT0 = 0; }
  }

  async destroy() {
    this.endInline?.(true);
    this.dead = true;
    if (this._fsLayer) { this._fsLayer.release(); this._fsLayer = null; }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    this.storeView();
    clearTimeout(this.dt);
    window.removeEventListener('pointermove', this._hovMove, true); window.removeEventListener('pointerdown', this._hovStop, true);
    document.documentElement.removeEventListener('pointerleave', this._hovStop);
    document.removeEventListener('keydown', this.keyFn);
    window.removeEventListener('blur', this._blurFn);
    window.removeEventListener('keydown', this._ctrlCap, true); window.removeEventListener('keyup', this._ctrlCap, true);
    this._nameSub?.();
    document.removeEventListener('keyup', this.keyUpFn);
    this.ro?.disconnect();
    document.removeEventListener('fullscreenchange', this._onFsChange);
    clearTimeout(this._rt); clearTimeout(this._ri);
    this.offItems?.();
    window.removeEventListener('popstate', this._onPop);
    this.layerN?.destroy(); this.layerP?.destroy();
    this.thumbIO?.disconnect();
    this.searchToken++;
    this.layerA?.destroy(); this.layerB?.destroy();
    try { await destroyDoc(this.doc); } catch { /* ignore */ }
    try { await destroyDoc(this.cmpDoc); } catch { /* ignore */ }
    this.el?.remove();
  }
}

installStyle(Viewer);
installCompare(Viewer);
installZones(Viewer);
installArea(Viewer);
installPrint(Viewer, rotOf);
installGroups(Viewer);
installTextSel(Viewer);
installMeasList(Viewer);
installExc(Viewer);
