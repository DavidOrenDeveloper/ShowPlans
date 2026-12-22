// העדפות ה-Viewer (נשמרות במכשיר): צבעים, עובי, מילוי, שקיפות וכו'
export const COLORS = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#111111'];
export const WIDTHS = [0.5, 1, 2, 3, 5, 8];

const saved = (() => { try { return JSON.parse(localStorage.getItem('vprefs') || '{}'); } catch { return {}; } })();
export const prefs = Object.assign({
  color: '#e53935', fill: null, fillOp: 0.3, op: 1, w: 3, // צורות וקווים
  tcolor: '#e53935', top: 1, tsize: 22, tbg: '', tbgop: 1, tbold: false, titalic: false, tunder: false, tstrike: false, thalo: '', thalow: 0.16,                    // טקסט (tsize = פיקסלים במסך בזמן ההוספה)
  hcolor: '#fdd835', hop: 0.35,                            // הדגשה
  ortho: false, unit: 'm',
  mseg: true,                                              // מסלול: אורך כל קטע מוצג כברירת מחדל (אפשר לכבות)
}, saved);
if (!prefs.keep) prefs.tbold = prefs.titalic = prefs.tunder = prefs.tstrike = false; // טקסט חדש מתחיל תמיד בלי עיצוב, אלא אם "שמור עיצוב" פעיל
prefs.show = Object.assign({ markups: true, measurements: true, links: true }, prefs.show || {});
export const savePrefs = () => { try { localStorage.setItem('vprefs', JSON.stringify(prefs)); } catch { /* ignore */ } };

// סטטוסים של חריגים: [מפתח, שם, צבע]. null = ברירת המחדל (exceptions.js). המשתמש יכול להוסיף, לשנות ולמחוק
export const EXC_ST_DEF = [['open', '#e65100'], ['sent', '#1565c0'], ['approved', '#2e7d32'], ['rejected', '#c62828'], ['done', '#6a1b9a']];
export function excStColor(k) {
  const L = Array.isArray(prefs.excSt) && prefs.excSt.length ? prefs.excSt : EXC_ST_DEF.map(([a, c]) => [a, '', c]);
  return (L.find((s) => s[0] === k) || L[0])[2];
}
