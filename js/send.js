// שליחת קבצים: מייל (Outlook / Gmail / אפליקציית הדואר), וואטסאפ, שיתוף כללי, הורדה.
// בדפדפן אי אפשר לפתוח את Outlook עם קובץ מצורף ישירות. הדרך האמינה היא תפריט השיתוף של המערכת (טלפון ו-Windows),
// שבו בוחרים Outlook / וואטסאפ והקבצים כבר מצורפים. כשאין שיתוף קבצים: הקבצים יורדים ונפתח חלון מייל/וואטסאפ עם הנושא והטקסט.
// Outlook החדש ב-Windows מקבל מתפריט השיתוף רק את הקבצים, ולכן הנושא / הטקסט מועתקים ללוח להדבקה.
import { t as tr, CHEV_BACK } from './i18n.js';
import * as UI from './ui.js';
import { h, icon, downloadBlob } from './util.js';

export const canShareFiles = (files) => { try { return !!(navigator.canShare && navigator.canShare({ files })); } catch { return false; } };

async function share(files, subject, text, filesOnly = false) {
  try { await navigator.share(filesOnly ? { files } : { files, title: subject, text: text || subject }); return 'ok'; }
  catch (e) { return e && e.name === 'AbortError' ? 'abort' : 'fail'; }
}
function dl(files) { files.forEach((f, i) => setTimeout(() => downloadBlob(f, f.name), i * 350)); }

const IS_WIN = /Windows/i.test(navigator.userAgent);
async function copy(s) { try { await navigator.clipboard.writeText(s); return true; } catch { return false; } }

// חלון שליחה. backText: כפתור חזרה לחלון הקודם (החלון מחזיר 'back'). files: מערך File. אפשר לתת פונקציה שמכינה את הקבצים (נקראת אחרי הלחיצה, ואז השיתוף נפתח בלחיצה נוספת)
export async function sendDialog(files, { subject = '', text = '', title = tr('שליחה'), backText = '' } = {}) {
  files = files.filter(Boolean);
  if (!files.length) return;
  const can = canShareFiles(files);
  const subj = h('input', { type: 'text', value: subject, placeholder: tr('נושא') });
  const body = h('textarea', { rows: 3, value: text, placeholder: tr('טקסט ההודעה (לא חובה)') });
  const list = h('ul', { class: 'send-files' }, ...files.map((f) => h('li', { dir: 'auto' }, icon('file', 14), ' ', f.name, h('small', {}, ` (${Math.max(1, Math.round(f.size / 1024))} KB)`))));
  const note = h('p', { class: 'hint', hidden: true });
  const cpBtn = (label, el, done) => (IS_WIN && can ? h('button', { class: 'btn sm', type: 'button', onclick: async () => { const v = el.value.trim(); if (v) UI.toast((await copy(v)) ? done : tr('ההעתקה נכשלה'), {}); } }, icon('copy', 14), label) : null);
  const row = (label, btn) => h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } }, h('label', {}, label), btn);
  let m;
  const go = async (ch) => {
    const s = subj.value.trim(), t = body.value.trim();
    if (ch === 'download') { dl(files); UI.toast(tr('הקבצים ירדו למכשיר')); m.close(); return; }
    if (can && ch !== 'mailto') {
      const help = ch === 'mail' && IS_WIN && (s || t);
      const copied = help && await copy(t || s);
      // ב-Outlook החדש טקסט שמגיע מהשיתוף עלול לדרוס את החתימה, לכן במייל ב-Windows משתפים קבצים בלבד
      const r = await share(files, s, t, ch === 'mail' && IS_WIN);
      if (r === 'ok' && help) { // החלון נשאר פתוח כדי שאפשר יהיה להעתיק גם את הנושא
        note.textContent = !copied ? tr('העתיקו מכאן את הנושא והטקסט והדביקו בהודעה, מעל החתימה (Ctrl+V).')
          : !t ? tr('הנושא הועתק. הדביקו אותו בשורת הנושא (Ctrl+V).')
            : s ? tr('הטקסט הועתק. לחצו בראש ההודעה, מעל החתימה, והדביקו (Ctrl+V), ואז לחצו כאן "העתק נושא" והדביקו בשורת הנושא.')
              : tr('הטקסט הועתק. לחצו בראש ההודעה, מעל החתימה, והדביקו (Ctrl+V).');
        note.hidden = false;
        return;
      }
      if (r === 'ok' || r === 'abort') { if (r === 'ok') m.close(); return; }
    }
    // אין שיתוף קבצים (למשל דפדפן במחשב בלי תמיכה): מורידים ופותחים מייל / וואטסאפ עם הטקסט
    dl(files);
    if (ch === 'wa') window.open('https://wa.me/?text=' + encodeURIComponent([s, t].filter(Boolean).join('\n')), '_blank');
    else location.href = 'mailto:?subject=' + encodeURIComponent(s) + '&body=' + encodeURIComponent(t.replace(/\r?\n/g, '\r\n'));
    UI.alertBox(ch === 'wa' ? tr('הקבצים ירדו לתיקיית ההורדות ונפתח וואטסאפ. צרפו את הקבצים מתיקיית ההורדות.') : tr('הקבצים ירדו לתיקיית ההורדות ונפתחה הודעת מייל חדשה עם הנושא והטקסט. גררו את הקבצים מתיקיית ההורדות להודעה.'), { title: tr('שליחה') });
    m.close();
  };
  const bt = (ic, label, sub, ch, cls = '') => h('button', { class: 'btn block send-btn ' + cls, onclick: () => go(ch) }, icon(ic, 20), h('span', {}, h('b', {}, label), sub ? h('small', {}, sub) : null));
  const content = h('div', { class: 'stack send-box' },
    list,
    row(tr('נושא'), cpBtn(tr('העתק נושא'), subj, tr('הנושא הועתק'))), subj,
    row(tr('טקסט'), cpBtn(tr('העתק טקסט'), body, tr('הטקסט הועתק'))), body, note,
    h('div', { class: 'send-grid' },
      bt('mail', tr('מייל (Outlook / Gmail)'), can ? tr('בתפריט שנפתח בחרו Outlook – הקבצים כבר מצורפים') : tr('הקבצים יורדו ותיפתח הודעה חדשה'), 'mail', 'primary'),
      bt('chat', tr('וואטסאפ'), can ? tr('בתפריט שנפתח בחרו WhatsApp') : tr('הקבצים יורדו וייפתח וואטסאפ'), 'wa', 'wa'),
      can ? bt('share', tr('שיתוף לאפליקציה אחרת…'), '', 'share') : null,
      bt('download', tr('הורד למכשיר'), '', 'download'),
      can ? h('button', { class: 'btn sm link-btn', onclick: () => go('mailto') }, tr('פתח הודעת מייל ריקה עם הנושא (הקבצים יורדו)')) : null),
    !can ? h('p', { class: 'hint' }, tr('הדפדפן הזה לא תומך בצירוף קבצים אוטומטי. בטלפון ובמחשב Windows (Chrome / Edge) הקבצים מצורפים אוטומטית.')) : null);
  m = UI.openModal({ title, body: content, wide: true, backValue: backText ? 'back' : undefined,
    buttons: [backText ? { text: backText, icon: CHEV_BACK, value: 'back' } : null, { text: tr('סגור'), value: null }].filter(Boolean) });
  return m.promise;
}
