// club-core.js — спільний модуль клубу (index.html і games/*.html). Експортує window.ClubCore.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, GoogleAuthProvider,
  signInWithPopup, signInWithRedirect, getRedirectResult, sendPasswordResetEmail, RecaptchaVerifier, signInWithPhoneNumber, EmailAuthProvider, linkWithCredential, deleteUser
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getDatabase, ref, get, set, update, onValue, runTransaction } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

const firebaseConfig = {
  apiKey: "AIzaSyCiZ5a69IJl7x-joISiPQhHT2ugalF4tE0",
  authDomain: "card-club-81276.firebaseapp.com",
  databaseURL: "https://card-club-81276-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "card-club-81276",
  storageBucket: "card-club-81276.firebasestorage.app",
  messagingSenderId: "514061453361",
  appId: "1:514061453361:web:7dd61e2036580e197fed10"
};
const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getDatabase(app);
auth.languageCode = 'uk';

const C = { user: null, profile: null, DAILY: [5, 10, 10, 15, 20, 30, 50], PROMO_LIMIT: 3 };
const H = {};
C.on = (e, f) => { (H[e] = H[e] || []).push(f); };
const emit = (e, d) => (H[e] || []).forEach(f => { try { f(d); } catch (x) { console.error(x); } });

// ---------- допоміжне ----------
const DOMAIN = '@card-club.app';
const hex = s => Array.from(new TextEncoder().encode(s)).map(b => b.toString(16).padStart(2, '0')).join('');
const nickEmail = n => 'n' + hex(n.toLowerCase()) + DOMAIN;
const phoneEmail = p => 'p' + p.replace(/\D/g, '') + DOMAIN;
const cleanNick = v => { const n = String(v || '').replace(/\s+/g, ' ').trim(); return /^[\p{L}\p{N}_\- ]{2,12}$/u.test(n) ? n : ''; };
function normPhone(v) {
  let p = String(v || '').replace(/[\s()\-]/g, '');
  if (/^0\d{9}$/.test(p)) p = '+38' + p; else if (/^380\d{9}$/.test(p)) p = '+' + p;
  return /^\+\d{10,15}$/.test(p) ? p : '';
}
const idType = v => { const s = String(v || '').trim(); return s.includes('@') ? 'email' : (/^\+?[\d\s()\-]{9,}$/.test(s) ? 'phone' : 'nick'); };
function today(off = 0) {
  const d = new Date(); d.setDate(d.getDate() + off);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
C.today = today;
const SMS_OFF = ['auth/operation-not-allowed', 'auth/billing-not-enabled', 'auth/missing-client-identifier', 'auth/invalid-app-credential', 'auth/captcha-check-failed', 'auth/app-not-authorized'];
function errMsg(e) {
  const c = (e && e.code) || '';
  if (SMS_OFF.includes(c)) return 'Вхід за телефоном зараз недоступний: у консолі Firebase не увімкнено SMS-провайдера. Скористайтеся нікнеймом, поштою або Google.';
  const m = {
    'auth/email-already-in-use': 'Такий акаунт уже існує.', 'auth/invalid-credential': 'Невірний логін або пароль.',
    'auth/wrong-password': 'Невірний логін або пароль.', 'auth/user-not-found': 'Невірний логін або пароль.',
    'auth/invalid-login-credentials': 'Невірний логін або пароль.', 'auth/weak-password': 'Пароль занадто простий: потрібно щонайменше 6 символів.',
    'auth/invalid-email': 'Некоректна електронна пошта.', 'auth/too-many-requests': 'Забагато спроб. Зачекайте і спробуйте знову.',
    'auth/network-request-failed': 'Немає звʼязку з мережею.', 'auth/popup-closed-by-user': 'Вікно входу Google закрито.',
    'auth/invalid-phone-number': 'Некоректний номер телефону.', 'auth/invalid-verification-code': 'Невірний код із SMS.',
    'auth/code-expired': 'Код із SMS прострочений. Запросіть новий.', 'auth/account-exists-with-different-credential': 'Акаунт із цією поштою вже існує з іншим способом входу.',
    'PERMISSION_DENIED': 'Немає доступу до бази. Перевірте правила Realtime Database.'
  };
  return m[c] || (String(e && e.message).includes('PERMISSION_DENIED') ? m.PERMISSION_DENIED : 'Помилка: ' + (c || (e && e.message) || 'невідома'));
}
const ok = (message, extra) => { C.say(message); return Object.assign({ ok: true, message }, extra); };
const fail = message => { C.say(message); return { ok: false, message }; };

// ---------- спільні налаштування, колір столу, диктор ----------
let S = { voice: 'f', color: '' };
try { Object.assign(S, JSON.parse(localStorage.getItem('club_settings') || '{}')); } catch (e) {}
function saveSettings() {
  try { localStorage.setItem('club_settings', JSON.stringify(S)); } catch (e) {}
  if (auth.currentUser) update(ref(db, 'users/' + auth.currentUser.uid + '/settings'), { voice: S.voice, color: S.color }).catch(() => {});
}
const THEME_KEYS = ['--bg', '--bg-d', '--border', '--mut', '--panel', '--box', '--sec'];
function applyColor(hexColor) {
  const root = document.documentElement.style;
  if (!/^#[0-9a-f]{6}$/i.test(hexColor || '')) { THEME_KEYS.forEach(k => root.removeProperty(k)); return; }
  const n = parseInt(hexColor.slice(1), 16);
  let c = [n >> 16, (n >> 8) & 255, n & 255];
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
  if (lum > 0.45) c = c.map(v => Math.round(v * 0.45 / lum));
  const mix = (k, t) => c.map(v => Math.round(v * k + t * (1 - k))).join(',');
  root.setProperty('--bg', `rgb(${c.join(',')})`); root.setProperty('--bg-d', `rgb(${mix(0.45, 0)})`);
  root.setProperty('--border', `rgb(${mix(0.45, 255)})`); root.setProperty('--mut', `rgb(${mix(0.25, 255)})`);
  root.setProperty('--panel', `rgba(${mix(0.8, 0)},0.95)`); root.setProperty('--box', `rgba(${mix(0.4, 0)},0.8)`);
  root.setProperty('--sec', `rgb(${mix(0.75, 0)})`);
}
C.COLORS = [['Зелений', '#064e3b'], ['Синій', '#0c4a6e'], ['Бордовий', '#7f1d1d'], ['Фіолетовий', '#4c1d95'], ['Сірий', '#1f2937'], ['Коричневий', '#78350f']];
C.settings = () => Object.assign({}, S);
C.setVoice = v => { S.voice = ['f', 'm', 'off'].includes(v) ? v : 'f'; saveSettings(); if (S.voice === 'off') { vQ = []; if ('speechSynthesis' in window) speechSynthesis.cancel(); } else C.say(S.voice === 'm' ? 'Чоловічий голос диктора.' : 'Жіночий голос диктора.'); };
C.setTableColor = c => { S.color = c || ''; applyColor(S.color); saveSettings(); };

let live = null, vQ = [], vBusy = false, greetUntil = 0, srT = null;
function ensureLive() {
  if (live) return live;
  live = document.createElement('div'); live.id = 'club-live';
  live.setAttribute('aria-live', 'polite'); live.setAttribute('aria-atomic', 'true');
  live.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden;';
  document.body.appendChild(live); return live;
}
function pickVoice(g) {
  const all = speechSynthesis.getVoices(), uk = all.filter(v => v.lang.toLowerCase().startsWith(C.getLang())), ru = [];
  const pool = uk.length ? uk : (ru.length ? ru : all);
  const F = /female|woman|жіноч|lesya|леся|olena|polina|поліна|katya|anna|maria|milena|irina|svetlana|zira|hazel|susan|samantha|victoria|google українська/i;
  const M = /\bmale\b|\bman\b|чолов|ostap|остап|pavel|dmitri|maxim|ivan|yuri|david|mark|james|george/i;
  const hit = pool.find(v => g === 'f' ? F.test(v.name) : (!F.test(v.name) && M.test(v.name)));
  return { v: hit || pool[0] || null, shift: !hit };
}
function vNext() {
  const t = vQ.shift(); if (!t) { vBusy = false; return; }
  vBusy = true;
  try {
    const g = S.voice === 'm' ? 'm' : 'f', p = pickVoice(g), u = new SpeechSynthesisUtterance(t);
    u.lang = VOICE_LANG[C.getLang()]; u.rate = 1.05;
    if (p.v) { u.voice = p.v; u.lang = p.v.lang; }
    if (p.shift) u.pitch = g === 'f' ? 1.25 : 0.7;
    u.onend = u.onerror = vNext; speechSynthesis.speak(u);
  } catch (e) { vBusy = false; }
}
// Повідомлення читається скрінрідером через aria-live="polite" із паузою 400 мс, а диктор (TTS) починає ще пізніше.
C.say = (t, queued) => {
  if (!t) return;
  if (!queued) C.lastPhrase = t;
  const el = ensureLive();
  if (!queued) { el.textContent = ''; clearTimeout(srT); srT = setTimeout(() => { el.textContent = t; }, 400); }
  if (S.voice === 'off' || !('speechSynthesis' in window)) return;
  if (!queued && Date.now() > greetUntil) { vQ = []; speechSynthesis.cancel(); vBusy = false; }
  vQ.push(t);
  if (!vBusy) { vBusy = true; setTimeout(vNext, 900); }
};
const GREET = { uk: 'Раді вас вітати у грі {0}! Хочу побажати удачі!', en: 'Welcome to the game {0}! Good luck!', ru: 'Рады приветствовать вас в игре {0}! Желаю удачи!', de: 'Willkommen im Spiel {0}! Viel Glück!' };
C.greet = game => { if (S.voice === 'off') return; C.say(GREET[C.getLang()].replace('{0}', game)); greetUntil = Date.now() + 9000; };

// ---------- профіль у Realtime Database: users/{uid} ----------
let pendingNick = '', unwatch = null;
function guestGems() {
  try {
    if (localStorage.getItem('club_guest_done')) return 0;
    const p = JSON.parse(localStorage.getItem('d10_profile') || 'null');
    return p && p.gems > 0 ? Math.floor(p.gems) : 0;
  } catch (e) { return 0; }
}
async function ensureProfile(user) {
  const guest = guestGems(), r = ref(db, 'users/' + user.uid);
  const contact = user.email && !user.email.endsWith(DOMAIN) ? user.email : (user.phoneNumber || '');
  await runTransaction(r, cur => {
    if (cur) {
      if (!cur.guestMigrated && guest > 0) { cur.gems = (cur.gems || 0) + guest; cur.guestMigrated = true; }
      return cur;
    }
    return {
      nickname: pendingNick || '', contact, gems: 50 + guest, welcomeBonusClaimed: true, guestMigrated: guest > 0,
      games: 0, wins: 0, draws: 0, losses: 0, streak: 0, createdAt: Date.now(),
      dailyStreak: { day: 0, last: '' }, dailyPromos: { date: '', count: 0 }, settings: { voice: S.voice, color: S.color }
    };
  });
  if (guest > 0) { try { localStorage.setItem('club_guest_done', '1'); } catch (e) {} }
}
function watch(uid) {
  if (unwatch) unwatch();
  unwatch = onValue(ref(db, 'users/' + uid), s => {
    C.profile = s.val();
    const st = C.profile && C.profile.settings;
    if (st) { S.voice = st.voice || S.voice; if (typeof st.color === 'string') { S.color = st.color; applyColor(S.color); } try { localStorage.setItem('club_settings', JSON.stringify(S)); } catch (e) {} }
    emit('profile', C.profile);
  }, e => C.say(errMsg(e)));
}
async function ensurePromos() {
  try { const s = await get(ref(db, 'promos')); if (!s.exists()) await set(ref(db, 'promos/START100'), { gems: 100, limit: 0, used: 0 }); } catch (e) {}
}
async function claimNickname(uid, nick) {
  const n = cleanNick(nick);
  if (!n) return fail('Нікнейм має містити від 2 до 12 символів: літери, цифри, пробіл, підкреслення або дефіс.');
  let taken = false;
  try {
    const r = await runTransaction(ref(db, 'nicknames/' + hex(n.toLowerCase())), cur => { taken = !!cur && cur !== uid; return taken ? undefined : uid; });
    if (!r.committed) return fail('Цей нікнейм уже зайнятий.');
    await update(ref(db, 'users/' + uid), { nickname: n });
    return ok('Нікнейм збережено: ' + n);
  } catch (e) { return fail(errMsg(e)); }
}
C.setNickname = nick => auth.currentUser ? claimNickname(auth.currentUser.uid, nick) : Promise.resolve(fail('Спочатку увійдіть в акаунт.'));

// ---------- авторизація ----------
let verifier = null, confirmation = null, pending = null;
function resetVerifier() { try { if (verifier) verifier.clear(); } catch (e) {} verifier = null; const c = document.getElementById('recaptcha-container'); if (c) c.innerHTML = ''; }

C.login = async (id, password) => {
  const t = idType(id); let email;
  if (!String(id || '').trim() || !password) return fail('Введіть логін і пароль.');
  if (t === 'email') email = id.trim().toLowerCase();
  else if (t === 'phone') { const p = normPhone(id); if (!p) return fail('Некоректний номер телефону.'); email = phoneEmail(p); }
  else { const n = cleanNick(id); if (!n) return fail('Невірний логін або пароль.'); email = nickEmail(n); }
  try { await signInWithEmailAndPassword(auth, email, password); return ok('Вхід виконано.'); } catch (e) { return fail(errMsg(e)); }
};
C.register = async ({ nickname, contact, password }) => {
  const nick = cleanNick(nickname), c = String(contact || '').trim();
  if (!nick) return fail('Нікнейм має містити від 2 до 12 символів: літери, цифри, пробіл, підкреслення або дефіс.');
  if (!password || password.length < 6) return fail('Пароль має містити щонайменше 6 символів.');
  const t = c ? idType(c) : 'nick';
  if (t === 'phone') return phoneStart(nick, c, password);
  const email = t === 'email' ? c.toLowerCase() : nickEmail(nick);
  try {
    pendingNick = nick;
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await ensureProfile(cred.user);
    const r = await claimNickname(cred.user.uid, nick);
    if (!r.ok) { await set(ref(db, 'users/' + cred.user.uid), null).catch(() => {}); await deleteUser(cred.user).catch(() => {}); return r; }
    return ok('Акаунт створено. Вам нараховано 50 алмазів.');
  } catch (e) { return fail(e.code === 'auth/email-already-in-use' && t === 'nick' ? 'Цей нікнейм уже зайнятий.' : errMsg(e)); }
  finally { pendingNick = ''; }
};
async function phoneStart(nick, phone, password) {
  const ph = normPhone(phone);
  if (!ph) return fail('Некоректний номер телефону. Приклад: +380501234567.');
  try {
    if (!verifier) verifier = new RecaptchaVerifier(auth, 'recaptcha-container', { size: 'invisible' });
    confirmation = await signInWithPhoneNumber(auth, ph, verifier);
    pending = { nick, ph, password };
    return ok('Код надіслано на номер ' + ph + '. Введіть код із SMS.', { needCode: true });
  } catch (e) { resetVerifier(); return fail(errMsg(e)); }
}
C.phoneConfirm = async code => {
  if (!confirmation || !pending) return fail('Спочатку запросіть код: натисніть «Зареєструватися».');
  try {
    pendingNick = pending.nick;
    const u = (await confirmation.confirm(String(code || '').trim())).user;
    await ensureProfile(u);
    try { await linkWithCredential(u, EmailAuthProvider.credential(phoneEmail(pending.ph), pending.password)); }
    catch (e) { if (!/already|credential/.test(e.code || '')) throw e; }
    const has = (await get(ref(db, 'users/' + u.uid + '/nickname'))).val();
    if (!has) { const r = await claimNickname(u.uid, pending.nick); if (!r.ok) return r; }
    confirmation = null; pending = null; resetVerifier();
    return ok('Телефон підтверджено. Акаунт готовий.');
  } catch (e) { return fail(errMsg(e)); }
  finally { pendingNick = ''; }
};
C.signInGoogle = async () => {
  const provider = new GoogleAuthProvider();
  try { await signInWithPopup(auth, provider); return ok('Вхід через Google виконано.'); }
  catch (e) {
    if (['auth/popup-blocked', 'auth/cancelled-popup-request', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) {
      C.say('Вікно входу заблоковано, переходимо на сторінку Google.');
      try { await signInWithRedirect(auth, provider); return { ok: true, message: 'Перенаправлення на Google…' }; } catch (e2) { return fail(errMsg(e2)); }
    }
    return fail(errMsg(e));
  }
};
// ---------- вхід через Google та відновлення пароля (результат без озвучення: каже сторінка через ClubCore.say) ----------
const G4 = {
  uk: { googleOk: 'Вхід через Google виконано.', googleRedirect: 'Вікно входу заблоковано, переходимо на сторінку Google.', googleClosed: 'Вікно входу Google закрито.', googleExists: 'Акаунт із цією поштою вже існує з іншим способом входу.', googleFail: 'Не вдалося увійти через Google. Спробуйте ще раз.',
    network: 'Немає звʼязку з мережею.', tooMany: 'Забагато спроб. Зачекайте і спробуйте знову.', resetEmpty: 'Вкажіть електронну пошту.', invalidEmail: 'Некоректна електронна пошта.',
    resetSent: 'Якщо акаунт із такою поштою існує, автоматичне посилання для відновлення пароля вже надіслано. Перевірте також папку «Спам».', resetFail: 'Не вдалося надіслати лист. Спробуйте пізніше.' },
  en: { googleOk: 'Signed in with Google.', googleRedirect: 'The sign-in window was blocked, redirecting to the Google page.', googleClosed: 'The Google sign-in window was closed.', googleExists: 'An account with this email already exists with a different sign-in method.', googleFail: 'Could not sign in with Google. Please try again.',
    network: 'No network connection.', tooMany: 'Too many attempts. Please wait and try again.', resetEmpty: 'Enter your email address.', invalidEmail: 'Invalid email address.',
    resetSent: 'If an account with this email exists, an automatic password reset link has already been sent. Please also check your Spam folder.', resetFail: 'Could not send the email. Please try again later.' },
  ru: { googleOk: 'Вход через Google выполнен.', googleRedirect: 'Окно входа заблокировано, переходим на страницу Google.', googleClosed: 'Окно входа Google закрыто.', googleExists: 'Аккаунт с этой почтой уже существует с другим способом входа.', googleFail: 'Не удалось войти через Google. Попробуйте ещё раз.',
    network: 'Нет связи с сетью.', tooMany: 'Слишком много попыток. Подождите и попробуйте снова.', resetEmpty: 'Укажите адрес электронной почты.', invalidEmail: 'Некорректный адрес электронной почты.',
    resetSent: 'Если аккаунт с такой почтой существует, автоматическая ссылка для восстановления пароля уже отправлена. Проверьте также папку «Спам».', resetFail: 'Не удалось отправить письмо. Попробуйте позже.' },
  de: { googleOk: 'Mit Google angemeldet.', googleRedirect: 'Das Anmeldefenster wurde blockiert, Weiterleitung zur Google-Seite.', googleClosed: 'Das Google-Anmeldefenster wurde geschlossen.', googleExists: 'Ein Konto mit dieser E-Mail existiert bereits mit einer anderen Anmeldemethode.', googleFail: 'Anmeldung mit Google fehlgeschlagen. Bitte erneut versuchen.',
    network: 'Keine Netzwerkverbindung.', tooMany: 'Zu viele Versuche. Bitte warten und erneut versuchen.', resetEmpty: 'Geben Sie Ihre E-Mail-Adresse ein.', invalidEmail: 'Ungültige E-Mail-Adresse.',
    resetSent: 'Falls ein Konto mit dieser E-Mail existiert, wurde der automatische Link zum Zurücksetzen des Passworts bereits gesendet. Prüfen Sie auch den Spam-Ordner.', resetFail: 'Die E-Mail konnte nicht gesendet werden. Bitte später erneut versuchen.' }
};
const gm = k => (G4[C.getLang()] || G4.uk)[k];
const gres = (okFlag, code, extra) => Object.assign({ ok: okFlag, code, message: gm(code) }, extra);
function googleErr(e) {
  const c = (e && e.code) || '';
  if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return gres(false, 'googleClosed');
  if (c === 'auth/network-request-failed') return gres(false, 'network');
  if (c === 'auth/too-many-requests') return gres(false, 'tooMany');
  if (c === 'auth/account-exists-with-different-credential') return gres(false, 'googleExists');
  return gres(false, 'googleFail');
}
// Початковий нікнейм із displayName (унікальність через nicknames/{hex}); якщо зайнятий, додається двозначне число.
async function applyGoogleNick(user) {
  if (!user || !user.providerData.some(p => p.providerId === 'google.com')) return;
  if ((await get(ref(db, 'users/' + user.uid + '/nickname'))).val()) return;
  const base = cleanNick(String(user.displayName || '').replace(/[^\p{L}\p{N}_\- ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 12).trim());
  if (!base) return;
  for (let i = 0; i < 6; i++) {
    const cand = i === 0 ? base : cleanNick(base.slice(0, 10).trim() + (10 + Math.floor(Math.random() * 90)));
    if (!cand) continue;
    const r = await runTransaction(ref(db, 'nicknames/' + hex(cand.toLowerCase())), cur => (cur && cur !== user.uid) ? undefined : user.uid);
    if (r.committed) { await update(ref(db, 'users/' + user.uid), { nickname: cand }); return; }
  }
}
C.signInWithGoogle = async () => {
  const provider = new GoogleAuthProvider();
  try {
    const cred = await signInWithPopup(auth, provider);
    try { await ensureProfile(cred.user); await applyGoogleNick(cred.user); } catch (e) {}
    return gres(true, 'googleOk');
  } catch (e) {
    if (e && ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) {
      try { await signInWithRedirect(auth, provider); return gres(true, 'googleRedirect', { redirect: true }); } catch (e2) { return googleErr(e2); }
    }
    return googleErr(e);
  }
};
C.resetPassword = async email => {
  const addr = String(email || '').trim();
  if (!addr) return gres(false, 'resetEmpty');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) return gres(false, 'invalidEmail');
  auth.languageCode = C.getLang();
  try { await sendPasswordResetEmail(auth, addr); return gres(true, 'resetSent'); }
  catch (e) {
    const c = (e && e.code) || '';
    if (c === 'auth/user-not-found') return gres(true, 'resetSent');
    if (c === 'auth/invalid-email') return gres(false, 'invalidEmail');
    if (c === 'auth/network-request-failed') return gres(false, 'network');
    if (c === 'auth/too-many-requests') return gres(false, 'tooMany');
    return gres(false, 'resetFail');
  }
};
C.logout = async () => { try { await signOut(auth); return ok('Ви вийшли з акаунта.'); } catch (e) { return fail(errMsg(e)); } };
getRedirectResult(auth).then(r => { if (r && r.user) emit('redirect', gres(true, 'googleOk')); }).catch(e => { emit('redirect', googleErr(e)); });

onAuthStateChanged(auth, async user => {
  C.user = user;
  if (user) {
    try { await ensureProfile(user); await applyGoogleNick(user); } catch (e) { C.say(errMsg(e)); }
    watch(user.uid); ensurePromos();
  } else { if (unwatch) unwatch(); unwatch = null; C.profile = null; }
  emit('auth', user);
});

// ---------- щоденна нагорода (7 днів поспіль) ----------
C.dailyState = p => {
  const d = (p && p.dailyStreak) || { day: 0, last: '' };
  if (d.last === today()) return { done: true, day: d.day };
  return { done: false, day: (d.last === today(-1) && d.day >= 1 && d.day < 7) ? d.day + 1 : 1 };
};
C.claimDaily = async () => {
  if (!auth.currentUser) return fail('Спочатку увійдіть в акаунт.');
  let res = null;
  try {
    await runTransaction(ref(db, 'users/' + auth.currentUser.uid), cur => {
      res = null; if (!cur) return cur;
      const st = C.dailyState(cur); if (st.done) return cur;
      const g = C.DAILY[st.day - 1];
      cur.gems = (cur.gems || 0) + g; cur.dailyStreak = { day: st.day, last: today() };
      res = { day: st.day, gems: g }; return cur;
    });
  } catch (e) { return fail(errMsg(e)); }
  return res ? ok(`Щоденна нагорода: день ${res.day}, плюс ${res.gems} алмазів.`, { reward: res }) : fail('Сьогоднішню нагороду вже отримано. Приходьте завтра!');
};

// ---------- промокоди: promos/{code}, максимум 3 на день ----------
C.promoCount = () => { const d = C.profile && C.profile.dailyPromos; return d && d.date === today() ? d.count : 0; };
C.activatePromo = async raw => {
  const uid = auth.currentUser && auth.currentUser.uid;
  if (!uid) return fail('Спочатку увійдіть в акаунт.');
  const code = String(raw || '').trim().toUpperCase().replace(/[.#$\[\]\/\s]/g, '');
  if (!code) return fail('Введіть промокод.');
  let allowed = false;
  try {
    await runTransaction(ref(db, `users/${uid}/dailyPromos`), cur => {
      const d = cur && cur.date === today() ? cur : { date: today(), count: 0 };
      allowed = d.count < C.PROMO_LIMIT; return allowed ? { date: d.date, count: d.count + 1 } : undefined;
    });
    if (!allowed) return fail('Ліміт промокодів на сьогодні (3) вичерпано. Спробуйте завтра.');
    const p = (await get(ref(db, 'promos/' + code))).val();
    if (!p) return fail('Такого промокоду не існує.');
    const mine = ref(db, `users/${uid}/promoUsed/${code}`);
    if (!(await runTransaction(mine, v => v ? undefined : true)).committed) return fail('Ви вже активували цей промокод.');
    const g = await runTransaction(ref(db, 'promos/' + code), v => {
      if (!v) return v; if (v.limit > 0 && (v.used || 0) >= v.limit) return undefined;
      v.used = (v.used || 0) + 1; return v;
    });
    if (!g.committed) { await set(mine, null); return fail('Цей промокод уже вичерпано.'); }
    await C.addGems(p.gems | 0);
    return ok(`Промокод активовано! Плюс ${p.gems | 0} алмазів.`);
  } catch (e) { return fail(errMsg(e)); }
};

// ---------- алмази та статистика для ігор ----------
C.addGems = n => auth.currentUser ? runTransaction(ref(db, `users/${auth.currentUser.uid}/gems`), g => (g || 0) + (n | 0)) : Promise.reject(new Error('no-auth'));
C.spendGems = async n => {
  if (!auth.currentUser || !(n > 0)) return false;
  let done = false;
  await runTransaction(ref(db, `users/${auth.currentUser.uid}/gems`), g => { done = (g || 0) >= n; return done ? g - n : undefined; });
  return done;
};
C.recordGame = result => {
  if (!auth.currentUser) return Promise.resolve();
  return runTransaction(ref(db, 'users/' + auth.currentUser.uid), cur => {
    if (!cur) return cur;
    cur.games = (cur.games || 0) + 1;
    if (result === 'win') { cur.wins = (cur.wins || 0) + 1; cur.streak = (cur.streak || 0) + 1; }
    else { cur.streak = 0; if (result === 'draw') cur.draws = (cur.draws || 0) + 1; else cur.losses = (cur.losses || 0) + 1; }
    return cur;
  });
};

// ---------- мова та переклади (uk, en, ru, de) ----------
const LANGS = ['uk', 'en', 'ru', 'de'], VOICE_LANG = { uk: 'uk-UA', en: 'en-US', ru: 'ru-RU', de: 'de-DE' };
let lang = 'uk';
try { const sv = localStorage.getItem('club_lang'), br = String(navigator.language || 'uk').slice(0, 2); lang = LANGS.includes(sv) ? sv : (LANGS.includes(br) ? br : 'uk'); } catch (e) {}
const DICT = {};
C.getLang = () => lang;
C.setLang = l => { if (!LANGS.includes(l)) return; lang = l; try { localStorage.setItem('club_lang', l); } catch (e) {} emit('lang', l); };
C.addI18n = d => { LANGS.forEach(l => { DICT[l] = Object.assign(DICT[l] || {}, d[l] || {}); }); };
C.raw = k => (DICT[lang] && DICT[lang][k] != null) ? DICT[lang][k] : (DICT.uk ? DICT.uk[k] : undefined);
C.t = (k, ...a) => String(C.raw(k) != null ? C.raw(k) : k).replace(/\{(\d)\}/g, (_, i) => a[i]);
C.applyI18n = (root = document) => { document.documentElement.lang = lang; root.querySelectorAll('[data-k]').forEach(e => { e.textContent = C.t(e.dataset.k); }); };
const RN = {
  uk: ['Двійка', 'Трійка', 'Четвірка', "П'ятірка", 'Шістка', 'Сімка', 'Вісімка', "Дев'ятка", 'Десятка', 'Валет', 'Дама', 'Король', 'Туз'],
  en: ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'],
  ru: ['Двойка', 'Тройка', 'Четвёрка', 'Пятёрка', 'Шестёрка', 'Семёрка', 'Восьмёрка', 'Девятка', 'Десятка', 'Валет', 'Дама', 'Король', 'Туз'],
  de: ['Zwei', 'Drei', 'Vier', 'Fünf', 'Sechs', 'Sieben', 'Acht', 'Neun', 'Zehn', 'Bube', 'Dame', 'König', 'Ass']
};
const SN = { uk: ['черви', 'бубни', 'трефи', 'піки'], en: ['hearts', 'diamonds', 'clubs', 'spades'], ru: ['черви', 'бубны', 'трефы', 'пики'], de: ['Herz', 'Karo', 'Kreuz', 'Pik'] };
const LET = { uk: ['В', 'Д', 'К', 'Т'], en: ['J', 'Q', 'K', 'A'], ru: ['В', 'Д', 'К', 'Т'], de: ['B', 'D', 'K', 'A'] };
C.formatCard = (c, l = lang) => {
  const r = RN[l][c.v - 2], sn = SN[l][['h', 'd', 'c', 's'].indexOf(c.suit)];
  return l === 'en' ? `${r} of ${sn}` : (l === 'de' ? `${sn}-${r}` : `${r} ${sn}`);
};
C.rankLabel = (c, l = lang) => c.v <= 10 ? String(c.v) : LET[l][c.v - 11];

// ---------- кімнати Realtime Database ----------
C.rtdb = { db, ref, get, set, update, onValue, runTransaction };
C.isValidRoomCode = code => /^\d{6}$/.test(String(code || ''));
C.generateRoomCode = async (game = 'durak') => {
  for (let i = 0; i < 25; i++) {
    const code = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
    if (!(await get(ref(db, `rooms/${game}/${code}`))).exists()) return code;
  }
  return String(Date.now()).slice(-6);
};
// Банк ділиться за порядком виходу: ваги N…1, share = floor(pot * вага / сума ваг), залишок округлення — першому.
C.splitPotByFinishOrder = (pot, uids) => {
  const n = uids.length, out = {};
  if (!n) return out;
  const w = uids.map((_, i) => n - i), sum = w.reduce((a, b) => a + b, 0);
  let used = 0;
  uids.forEach((u, i) => { out[u] = Math.floor(pot * w[i] / sum); used += out[u]; });
  out[uids[0]] += pot - used;
  return out;
};

// ---------- гарячі клавіші та блок правил ----------
C.repeat = () => { if (C.lastPhrase) C.say(C.lastPhrase); };
C.registerGameShortcuts = o => {
  const $ = id => document.getElementById(id), panel = $(o.rulesPanelId), rb = $(o.rulesBtnId), cb = $(o.closeRulesBtnId);
  const setOpen = open => {
    if (open) {
      const t = o.getRulesText(), body = panel.querySelector('[data-rules-body]');
      body.innerHTML = '';
      String(Array.isArray(t) ? t.join('\n') : t).split('\n').filter(Boolean).forEach(x => { const p = document.createElement('p'); p.textContent = x; body.appendChild(p); });
    }
    panel.hidden = !open; rb.setAttribute('aria-expanded', String(open));
    if (open) (panel.querySelector('[tabindex="-1"]') || cb).focus(); else rb.focus();
  };
  rb.addEventListener('click', () => setOpen(panel.hidden));
  cb.addEventListener('click', () => setOpen(false));
  $(o.repeatBtnId).addEventListener('click', () => C.repeat());
  $(o.tableBtnId).addEventListener('click', () => C.say(o.getTableSummary()));
  document.addEventListener('keydown', e => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target && e.target.tagName)) return;
    if (e.code === 'Escape' && !panel.hidden) { e.preventDefault(); setOpen(false); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'KeyH') { e.preventDefault(); setOpen(panel.hidden); }
    else if (e.code === 'KeyR') { e.preventDefault(); C.repeat(); }
    else if (e.code === 'KeyT') { e.preventDefault(); C.say(o.getTableSummary()); }
  });
};

applyColor(S.color);
C.auth = auth; C.db = db;
window.ClubCore = C;
