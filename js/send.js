// שליחת קבצים: מייל (Outlook / Gmail / אפליקציית הדואר), וואטסאפ, שיתוף כללי, הורדה.
// מייל במחשב Windows: יוצרים קובץ הודעה (eml) מוכן לשליחה עם נושא, טקסט וקבצים מצורפים, שנפתח ב-Outlook הרגיל.
// (תפריט השיתוף של Windows פותח רק את Outlook החדש ולא מעביר נושא.) בטלפון: תפריט השיתוף של המערכת,
// שבו בוחרים Outlook / וואטסאפ והקבצים כבר מצורפים. כשאין שיתוף קבצים: הקבצים יורדים ונפתח חלון מייל/וואטסאפ עם הנושא והטקסט.
import { t as tr, isEn } from './i18n.js';
import * as UI from './ui.js';
import { h, icon, downloadBlob, safeName } from './util.js';

export const canShareFiles = (files) => { try { return !!(navigator.canShare && navigator.canShare({ files })); } catch { return false; } };

async function share(files, subject, text) {
  try { await navigator.share({ files, title: subject, text: text || subject }); return 'ok'; }
  catch (e) { return e && e.name === 'AbortError' ? 'abort' : 'fail'; }
}
function dl(files) { files.forEach((f, i) => setTimeout(() => downloadBlob(f, f.name), i * 350)); }

const IS_WIN = /Windows/i.test(navigator.userAgent);
const utf8 = (s) => new TextEncoder().encode(s);
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const wrap76 = (s) => s.replace(/.{76}(?=.)/g, '$&\r\n') + '\r\n';
// כותרת מייל בעברית (RFC 2047): מקטעים קצרים, בלי לחתוך תו באמצע
function encHeader(s) {
  const parts = []; let cur = '', n = 0;
  for (const c of s.replace(/[\r\n]+/g, ' ')) { const k = utf8(c).length; if (n + k > 42) { parts.push(cur); cur = ''; n = 0; } cur += c; n += k; }
  if (cur) parts.push(cur);
  return parts.map((x) => '=?utf-8?B?' + b64(utf8(x)) + '?=').join('\r\n ');
}
const escHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// הודעת מייל מוכנה לשליחה. X-Unsent: Outlook פותח אותה כהודעה חדשה לעריכה
export async function buildEml(files, subject, text) {
  const bd = '----=_ShowPlans_' + Date.now().toString(36) + Math.random().toString(36).slice(2);
  const dir = /[\u0590-\u05FF]/.test(text + subject) || !isEn() ? 'rtl' : 'ltr';
  const html = `<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"></head><body dir="${dir}"><div dir="${dir}" style="font-family:Arial,sans-serif;font-size:11pt">${escHtml(text).replace(/\r?\n/g, '<br>') || '<br>'}</div></body></html>`;
  const out = [`X-Unsent: 1\r\nSubject: ${encHeader(subject)}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed;\r\n boundary="${bd}"\r\n\r\n`,
    `--${bd}\r\nContent-Type: text/html; charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n`, wrap76(b64(utf8(html)))];
  const STEP = 57 * 16384; // כפולה של 57 בתים = שורות base64 שלמות, כך שקובץ גדול מקודד בחלקים
  for (const f of files) {
    const nm = encHeader(f.name);
    out.push(`\r\n--${bd}\r\nContent-Type: ${(f.type || 'application/octet-stream').split(';')[0]};\r\n name="${nm}"\r\nContent-Disposition: attachment;\r\n filename="${nm}"\r\nContent-Transfer-Encoding: base64\r\n\r\n`);
    for (let o = 0; o < f.size; o += STEP) out.push(wrap76(b64(new Uint8Array(await f.slice(o, o + STEP).arrayBuffer()))));
  }
  out.push(`\r\n--${bd}--\r\n`);
  return new Blob(out, { type: 'message/rfc822' });
}

// חלון שליחה. files: מערך File. אפשר לתת פונקציה שמכינה את הקבצים (נקראת אחרי הלחיצה, ואז השיתוף נפתח בלחיצה נוספת)
export async function sendDialog(files, { subject = '', text = '', title = tr('שליחה') } = {}) {
  files = files.filter(Boolean);
  if (!files.length) return;
  const can = canShareFiles(files);
  const subj = h('input', { type: 'text', value: subject, placeholder: tr('נושא') });
  const body = h('textarea', { rows: 3, value: text, placeholder: tr('טקסט ההודעה (לא חובה)') });
  const list = h('ul', { class: 'send-files' }, ...files.map((f) => h('li', { dir: 'auto' }, icon('file', 14), ' ', f.name, h('small', {}, ` (${Math.max(1, Math.round(f.size / 1024))} KB)`))));
  let m;
  const go = async (ch) => {
    const s = subj.value.trim(), t = body.value.trim();
    if (ch === 'download') { dl(files); UI.toast(tr('הקבצים ירדו למכשיר')); m.close(); return; }
    if (ch === 'mail' && IS_WIN) {
      try { downloadBlob(await buildEml(files, s, t), (safeName(s) || tr('הודעה')) + '.eml'); }
      catch (e) { UI.toast(tr('הכנת ההודעה נכשלה') + ': ' + (e.message || e), { type: 'error' }); return; }
      m.close();
      UI.alertBox(tr('ההודעה מוכנה, עם הנושא, הטקסט והקבצים המצורפים. לחצו על הקובץ שירד (בהורדות של הדפדפן) והיא תיפתח ב-Outlook. אם נפתחת תוכנה אחרת: לחצן ימני על הקובץ ← פתיחה באמצעות ← בחרו את Outlook הרגיל ← תמיד.'), { title: tr('שליחה') });
      return;
    }
    if (can && ch !== 'mailto') {
      const r = await share(files, s, t);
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
    h('label', {}, tr('נושא')), subj,
    h('label', {}, tr('טקסט')), body,
    h('div', { class: 'send-grid' },
      bt('mail', IS_WIN ? tr('מייל (Outlook)') : tr('מייל (Outlook / Gmail)'), IS_WIN ? tr('הודעה מוכנה עם הנושא, הטקסט והקבצים המצורפים') : can ? tr('בתפריט שנפתח בחרו Outlook – הקבצים כבר מצורפים') : tr('הקבצים יורדו ותיפתח הודעה חדשה'), 'mail', 'primary'),
      bt('chat', tr('וואטסאפ'), can ? tr('בתפריט שנפתח בחרו WhatsApp') : tr('הקבצים יורדו וייפתח וואטסאפ'), 'wa', 'wa'),
      can ? bt('share', tr('שיתוף לאפליקציה אחרת…'), '', 'share') : null,
      bt('download', tr('הורד למכשיר'), '', 'download'),
      can ? h('button', { class: 'btn sm link-btn', onclick: () => go('mailto') }, tr('פתח הודעת מייל ריקה עם הנושא (הקבצים יורדו)')) : null),
    !can && !IS_WIN ? h('p', { class: 'hint' }, tr('הדפדפן הזה לא תומך בצירוף קבצים אוטומטי. בטלפון ובמחשב Windows (Chrome / Edge) הקבצים מצורפים אוטומטית.')) : null);
  m = UI.openModal({ title, body: content, wide: true, buttons: [{ text: tr('סגור'), value: null }] });
  return m.promise;
}
