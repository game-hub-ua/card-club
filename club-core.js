// club-core.js — спільний модуль клубу (index.html і games/*.html). Експортує window.ClubCore.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, connectAuthEmulator, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, GoogleAuthProvider,
  signInWithPopup, sendPasswordResetEmail, RecaptchaVerifier, signInWithPhoneNumber, EmailAuthProvider, linkWithCredential, deleteUser
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getDatabase, connectDatabaseEmulator, ref, get, set, update, onValue, runTransaction, onDisconnect, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
import { DAILY_V2, DAILY_SPARK, WITCH_SPARK_SOLO, WITCH_CLUB_RELEASE } from './witch-release-config.mjs?v=020A8';
import {applyDaily,drawDaily} from './witch-spark/club-daily.mjs';
import {clubTotalGames,recordClubOutcome} from './witch-spark/club-stats.mjs?v=019G';
import {makeOnlineClient} from './witch-spark/online-client.mjs?v=020A5';
import {planAction} from './witch-spark/profile-actions.mjs?v=020A5';
import { GAME_REGISTRY, gameSupports, distributeStakePot, splitPotByFinishOrder, collectStakeResults, getStakeConfig, isValidStake, getQuickStakes, isValidRoundStake, getPaidActionCost } from './game-registry.mjs?v=020A8';
import { recoverLegacyBatch, refundLegacySolo, legacyPaidConflict, createLegacyRecoveryLoop } from './witch-spark/legacy-recovery.mjs';
import { createPaidActions } from './core/paid-actions.mjs';
import { randomInt } from './witch-spark/random.mjs';
import { witchClubEnabled, legacyWitchCallAllowed, legacyWitchRoomRequest } from './witch-spark/release-policy.mjs';

const isLocal = ['localhost', '127.0.0.1', '[::1]', 'localhost.'].includes(location.hostname);
if (isLocal) {
  const notice = document.createElement('div');
  notice.setAttribute('role', 'note');
  notice.lang = 'ru';
  notice.style.cssText = 'background:#ffdf00;color:#111;border-bottom:3px solid #111;padding:0.65rem 1rem;text-align:center;font:800 1.125rem/1.4 system-ui,sans-serif;overflow-wrap:anywhere';
  const label = document.createElement('span');
  label.lang = 'en';
  label.textContent = 'LOCAL DEV';
  notice.append(label, ' — Тестовое окружение');
  document.body.prepend(notice);
}

const firebaseConfig = isLocal ? {
  apiKey: 'demo-game-club',
  authDomain: 'demo-game-club.firebaseapp.com',
  projectId: 'demo-game-club',
  databaseURL: 'http://127.0.0.1:9000?ns=demo-game-club-default-rtdb'
} : {
  apiKey: "AIzaSyCiZ5a69IJl7x-joISiPQhHT2ugalF4tE0",
  authDomain: "card-club-81276.firebaseapp.com",
  databaseURL: "https://card-club-81276-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "card-club-81276",
  storageBucket: "card-club-81276.firebasestorage.app",
  messagingSenderId: "514061453361",
  appId: "1:514061453361:web:7dd61e2036580e197fed10"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
if (isLocal) connectAuthEmulator(auth, 'http://127.0.0.1:9099');
const db = getDatabase(app);
if (isLocal) connectDatabaseEmulator(db, '127.0.0.1', 9000);
auth.languageCode = 'uk';

const C = { user: null, profile: null, DAILY: DAILY_V2 ? [10,15,20,25,30,40,50,60,75,150] : [5,10,10,15,20,30,50], PROMO_LIMIT: 3 };
C.games = GAME_REGISTRY;
C.getStakeConfig = getStakeConfig;
C.isValidStake = isValidStake;
C.getQuickStakes = getQuickStakes;
C.getPaidActionCost = getPaidActionCost;
C.totalGames = clubTotalGames;
C.dailyV2 = DAILY_V2;
C.witchServiceEnabled = WITCH_SPARK_SOLO;
C.witchOnlineEnabled = WITCH_SPARK_SOLO;
// Local preview stays opt-in. Public activation requires the reviewed release switch.
C.witchClubPreviewEnabled = witchClubEnabled({local:isLocal,service:WITCH_SPARK_SOLO,release:WITCH_CLUB_RELEASE,search:location.search});
const witchOnline = makeOnlineClient({db,ref,get,set,runTransaction,auth,connected:()=>dailyConnected,now:()=>Date.now()+(dailyServerOffset||0)});
C.witchShopCall = async (name,data) => {
  if(!WITCH_SPARK_SOLO || !dailyConnected) throw Error('Witch service unavailable');
  const uid=auth.currentUser?.uid;if(!uid)throw Error('Login required');
  if(!legacyWitchCallAllowed(C.witchClubPreviewEnabled,name,data))throw Error('Legacy Witch operation disabled in common financial mode');
  if(name==='witchRoomAction')return witchOnline(legacyWitchRoomRequest(C.witchClubPreviewEnabled,data));
  const plan=planAction(name,data),userRef=ref(db,'users/'+uid);
  const valid=p=>p&&Number.isSafeInteger(p.gems)&&p.gems>=0;
  if(plan.read){const p=(await get(userRef)).val();if(auth.currentUser?.uid!==uid||!valid(p))throw Error('Profile required');return plan.finish(p);}
  const initial=(await get(userRef)).val();if(!valid(initial))throw Error('Profile required');
  const tx=await runTransaction(userRef,p=>{
    if(auth.currentUser?.uid!==uid)return;
    if(p===null)return null;
    if(!valid(p))return name==='witchBotReward'?p:undefined;
    if(name==='witchBotReward' && p.gameResults?.witch?.['g_'+hex(data.matchId)] &&
      !Object.hasOwn(p.witchRewardReceipts||{},data.matchId)) throw Error('Witch reward receipt conflict');
    const next=plan.change(p);
    return name==='witchBotReward'?(next??p):next;
  },{applyLocally:false});
  if(auth.currentUser?.uid!==uid)throw Error('Account changed');
  const p=tx.snapshot.val();if(!valid(p))throw Error('Profile required');
  return plan.finish(p,tx.committed);
};
let witchRecoverBusy=false;
const witchLegacyRecovery=createLegacyRecoveryLoop({
 currentUid:()=>auth.currentUser?.uid,connected:()=>dailyConnected,
 readProfile:async uid=>(await get(ref(db,'users/'+uid))).val(),
 runBatch:({uid,profile,cursor,isCurrent})=>recoverLegacyBatch({
  uid,profile,cursor,currentUid:()=>isCurrent()?uid:null,connected:isCurrent,online:witchOnline,
  refundSolo:async(account,c)=>{
   if(!isCurrent())throw Error('legacy account changed');
   const tx=await gemProfileTransaction(account,p=>isCurrent()?(p===null?null:refundLegacySolo(p,c)):undefined);
   if(!tx.committed||tx.snapshot.val()?.witchPurchaseReceipts?.[c.id]?.status!=='refunded')throw Error('legacy receipt pending');
   return {result:'refunded'};
  }}),
 onAmbiguous:n=>console.warn('Historical Witch receipts require review',n),
 onError:e=>console.warn('Historical Witch recovery pending',e?.message)
});
async function recoverWitchReceipts(){
 const uid=auth.currentUser?.uid;
 if(witchRecoverBusy||!uid||!dailyConnected||C.witchClubPreviewEnabled)return;
 const pending=Object.values(C.profile?.witchSparkRounds||{}).filter(r=>r&&!r.acked&&r.code&&r.round);
 const tools=Object.entries(C.profile?.witchSparkTools||{}).filter(([,r])=>r?.status==='paid');
 if(!pending.length&&!tools.length)return;
 witchRecoverBusy=true;
 try{
  for(const r of pending){if(auth.currentUser?.uid!==uid)break;try{await witchOnline({code:r.code,roundId:r.round,action:'sync'});}catch(e){console.warn('Witch receipt pending',e.message);}}
  for(const [id,r] of tools){if(auth.currentUser?.uid!==uid)break;try{await witchOnline({code:r.code,roundId:r.round,tool:r.tool,gid:r.gid,id,action:'tool'});}catch(e){console.warn('Witch tool pending',e.message);}}
 }
 finally{witchRecoverBusy=false;}
}
setInterval(()=>{if(!C.witchClubPreviewEnabled)recoverWitchReceipts();},12000);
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
const LI = { uk: 0, en: 1, ru: 2, de: 3 };
const CM = {
  smsOff: ['Вхід за телефоном зараз недоступний: у консолі Firebase не увімкнено SMS-провайдера. Скористайтеся нікнеймом, поштою або Google.', 'Phone sign-in is unavailable right now: the SMS provider is not enabled in the Firebase console. Use a nickname, email or Google.', 'Вход по телефону сейчас недоступен: в консоли Firebase не включён SMS-провайдер. Воспользуйтесь никнеймом, почтой или Google.', 'Die Anmeldung per Telefon ist derzeit nicht verfügbar: In der Firebase-Konsole ist kein SMS-Anbieter aktiviert. Nutzen Sie Spitzname, E-Mail oder Google.'],
  eInUse: ['Такий акаунт уже існує.', 'This account already exists.', 'Такой аккаунт уже существует.', 'Dieses Konto existiert bereits.'],
  eBadCred: ['Невірний логін або пароль.', 'Wrong login or password.', 'Неверный логин или пароль.', 'Falscher Login oder falsches Passwort.'],
  eWeakPw: ['Пароль занадто простий: потрібно щонайменше 6 символів.', 'The password is too weak: at least 6 characters are required.', 'Пароль слишком простой: нужно не менее 6 символов.', 'Das Passwort ist zu schwach: mindestens 6 Zeichen erforderlich.'],
  eEmail: ['Некоректна електронна пошта.', 'Invalid email address.', 'Некорректный адрес электронной почты.', 'Ungültige E-Mail-Adresse.'],
  eMany: ['Забагато спроб. Зачекайте і спробуйте знову.', 'Too many attempts. Please wait and try again.', 'Слишком много попыток. Подождите и попробуйте снова.', 'Zu viele Versuche. Bitte warten und erneut versuchen.'],
  eNet: ['Немає звʼязку з мережею.', 'No network connection.', 'Нет связи с сетью.', 'Keine Netzwerkverbindung.'],
  ePopup: ['Вікно входу Google закрито.', 'The Google sign-in window was closed.', 'Окно входа Google закрыто.', 'Das Google-Anmeldefenster wurde geschlossen.'],
  ePhone: ['Некоректний номер телефону.', 'Invalid phone number.', 'Некорректный номер телефона.', 'Ungültige Telefonnummer.'],
  eCode: ['Невірний код із SMS.', 'Wrong SMS code.', 'Неверный код из SMS.', 'Falscher SMS-Code.'],
  eExpired: ['Код із SMS прострочений. Запросіть новий.', 'The SMS code has expired. Request a new one.', 'Код из SMS просрочен. Запросите новый.', 'Der SMS-Code ist abgelaufen. Fordern Sie einen neuen an.'],
  eExists: ['Акаунт із цією поштою вже існує з іншим способом входу.', 'An account with this email already exists with a different sign-in method.', 'Аккаунт с этой почтой уже существует с другим способом входа.', 'Ein Konto mit dieser E-Mail existiert bereits mit einer anderen Anmeldemethode.'],
  ePerm: ['Немає доступу до бази. Перевірте правила Realtime Database.', 'No access to the database. Check the Realtime Database rules.', 'Нет доступа к базе. Проверьте правила Realtime Database.', 'Kein Zugriff auf die Datenbank. Prüfen Sie die Realtime-Database-Regeln.'],
  eGeneric: ['Помилка: {0}', 'Error: {0}', 'Ошибка: {0}', 'Fehler: {0}'],
  loginEmpty: ['Введіть логін і пароль.', 'Enter your login and password.', 'Введите логин и пароль.', 'Geben Sie Login und Passwort ein.'],
  nickRule: ['Нікнейм має містити від 2 до 12 символів: літери, цифри, пробіл, підкреслення або дефіс.', 'The nickname must be 2 to 12 characters: letters, digits, space, underscore or hyphen.', 'Никнейм должен содержать от 2 до 12 символов: буквы, цифры, пробел, подчёркивание или дефис.', 'Der Spitzname muss 2 bis 12 Zeichen haben: Buchstaben, Ziffern, Leerzeichen, Unterstrich oder Bindestrich.'],
  nickTaken: ['Цей нікнейм уже зайнятий.', 'This nickname is already taken.', 'Этот никнейм уже занят.', 'Dieser Spitzname ist bereits vergeben.'],
  nickSaved: ['Нікнейм збережено: {0}', 'Nickname saved: {0}', 'Никнейм сохранён: {0}', 'Spitzname gespeichert: {0}'],
  needLogin: ['Спочатку увійдіть в акаунт.', 'Sign in first.', 'Сначала войдите в аккаунт.', 'Melden Sie sich zuerst an.'],
  pwShort: ['Пароль має містити щонайменше 6 символів.', 'The password must have at least 6 characters.', 'Пароль должен содержать не менее 6 символов.', 'Das Passwort muss mindestens 6 Zeichen haben.'],
  phoneBad: ['Некоректний номер телефону. Приклад: +380501234567.', 'Invalid phone number. Example: +380501234567.', 'Некорректный номер телефона. Пример: +380501234567.', 'Ungültige Telefonnummer. Beispiel: +380501234567.'],
  codeSent: ['Код надіслано на номер {0}. Введіть код із SMS.', 'The code was sent to {0}. Enter the code from the SMS.', 'Код отправлен на номер {0}. Введите код из SMS.', 'Der Code wurde an {0} gesendet. Geben Sie den Code aus der SMS ein.'],
  needReq: ['Спочатку запросіть код: натисніть «Зареєструватися».', 'Request a code first: press “Register”.', 'Сначала запросите код: нажмите «Зарегистрироваться».', 'Fordern Sie zuerst einen Code an: Drücken Sie «Registrieren».'],
  phoneOk: ['Телефон підтверджено. Акаунт готовий.', 'Phone confirmed. Your account is ready.', 'Телефон подтверждён. Аккаунт готов.', 'Telefon bestätigt. Ihr Konto ist bereit.'],
  loginOk: ['Вхід виконано.', 'Signed in.', 'Вход выполнен.', 'Angemeldet.'],
  regOk: ['Акаунт створено. Вам нараховано 50 алмазів.', 'Account created. You received 50 diamonds.', 'Аккаунт создан. Вам начислено 50 алмазов.', 'Konto erstellt. Sie haben 50 Diamanten erhalten.'],
  logoutOk: ['Ви вийшли з акаунта.', 'You signed out.', 'Вы вышли из аккаунта.', 'Sie haben sich abgemeldet.'],
  dailyOk: ['Щоденна нагорода: день {0}, плюс {1} алмазів.', 'Daily reward: day {0}, plus {1} diamonds.', 'Ежедневная награда: день {0}, плюс {1} алмазов.', 'Tägliche Belohnung: Tag {0}, plus {1} Diamanten.'],
  dailyDone: ['Сьогоднішню нагороду вже отримано. Приходьте завтра!', 'Today’s reward has already been claimed. Come back tomorrow!', 'Сегодняшняя награда уже получена. Приходите завтра!', 'Die heutige Belohnung wurde schon abgeholt. Kommen Sie morgen wieder!'],
  promoEmpty: ['Введіть промокод.', 'Enter a promo code.', 'Введите промокод.', 'Geben Sie einen Promocode ein.'],
  promoLimit: ['Ліміт невдалих спроб на сьогодні вичерпано. Спробуйте завтра.', 'Today’s limit for failed attempts has been reached. Try again tomorrow.', 'Лимит неудачных попыток на сегодня исчерпан. Попробуйте завтра.', 'Das Tageslimit für Fehlversuche ist erreicht. Versuchen Sie es morgen.'],
  promoNone: ['Такого промокоду не існує.', 'This promo code does not exist.', 'Такого промокода не существует.', 'Diesen Promocode gibt es nicht.'],
  promoUsed: ['Ви вже активували цей промокод.', 'You have already activated this promo code.', 'Вы уже активировали этот промокод.', 'Sie haben diesen Promocode bereits aktiviert.'],
  promoOver: ['Цей промокод уже вичерпано.', 'This promo code has run out.', 'Этот промокод уже исчерпан.', 'Dieser Promocode ist aufgebraucht.'],
  promoOk: ['Промокод активовано! Плюс {0} алмазів.', 'Promo code activated! Plus {0} diamonds.', 'Промокод активирован! Плюс {0} алмазов.', 'Promocode aktiviert! Plus {0} Diamanten.'],
  promoPending: ['Триває активація коду {0}. Повторіть цей код або зачекайте.', 'Code {0} is being processed. Enter it again or wait.', 'Идёт активация кода {0}. Повторите этот код или подождите.', 'Code {0} wird verarbeitet. Geben Sie ihn erneut ein oder warten Sie.'],
  promoError: ['Не вдалося перевірити або завершити активацію. Спробуйте ще раз.', 'Could not check or complete the activation. Try again.', 'Не удалось проверить или завершить активацию. Попробуйте ещё раз.', 'Die Aktivierung konnte nicht geprüft oder abgeschlossen werden. Versuchen Sie es erneut.'],
  promoRecovered: ['Активацію коду {0} завершено. Плюс {1} алмазів.', 'Activation of code {0} completed. Plus {1} diamonds.', 'Активация кода {0} завершена. Плюс {1} алмазов.', 'Code {0} wurde aktiviert. Plus {1} Diamanten.'],
  stakeRefunded: ['Ставку повернено. Плюс {0} алмазів.', 'Stake refunded. Plus {0} diamonds.', 'Ставка возвращена. Плюс {0} алмазов.', 'Einsatz zurückerstattet. Plus {0} Diamanten.'],
  stakeWon: ['Виграш нараховано. Плюс {0} алмазів.', 'Winnings credited. Plus {0} diamonds.', 'Выигрыш начислен. Плюс {0} алмазов.', 'Gewinn gutgeschrieben. Plus {0} Diamanten.'],
  stakeLost: ['Ставку програно.', 'Bet lost.', 'Ставка проиграна.', 'Einsatz verloren.'],
  stakeHostTimeout: ['Гру скасовано: ведучий відсутній щонайменше 5 хвилин.', 'Game cancelled: the host has been disconnected for at least 5 minutes.', 'Игра отменена: ведущий отсутствует не менее 5 минут.', 'Partie abgebrochen: Der Gastgeber ist seit mindestens 5 Minuten getrennt.'],
  stakeCancelled: ['Гру скасовано.', 'The game was cancelled.', 'Игра отменена.', 'Die Partie wurde abgebrochen.'],
  stakeLeave: ['Вийти й скасувати гру?', 'Leave and cancel the game?', 'Выйти и отменить игру?', 'Partie verlassen und abbrechen?'],
  vM: ['Чоловічий голос диктора.', 'Male narrator voice.', 'Мужской голос диктора.', 'Männliche Sprecherstimme.'],
  vF: ['Жіночий голос диктора.', 'Female narrator voice.', 'Женский голос диктора.', 'Weibliche Sprecherstimme.'],
  vTest: ['Це перевірка голосу диктора.', 'This is a narrator voice test.', 'Это проверка голоса диктора.', 'Das ist ein Test der Sprecherstimme.']
};
const T = (k, ...a) => { const r = CM[k]; return r ? r[LI[C.getLang()] || 0].replace(/\{(\d)\}/g, (_, i) => a[i]) : String(k); };
const SMS_OFF = ['auth/operation-not-allowed', 'auth/billing-not-enabled', 'auth/missing-client-identifier', 'auth/invalid-app-credential', 'auth/captcha-check-failed', 'auth/app-not-authorized'];
function errMsg(e) {
  const c = (e && e.code) || '';
  if (SMS_OFF.includes(c)) return T('smsOff');
  const m = {
    'auth/email-already-in-use': 'eInUse', 'auth/invalid-credential': 'eBadCred', 'auth/wrong-password': 'eBadCred', 'auth/user-not-found': 'eBadCred',
    'auth/invalid-login-credentials': 'eBadCred', 'auth/weak-password': 'eWeakPw', 'auth/invalid-email': 'eEmail', 'auth/too-many-requests': 'eMany',
    'auth/network-request-failed': 'eNet', 'auth/popup-closed-by-user': 'ePopup', 'auth/invalid-phone-number': 'ePhone', 'auth/invalid-verification-code': 'eCode',
    'auth/code-expired': 'eExpired', 'auth/account-exists-with-different-credential': 'eExists'
  };
  if (m[c]) return T(m[c]);
  return String(e && e.message).includes('PERMISSION_DENIED') || c === 'PERMISSION_DENIED' ? T('ePerm') : T('eGeneric', c || (e && e.message) || '?');
}
// Повідомлення: рядок або масив [ключ, ...параметри] (локалізується на uk, en, ru, de).
const ok = (m, extra) => { const message = Array.isArray(m) ? T(...m) : m; C.say(message); return Object.assign({ ok: true, message, code: Array.isArray(m) ? m[0] : '' }, extra); };
const fail = m => { const message = Array.isArray(m) ? T(...m) : m; C.say(message); return { ok: false, message, code: Array.isArray(m) ? m[0] : '' }; };

// ---------- спільні налаштування, колір столу, диктор ----------
const validVoice = v => ['f', 'm', 'off'].includes(v);
let S = { voice: 'f', voicePreferenceConfirmed: false, color: '', theme: 'system', vol: 80, sfx: true, music: true, musicVol: 60 };
function readLocalSettings() {
  try { return JSON.parse(localStorage.getItem('club_settings')); } catch (e) { return null; }
}
Object.assign(S, readLocalSettings());
const voiceSettings = st => ({
  voice: validVoice(st?.voice) ? st.voice : 'f',
  voicePreferenceConfirmed: validVoice(st?.voice) && st.voicePreferenceConfirmed === true
});
let guestVoice = voiceSettings(S), settingsUid;
function cacheSettings(guestChoice = false) {
  // Keep the guest preference across account switches. Firebase supplies account preferences.
  if (!guestChoice) guestVoice = voiceSettings(readLocalSettings() ?? guestVoice);
  try {
    localStorage.setItem('club_settings', JSON.stringify({ ...S, ...guestVoice }));
    if (settingsUid) localStorage.setItem('club_settings_' + settingsUid, JSON.stringify(S));
  } catch (e) {}
}
function saveSettings(changes = { color: S.color, theme: S.theme, vol: S.vol, sfx: S.sfx, music: S.music, musicVol: S.musicVol }) {
  cacheSettings(settingsUid === null && 'voice' in changes);
  if (C.voiceSettingsReady() && settingsUid) update(ref(db, 'users/' + settingsUid + '/settings'), changes).catch(e => C.say(errMsg(e)));
}
function applyColor(hexColor) {
  const root = document.documentElement.style, valid = /^#[0-9a-f]{6}$/i.test(hexColor || '');
  if (valid) root.setProperty('--table-felt', hexColor); else root.removeProperty('--table-felt');
}
C.COLORS = [['Зелений', '#064e3b'], ['Синій', '#0c4a6e'], ['Бордовий', '#7f1d1d'], ['Фіолетовий', '#4c1d95'], ['Сірий', '#1f2937'], ['Коричневий', '#78350f']];
C.settings = () => Object.assign({}, S);
C.voiceSettingsReady = () => settingsUid === (auth.currentUser?.uid ?? null);
C.canSpeak = () => C.voiceSettingsReady() && S.voicePreferenceConfirmed === true && S.voice !== 'off' && 'speechSynthesis' in window;
C.setVoice = v => {
  if (!C.voiceSettingsReady() || !validVoice(v)) return false;
  const preference = { voice: v, voicePreferenceConfirmed: true };
  Object.assign(S, preference);
  if (settingsUid === null) guestVoice = preference;
  if (v === 'off') stopSpeech();
  saveSettings(preference);
  emit('voice', preference);
  if (v !== 'off') C.say(T(v === 'm' ? 'vM' : 'vF'));
  return true;
};
C.setTableColor = c => { S.color = c || ''; applyColor(S.color); saveSettings(); };
C.setSetting = (k, v) => {
  if (k === 'vol' || k === 'musicVol') S[k] = Math.max(0, Math.min(100, Math.round(+v) || 0));
  else if (k === 'sfx' || k === 'music') S[k] = !!v; else return false;
  saveSettings(); return true;
};
// Інформація про голос, який реально буде використано (із доступних голосів speechSynthesis), і перевірка голосу.
C.voiceInfo = () => {
  if (!('speechSynthesis' in window)) return { supported: false, count: 0, name: '' };
  const all = speechSynthesis.getVoices(), p = pickVoice(S.voice === 'm' ? 'm' : 'f');
  return { supported: true, total: all.length, count: all.filter(v => v.lang.toLowerCase().startsWith(C.getLang())).length, name: p.v ? p.v.name : '', shifted: p.shift };
};
C.testVoice = () => { if (!C.canSpeak()) return false; C.say(T('vTest')); return true; };

let narrationVersion = 0;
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
function vNext(version) {
  if (version !== narrationVersion || !C.canSpeak()) return;
  const entry = vQ.shift(); if (!entry) { vBusy = false; return; }
  const t=typeof entry==='string'?entry:entry.text, opts=typeof entry==='string'?{}:entry.options||{};
  vBusy = true;
  try {
    const g = S.voice === 'm' ? 'm' : 'f', p = pickVoice(g), u = new SpeechSynthesisUtterance(t);
    u.lang = VOICE_LANG[C.getLang()]; u.rate = 1.05; u.volume = Math.max(0, Math.min(1, (S.vol == null ? 80 : S.vol) / 100));
    if (p.v && (!opts.strictLang || p.v.lang.toLowerCase().startsWith(C.getLang()))) { u.voice = p.v; u.lang = p.v.lang; }
    if (p.shift) u.pitch = g === 'f' ? 1.25 : 0.7;
    if(opts.voiceURI){const voice=speechSynthesis.getVoices().find(v=>v.voiceURI===opts.voiceURI&&v.lang.toLowerCase().startsWith(C.getLang()));if(voice){u.voice=voice;u.lang=voice.lang;u.pitch=1;}}
    if(Number.isFinite(opts.rate))u.rate=Math.max(.5,Math.min(2,opts.rate));
    if(Number.isFinite(opts.volume))u.volume=Math.max(0,Math.min(1,opts.volume/100));
    u.onend = u.onerror = () => vNext(version); speechSynthesis.speak(u);
  } catch (e) { vBusy = false; }
}
// Повідомлення читається скрінрідером через aria-live="polite" із паузою 400 мс, а диктор (TTS) починає ще пізніше.
C.say = (t, queued, greeting = false, options = {}) => {
  if (!t) return;
  if (!queued) C.lastPhrase = t;
  const el = ensureLive();
  if (!queued && options.live!==false) { el.textContent = ''; clearTimeout(srT); srT = setTimeout(() => { el.textContent = t; }, 400); }
  if (!C.canSpeak()) return;
  if (options.replace || (!queued && Date.now() > greetUntil)) stopSpeech();
  if (greeting) greetUntil = Date.now() + 9000;
  vQ.push({text:t,options});
  if (!vBusy) {
    vBusy = true;
    const version = narrationVersion;
    setTimeout(() => vNext(version), 900);
  }
};
// При зміні мови не читаємо стару чергу новим голосом.
function stopSpeech() {
  narrationVersion++;
  vQ = []; vBusy = false; greetUntil = 0;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
C.clearNarration = () => {
  clearTimeout(srT);
  stopSpeech();
};
const GREET = { uk: 'Раді вас вітати у грі {0}! Хочу побажати удачі!', en: 'Welcome to the game {0}! Good luck!', ru: 'Рады приветствовать вас в игре {0}! Желаю удачи!', de: 'Willkommen im Spiel {0}! Viel Glück!' };
C.greet = game => C.say(GREET[C.getLang()].replace('{0}', game), false, true);

// ---------- профіль у Realtime Database: users/{uid} ----------
let pendingNick = '', unwatch = null, unwatchPromoConnection = null;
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
      dailyStreak: { day: 0, last: '' }, dailyPromos: { date: '', count: 0 }, settings: { ...voiceSettings(), color: S.color, theme: S.theme }
    };
  });
  if (guest > 0) { try { localStorage.setItem('club_guest_done', '1'); } catch (e) {} }
}
function watch(uid) {
  if (unwatch) unwatch();
  unwatch = onValue(ref(db, 'users/' + uid), s => {
    if (auth.currentUser?.uid !== uid) return;
    C.profile = s.val();
    const st = C.profile && C.profile.settings;
    const wasSpeaking = C.canSpeak();
    settingsUid = C.profile ? uid : undefined;
    Object.assign(S, voiceSettings(st));
    if (wasSpeaking && !C.canSpeak()) stopSpeech();
    if (st) {
      if (typeof st.color === 'string') { S.color = st.color; applyColor(S.color); }
      if (typeof st.theme === 'string') S.theme = st.theme;
      ['vol', 'musicVol'].forEach(k => { if (typeof st[k] === 'number') S[k] = st[k]; }); ['sfx', 'music'].forEach(k => { if (typeof st[k] === 'boolean') S[k] = st[k]; });
    }
    cacheSettings();
    syncOwned(); applyTheme();
    syncStakeRefunds(uid, C.profile?.gemOperations);
    syncPaidRecovery(uid, C.profile?.gemOperations);
    emit('profile', C.profile);
    if(C.witchClubPreviewEnabled)witchLegacyRecovery.observe(uid,C.profile);
    else recoverWitchReceipts();
  }, e => C.say(errMsg(e)));
}
async function ensurePromos() {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    if ((await get(ref(db, 'promocodes'))).exists() || (await get(ref(db, 'promos'))).exists()) return;
    await promoTransaction(uid, ref(db, 'promocodes/START100'), code =>
      code === null ? { gems: 100, limit: 0, used: 0 } : undefined);
  } catch (e) {}
}
async function claimNickname(uid, nick) {
  const n = cleanNick(nick);
  if (!n) return fail(['nickRule']);
  let taken = false;
  try {
    const r = await runTransaction(ref(db, 'nicknames/' + hex(n.toLowerCase())), cur => { taken = !!cur && cur !== uid; return taken ? undefined : uid; });
    if (!r.committed) return fail(['nickTaken']);
    await update(ref(db, 'users/' + uid), { nickname: n });
    return ok(['nickSaved', n]);
  } catch (e) { return fail(errMsg(e)); }
}
C.setNickname = nick => auth.currentUser ? claimNickname(auth.currentUser.uid, nick) : Promise.resolve(fail(['needLogin']));

// ---------- авторизація ----------
let verifier = null, confirmation = null, pending = null;
function resetVerifier() { try { if (verifier) verifier.clear(); } catch (e) {} verifier = null; const c = document.getElementById('recaptcha-container'); if (c) c.innerHTML = ''; }

C.login = async (id, password) => {
  const t = idType(id); let email;
  if (!String(id || '').trim() || !password) return fail(['loginEmpty']);
  if (t === 'email') email = id.trim().toLowerCase();
  else if (t === 'phone') { const p = normPhone(id); if (!p) return fail(['ePhone']); email = phoneEmail(p); }
  else { const n = cleanNick(id); if (!n) return fail(['eBadCred']); email = nickEmail(n); }
  try { await signInWithEmailAndPassword(auth, email, password); return ok(['loginOk']); } catch (e) { return fail(errMsg(e)); }
};
C.register = async ({ nickname, contact, password }) => {
  const nick = cleanNick(nickname), c = String(contact || '').trim();
  if (!nick) return fail(['nickRule']);
  if (!password || password.length < 6) return fail(['pwShort']);
  const t = c ? idType(c) : 'nick';
  if (t === 'phone') return phoneStart(nick, c, password);
  const email = t === 'email' ? c.toLowerCase() : nickEmail(nick);
  try {
    pendingNick = nick;
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await ensureProfile(cred.user);
    const r = await claimNickname(cred.user.uid, nick);
    if (!r.ok) { await set(ref(db, 'users/' + cred.user.uid), null).catch(() => {}); await deleteUser(cred.user).catch(() => {}); return r; }
    return ok(['regOk']);
  } catch (e) { return fail(e.code === 'auth/email-already-in-use' && t === 'nick' ? ['nickTaken'] : errMsg(e)); }
  finally { pendingNick = ''; }
};
async function phoneStart(nick, phone, password) {
  const ph = normPhone(phone);
  if (!ph) return fail(['phoneBad']);
  try {
    if (!verifier) verifier = new RecaptchaVerifier(auth, 'recaptcha-container', { size: 'invisible' });
    confirmation = await signInWithPhoneNumber(auth, ph, verifier);
    pending = { nick, ph, password };
    return ok(['codeSent', ph], { needCode: true });
  } catch (e) { resetVerifier(); return fail(errMsg(e)); }
}
C.phoneConfirm = async code => {
  if (!confirmation || !pending) return fail(['needReq']);
  try {
    pendingNick = pending.nick;
    const u = (await confirmation.confirm(String(code || '').trim())).user;
    await ensureProfile(u);
    try { await linkWithCredential(u, EmailAuthProvider.credential(phoneEmail(pending.ph), pending.password)); }
    catch (e) { if (!/already|credential/.test(e.code || '')) throw e; }
    const has = (await get(ref(db, 'users/' + u.uid + '/nickname'))).val();
    if (!has) { const r = await claimNickname(u.uid, pending.nick); if (!r.ok) return r; }
    confirmation = null; pending = null; resetVerifier();
    return ok(['phoneOk']);
  } catch (e) { return fail(errMsg(e)); }
  finally { pendingNick = ''; }
};
// Вхід через Google: лише signInWithPopup (без signInWithRedirect).
C.signInGoogle = async () => {
  try { await signInWithPopup(auth, new GoogleAuthProvider()); return ok(['loginOk']); } catch (e) { return fail(e && e.code === 'auth/popup-blocked' ? gm('googlePopup') : errMsg(e)); }
};
// ---------- вхід через Google та відновлення пароля (результат без озвучення: каже сторінка через ClubCore.say) ----------
const G4 = {
  uk: { googleOk: 'Вхід через Google виконано.', googlePopup: 'Браузер заблокував спливаюче вікно. Дозвольте спливаючі вікна для сайту й спробуйте ще раз.', googleClosed: 'Вікно входу Google закрито.', googleExists: 'Акаунт із цією поштою вже існує з іншим способом входу.', googleFail: 'Не вдалося увійти через Google. Спробуйте ще раз.',
    network: 'Немає звʼязку з мережею.', tooMany: 'Забагато спроб. Зачекайте і спробуйте знову.', resetEmpty: 'Вкажіть електронну пошту.', invalidEmail: 'Некоректна електронна пошта.',
    resetSent: 'Якщо акаунт із такою поштою існує, автоматичне посилання для відновлення пароля вже надіслано. Перевірте також папку «Спам».', resetFail: 'Не вдалося надіслати лист. Спробуйте пізніше.' },
  en: { googleOk: 'Signed in with Google.', googlePopup: 'The browser blocked the pop-up window. Allow pop-ups for this site and try again.', googleClosed: 'The Google sign-in window was closed.', googleExists: 'An account with this email already exists with a different sign-in method.', googleFail: 'Could not sign in with Google. Please try again.',
    network: 'No network connection.', tooMany: 'Too many attempts. Please wait and try again.', resetEmpty: 'Enter your email address.', invalidEmail: 'Invalid email address.',
    resetSent: 'If an account with this email exists, an automatic password reset link has already been sent. Please also check your Spam folder.', resetFail: 'Could not send the email. Please try again later.' },
  ru: { googleOk: 'Вход через Google выполнен.', googlePopup: 'Браузер заблокировал всплывающее окно. Разрешите всплывающие окна для сайта и попробуйте ещё раз.', googleClosed: 'Окно входа Google закрыто.', googleExists: 'Аккаунт с этой почтой уже существует с другим способом входа.', googleFail: 'Не удалось войти через Google. Попробуйте ещё раз.',
    network: 'Нет связи с сетью.', tooMany: 'Слишком много попыток. Подождите и попробуйте снова.', resetEmpty: 'Укажите адрес электронной почты.', invalidEmail: 'Некорректный адрес электронной почты.',
    resetSent: 'Если аккаунт с такой почтой существует, автоматическая ссылка для восстановления пароля уже отправлена. Проверьте также папку «Спам».', resetFail: 'Не удалось отправить письмо. Попробуйте позже.' },
  de: { googleOk: 'Mit Google angemeldet.', googlePopup: 'Der Browser hat das Pop-up-Fenster blockiert. Erlauben Sie Pop-ups für diese Seite und versuchen Sie es erneut.', googleClosed: 'Das Google-Anmeldefenster wurde geschlossen.', googleExists: 'Ein Konto mit dieser E-Mail existiert bereits mit einer anderen Anmeldemethode.', googleFail: 'Anmeldung mit Google fehlgeschlagen. Bitte erneut versuchen.',
    network: 'Keine Netzwerkverbindung.', tooMany: 'Zu viele Versuche. Bitte warten und erneut versuchen.', resetEmpty: 'Geben Sie Ihre E-Mail-Adresse ein.', invalidEmail: 'Ungültige E-Mail-Adresse.',
    resetSent: 'Falls ein Konto mit dieser E-Mail existiert, wurde der automatische Link zum Zurücksetzen des Passworts bereits gesendet. Prüfen Sie auch den Spam-Ordner.', resetFail: 'Die E-Mail konnte nicht gesendet werden. Bitte später erneut versuchen.' }
};
const gm = k => (G4[C.getLang()] || G4.uk)[k];
const gres = (okFlag, code, extra) => Object.assign({ ok: okFlag, code, message: gm(code) }, extra);
function googleErr(e) {
  const c = (e && e.code) || '';
  if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return gres(false, 'googleClosed');
  if (c === 'auth/popup-blocked') return gres(false, 'googlePopup');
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
  try {
    const cred = await signInWithPopup(auth, new GoogleAuthProvider());
    try { await ensureProfile(cred.user); await applyGoogleNick(cred.user); } catch (e) {}
    return gres(true, 'googleOk');
  } catch (e) { return googleErr(e); }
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
C.logout = async () => { try { await signOut(auth); return ok(['logoutOk']); } catch (e) { return fail(errMsg(e)); } };

onAuthStateChanged(auth, async user => {
  if (unwatch) unwatch();
  unwatch = null;
  if (unwatchPromoConnection) unwatchPromoConnection();
  unwatchPromoConnection = null;
  clearStakeRefunds();
  clearPaidRecovery();
  witchLegacyRecovery.reset();
  settingsUid = user ? undefined : null;
  stopSpeech();
  Object.assign(S, user ? voiceSettings() : voiceSettings(readLocalSettings() ?? guestVoice));
  C.profile = null;
  C.user = user; themeAuthChanged(user);
  emit('voice', voiceSettings(S));
  if (user) {
    try { await ensureProfile(user); await applyGoogleNick(user); } catch (e) { C.say(errMsg(e)); }
    if (auth.currentUser?.uid !== user.uid) return;
    watch(user.uid); ensurePromos();
    startPaidRecoverySession(user.uid);
    if(C.witchClubPreviewEnabled)witchLegacyRecovery.wake(user.uid);
    unwatchPromoConnection = onValue(ref(db, '.info/connected'), s => {
      if (s.val()) recoverPromo(user.uid);
    });
  }
  emit('auth', user);
});

// ---------- щоденна нагорода (7 днів поспіль) ----------
let dailyServerOffset = null;
let dailyFunctionsConnected = false;
let dailyConnected = false;
let stakeConnectionEpoch = 0;
onValue(ref(db, '.info/serverTimeOffset'), snap => {
  dailyServerOffset = Number.isFinite(snap.val()) ? snap.val() : null;
});
onValue(ref(db, '.info/connected'), snap => {
  dailyConnected = snap.val() === true;
  if (dailyConnected) {
    stakeConnectionEpoch++;
    const uid = auth.currentUser?.uid;
    if (uid) { retryPaidRecovery(uid); if(C.witchClubPreviewEnabled)witchLegacyRecovery.wake(uid); }
  }
});
const dailyDate = (off = 0) => {
  const now = new Date(Date.now() + (dailyServerOffset ?? 0));
  const base = DAILY_V2 ? new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Kyiv', year:'numeric', month:'2-digit', day:'2-digit'}).format(now) : now.toISOString().slice(0,10);
  const d = new Date(base+'T00:00:00Z'); d.setUTCDate(d.getUTCDate()+off); return d.toISOString().slice(0,10);
};
C.dailyCalendarDate = dailyDate;
const DAILY_ITEM_NAMES = {"194628": "ghostly whispering", "218193": "witch death", "238501": "female ghost crying", "499652": "magic spell in weird language", "689096": "cauldronbubbling byodzta2023", "701358": "witch cackle", "707058": "witch laughtercackle", "715784": "magic whoosh", "741698": "spell witch", "743129": "creepy chanting of muffled wailing women singing", "867756": "giant cathedral bell colossal cinematic impact", "trap": "Пастка відьми", "background-014-card-cats": "Card Cats", "background-015-crazy-kitchen": "Crazy Kitchen", "background-016-funny-farm": "Funny Farm", "background-017-cartoon-city": "Cartoon City", "background-018-space-adventure": "Space Adventure"};
const DAILY_LABELS = {
 uk: ['Преміальний фон або звук (50% / 50%)','Елітна колекційна картка «Відьма»','Преміальний фон','Преміальний звук','Елітна картка: Дама пік','Категорію вже зібрано','Колекційні картки','Дама пік — елітна, кількість: {0}','Поки немає карток'],
 en: ['Premium background or sound (50% / 50%)','Elite Old Maid collectible card','Premium background','Premium sound','Elite Queen of Spades','Category already complete','Collectible cards','Elite Queen of Spades, quantity: {0}','No cards yet'],
 ru: ['Премиальный фон или звук (50% / 50%)','Элитная коллекционная карта «Ведьма»','Премиальный фон','Премиальный звук','Элитная карта: Дама пик','Категория уже собрана','Коллекционные карты','Дама пик — элитная, количество: {0}','Пока нет карт'],
 de: ['Premium-Hintergrund oder Sound (50% / 50%)','Elite-Sammelkarte Schwarzer Peter','Premium-Hintergrund','Premium-Sound','Elite-Pik-Dame','Kategorie bereits vollständig','Sammelkarten','Elite-Pik-Dame, Anzahl: {0}','Noch keine Karten']
};
const dailyText = i => (DAILY_LABELS[C.getLang()] || DAILY_LABELS.uk)[i];
C.dailySpecial = day => !DAILY_V2?'':day===5?dailyText(0):day===7?dailyText(1):'';
C.dailyExtraLabel = extra => {
 if (!extra || extra.kind==='none') return '';
 if(extra.kind==='background'||extra.kind==='sound')return dailyText(extra.kind==='background'?2:3)+': '+(DAILY_ITEM_NAMES[extra.id]||extra.id);
 if(extra.kind==='card')return dailyText(4);
 if(extra.kind==='complete')return dailyText(5)+' — '+dailyText(extra.category==='background'?2:3);
 return '';
};
C.dailyCollection = p => ({
 heading:dailyText(6),
 description:p?.clubCollectibles?.['witch-queen-spades-elite']?.count>0?dailyText(7).replace('{0}',String(p.clubCollectibles['witch-queen-spades-elite'].count)):dailyText(8)
});
C.dailyState = (p, date = dailyDate()) => {
  const d = p?.dailyStreak || {};
  const day = Number.isInteger(d.day) && d.day >= 1 && d.day <= C.DAILY.length ? d.day : 1;
  if (d.last >= date) return { done: true, day };
  const yesterday = new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
  return { done: false, day: d.last === yesterday && day === d.day && day < C.DAILY.length ? day + 1 : 1 };
};
C.claimDaily = async () => {
  const uid = auth.currentUser?.uid;
  if (!uid) return fail(['needLogin']);
  if (!dailyConnected || dailyServerOffset === null) return fail(['eNet']);
  if (DAILY_V2 && DAILY_SPARK) {
    const date=dailyDate(),draw=drawDaily();
    try {
      const userRef=ref(db,'users/'+uid);
      const initial=(await get(userRef)).val();if(!initial)return fail(['eGeneric','profile']);
      const tx=await runTransaction(userRef,p=>{
        if(auth.currentUser?.uid!==uid||dailyDate()!==date)return;
        if(p===null)return null;
        // During UTC/Kyiv migration, do not allow a second legacy claim on the same UTC date.
        if(!p.dailyRewardLast && p.dailyStreak?.last===new Date(Date.now()+(dailyServerOffset??0)).toISOString().slice(0,10))return;
        return applyDaily(p,date,draw);
      },{applyLocally:false});
      if(auth.currentUser?.uid!==uid)return {ok:false,code:'accountChanged'};
      const receipt=tx.snapshot.val()?.dailyRewardLast;
      if(!tx.committed)return fail([T('dailyDone'),receipt?.date===date?C.dailyExtraLabel(receipt.extra):''].filter(Boolean).join(' '));
      if(!receipt||receipt.date!==date)return fail(['eGeneric','receipt']);
      const reward={day:receipt.day,gems:receipt.amount,extra:receipt.extra};
      return ok([T('dailyOk',reward.day,reward.gems),C.dailyExtraLabel(reward.extra)].filter(Boolean).join(' '),{reward});
    } catch(e){return auth.currentUser?.uid===uid?fail(errMsg(e)):{ok:false,code:'accountChanged'};}
  }
  if (DAILY_V2) {
    try {
      const { getFunctions, httpsCallable, connectFunctionsEmulator } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js');
      const f = getFunctions(app, 'us-central1');
      if (isLocal && !dailyFunctionsConnected) { connectFunctionsEmulator(f,'127.0.0.1',5001); dailyFunctionsConnected=true; }
      const {data} = await httpsCallable(f,'claimDailyBonusV2')({});
      if (auth.currentUser?.uid !== uid) return {ok:false,code:'accountChanged'};
      if (!data.awarded) return fail([T('dailyDone'), C.dailyExtraLabel(data.receipt?.extra)].filter(Boolean).join(' '));
      const reward={day:data.day,gems:data.amount,extra:data.extra};
      return ok([T('dailyOk',reward.day,reward.gems),C.dailyExtraLabel(reward.extra)].filter(Boolean).join(' '),{reward});
    } catch(e) { return auth.currentUser?.uid===uid ? fail(errMsg(e)) : {ok:false,code:'accountChanged'}; }
  }
  const date = dailyDate();
  let reward = null, reason = 'dailyDone';
  try {
    const tx = await runTransaction(ref(db, 'users/' + uid), cur => {
      reward = null;
      reason = 'dailyDone';
      if (auth.currentUser?.uid !== uid || dailyDate() !== date) return;
      if (cur === null) return null;
      const st = C.dailyState(cur, date);
      if (st.done) return;
      const gems = C.DAILY[st.day - 1];
      const balance = nextGemBalance(cur.gems, gems);
      if (balance === undefined) { reason = 'eGeneric'; return; }
      reward = { day: st.day, gems };
      return { ...cur, gems: balance, dailyStreak: { day: st.day, last: date } };
    }, { applyLocally: false });
    if (auth.currentUser?.uid !== uid) return { ok: false, code: 'accountChanged' };
    if (tx.committed && reward && tx.snapshot.exists()) return ok(['dailyOk', reward.day, reward.gems], { reward });
    return fail(reason === 'eGeneric' ? ['eGeneric', 'balance'] : [reason]);
  } catch (e) {
    return auth.currentUser?.uid === uid ? fail(errMsg(e)) : { ok: false, code: 'accountChanged' };
  }
};

// ---------- промокоди ----------
const promoCatalogs = ['promocodes', 'promos'];
const promoWork = new Map();
const promoDay = () => new Date().toISOString().slice(0, 10);
function promoFailures(profile, date) {
  const failures = profile?.promoFailures;
  if (failures?.date >= date && Number.isSafeInteger(failures.count) && failures.count >= 0) return failures.count;
  return 0;
}
C.promoCount = () => promoFailures(C.profile, promoDay());

function checkPromoAccount(uid) {
  if (auth.currentUser?.uid !== uid) throw new Error('promo-account-changed');
}
async function promoTransaction(uid, path, change) {
  checkPromoAccount(uid);
  const result = await runTransaction(path, value => {
    if (auth.currentUser?.uid === uid) return change(value);
  }, { applyLocally: false });
  checkPromoAccount(uid);
  return result;
}
const promoProfile = uid => ref(db, 'users/' + uid);
const promoRef = (base, code) => ref(db, base + '/' + code);

async function findPromoCatalog(uid, code) {
  for (const base of promoCatalogs) {
    checkPromoAccount(uid);
    const path = promoRef(base, code);
    if ((await get(path)).exists()) return base;
    // Confirm an absent code against the server before counting a failed attempt.
    const checked = await promoTransaction(uid, path, value => value);
    if (!checked.committed) throw new Error('promo-lookup-not-confirmed');
    if (checked.snapshot.exists()) return base;
  }
}

async function beginPromo(uid, code) {
  const request = { id: crypto.randomUUID(), code, date: promoDay() };
  const result = await promoTransaction(uid, promoProfile(uid), profile => {
    if (!profile || profile.promoPending || profile.promoUsed?.[code] || promoFailures(profile, request.date) >= C.PROMO_LIMIT) return profile;
    return { ...profile, promoPending: request };
  });
  const profile = result.snapshot.val();
  if (!result.committed || !profile) throw new Error('promo-request-not-confirmed');
  return profile;
}

async function reservePromo(uid, { code, base }) {
  const key = 'u_' + uid;
  let outcome;
  const result = await promoTransaction(uid, promoRef(base, code), promo => {
    outcome = 'promoError';
    if (promo === null) return null;
    if (Object.hasOwn(promo.reservations || {}, key)) return promo;
    const used = promo.used ?? 0, limit = promo.limit ?? 0;
    if (!isGemAmount(promo.gems) || !Number.isSafeInteger(used) || used < 0 ||
        !Number.isSafeInteger(limit) || limit < 0) return promo;
    if (limit > 0 && used >= limit) {
      outcome = 'promoOver';
      return promo;
    }
    if (!Number.isSafeInteger(used + 1)) return promo;
    return { ...promo, used: used + 1, reservations: { ...promo.reservations, [key]: promo.gems } };
  });
  if (!result.committed) throw new Error('promo-reservation-not-confirmed');
  const gems = result.snapshot.val()?.reservations?.[key];
  return isGemAmount(gems) ? { gems } : { outcome };
}

async function finishPromo(uid, request, { gems, outcome }) {
  const { id, date, code } = request;
  const key = 'promo_' + code;
  const day = promoDay();
  let awarded = false, closed = false;
  const result = await promoTransaction(uid, promoProfile(uid), profile => {
    awarded = false;
    closed = false;
    if (profile?.promoPending?.id !== id) return profile;
    if (outcome === 'promoNone' && profile.promoPending.base) return profile;
    if (gems !== undefined && !profile.promoUsed?.[code]) {
      const balance = nextGemBalance(profile.gems, gems);
      if (balance === undefined || Object.hasOwn(profile.gemOperations || {}, key)) return;
      profile.gems = balance;
      profile.promoUsed = { ...profile.promoUsed, [code]: true };
      profile.gemOperations = { ...profile.gemOperations, [key]: gems };
      awarded = true;
    }
    if (outcome === 'promoNone' && date === day) {
      const count = promoFailures(profile, date);
      if (!(profile.promoFailures?.date > date) && count < C.PROMO_LIMIT) profile.promoFailures = { date, count: count + 1 };
    }
    delete profile.promoPending;
    closed = true;
    return profile;
  });
  if (!result.committed || !result.snapshot.exists()) throw new Error('promo-completion-not-confirmed');
  if (awarded) return ['promoOk', gems];
  if (gems !== undefined) return ['promoUsed'];
  if (!closed && result.snapshot.val().promoPending?.id === id) return ['promoPending', code];
  return [outcome];
}

async function completePromo(uid, request) {
  if (!request.base) {
    const base = await findPromoCatalog(uid, request.code);
    if (!base) return finishPromo(uid, request, { outcome: 'promoNone' });
    const result = await promoTransaction(uid, promoProfile(uid), profile => {
      if (profile?.promoPending?.id !== request.id || profile.promoPending.base) return profile;
      return { ...profile, promoPending: { ...request, base } };
    });
    if (!result.committed || !result.snapshot.exists()) throw new Error('promo-catalog-not-confirmed');
    const pending = result.snapshot.val().promoPending;
    if (pending?.id !== request.id) return ['promoUsed'];
    request = pending;
  }
  if (!promoCatalogs.includes(request.base)) throw new Error('promo-invalid-catalog');
  const reservation = await reservePromo(uid, request);
  return finishPromo(uid, request, reservation);
}

function processPromo(uid, code) {
  const running = promoWork.get(uid);
  if (running && (!code || running.code === code)) return running.promise;
  if (running?.code) return Promise.resolve(['promoPending', running.code]);
  if (running) return running.promise.catch(() => {}).then(() => processPromo(uid, code));
  const promise = (async () => {
    checkPromoAccount(uid);
    const profile = code ? await beginPromo(uid, code) : (await get(promoProfile(uid))).val();
    const request = profile?.promoPending;
    if (!request) {
      if (!code) return null;
      return [profile.promoUsed?.[code] ? 'promoUsed' : 'promoLimit'];
    }
    if (code && code !== request.code) return ['promoPending', request.code];
    const response = await completePromo(uid, request);
    return !code && response[0] === 'promoOk' ? ['promoRecovered', request.code, response[1]] : response;
  })().finally(() => promoWork.delete(uid));
  promoWork.set(uid, { code, promise });
  return promise;
}

async function recoverPromo(uid) {
  try {
    const response = await processPromo(uid);
    if (auth.currentUser?.uid === uid && response?.[0] === 'promoRecovered') emit('promoRecovered', ok(response));
  } catch (e) {}
}
C.activatePromo = async raw => {
  const uid = auth.currentUser?.uid;
  if (!uid) return fail(['needLogin']);
  const code = String(raw || '').trim().toUpperCase().replace(/[.#$\[\]\/\s]/g, '');
  if (!code) return fail(['promoEmpty']);
  if (/[\x00-\x1F\x7F]/.test(code) || new TextEncoder().encode('promo_' + code).length > 768) return fail(['promoError']);
  try {
    const response = await processPromo(uid, code);
    checkPromoAccount(uid);
    return response[0] === 'promoOk' ? ok(response) : fail(response);
  } catch (e) {
    return auth.currentUser?.uid === uid ? fail(['promoError']) : { ok: false, code: 'accountChanged' };
  }
};

// ---------- алмази та статистика для ігор ----------
const isGemAmount = n => Number.isSafeInteger(n) && n > 0;
function nextGemBalance(current, delta) {
  const balance = current ?? 0;
  if (!Number.isSafeInteger(balance) || balance < 0) return;
  const next = balance + delta;
  if (Number.isSafeInteger(next) && next >= 0) return next;
}
C.magnateRevision = save => save ? (save.revision || 'legacy-' + (save.savedAt || 0)) : null;
function migrateMagnateProfile(profile) {
  if (!profile.games?.magnate) return;
  const { magnate, ...other } = profile.games;
  profile[GAME_REGISTRY.magnate.saveKey] ??= magnate;
  if (Object.keys(other).length) profile.legacyGames = { ...profile.legacyGames, ...other };
  profile.games = ['wins', 'losses', 'draws'].reduce((n, key) => n + (Number.isSafeInteger(profile[key]) ? profile[key] : 0), 0);
}
C.saveMagnate = async (uid, expected, save, operation = null) => {
  const saveKey = GAME_REGISTRY.magnate.saveKey;
  if (!uid || auth.currentUser?.uid !== uid) throw new Error('magnate-account-changed');
  if (!/^[a-f0-9-]{36}$/i.test(save.runId) || !/^[a-f0-9-]{36}$/i.test(save.revision)) throw new Error('invalid-magnate-save');
  let code = 'conflict';
  const tx = await runTransaction(ref(db, 'users/' + uid), profile => {
    code = 'conflict';
    if (auth.currentUser?.uid !== uid) return;
    if (profile === null) return null;
    const current = profile[saveKey] ?? profile.games?.magnate;
    if (current?.revision === save.revision) { code = 'saved'; return profile; }
    if (C.magnateRevision(current) !== expected) return profile;
    if (operation) {
      if (current?.runId && current.runId !== save.runId) return profile;
      const finale = operation.type === 'finale';
      const price = operation.cost;
      if (finale ? (!save.finale || current?.finale || save.level !== 25 || !Number.isFinite(save.balance) || save.balance < 1000000000000000)
        : (operation.type !== 'protection' || ![10,25,50,100].includes(price) || save.casinoProtection !== price || !Number.isInteger(save.level) || save.level < 10)) return;
      const key = finale ? 'op_magnate-final-' + save.runId : 'op_magnate-protection-' + save.revision;
      const delta = finale ? 1000 : -price;
      if (Object.hasOwn(profile.gemOperations || {}, key)) return;
      const gems = nextGemBalance(profile.gems, delta);
      if (gems === undefined) { code = 'gems'; return profile; }
      profile.gems = gems;
      profile.gemOperations = { ...profile.gemOperations, [key]: delta };
    }
    migrateMagnateProfile(profile);
    profile[saveKey] = save;
    code = 'saved';
    return profile;
  }, { applyLocally: false });
  if (!tx.committed || !tx.snapshot.exists()) throw new Error('magnate-save-not-confirmed');
  const profile = tx.snapshot.val();
  return { code, save: profile[saveKey] ?? profile.games?.magnate ?? null };
};
function changeGemBalance(uid, delta) {
  return runTransaction(ref(db, `users/${uid}/gems`), balance => {
    // Let Firebase check a cold cache before rejecting a debit.
    if (balance === null && delta < 0) return null;
    return nextGemBalance(balance, delta);
  });
}
C.addGems = async n => {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('no-auth');
  if (!isGemAmount(n)) throw new Error('invalid-gem-amount');
  const result = await changeGemBalance(uid, n);
  if (!result.committed) throw new Error('gem-credit-not-committed');
  return result;
};
C.spendGems = async n => {
  const uid = auth.currentUser?.uid;
  if (!uid || !isGemAmount(n)) return false;
  const result = await changeGemBalance(uid, -n);
  return result.committed && result.snapshot.exists();
};

// All receipt-based balance changes use the same account-guarded profile transaction.
function gemProfileTransaction(uid, change) {
  return runTransaction(ref(db, `users/${uid}`), profile => {
    if (auth.currentUser?.uid !== uid) return;
    return change(profile);
  }, { applyLocally: false });
}

// Reuse the same operation ID and signed delta when retrying a balance change.
C.applyGemOperation = async (operationId, delta, stake) => {
  const uid = stake?.uid ?? auth.currentUser?.uid;
  if (!uid || auth.currentUser?.uid !== uid) throw new Error('no-auth');
  if (stake && !gameSupports(stake.game, 'onlineStakes')) throw new Error('unsupported-stake-game');
  // Zero is only a stake participation receipt, not a general balance operation.
  const configuredStake = stake && GAME_REGISTRY[stake.game]?.stakes;
  if (configuredStake && (stake.financialRound?.id !== stake.round ||
      !isValidRoundStake(stake.game, stake.financialRound, -delta))) throw new Error('invalid-stake-amount');
  const freeStake = delta === 0 && !!configuredStake;
  if (!Number.isSafeInteger(delta) || (delta === 0 && !freeStake)) throw new Error('invalid-gem-amount');
  if (typeof operationId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(operationId)) {
    throw new Error('invalid-gem-operation-id');
  }
  const key = 'op_' + operationId;
  const matches = entry => stake
    ? entry?.delta === delta && entry.room === stake.room && entry.game === stake.game && entry.round === stake.round
    : entry === delta;
  let alreadyApplied = false;
  const result = await gemProfileTransaction(uid, profile => {
    alreadyApplied = false;
    if (auth.currentUser?.uid !== uid) return;
    // A cold cache can supply null even when the profile exists on the server.
    if (profile === null) return null;
    const operations = profile.gemOperations || {};
    if (stake?.recoverPaid) {
      const entry = operations[key];
      if (!matches(entry) || entry.state !== 'paid') return;
      alreadyApplied = true;
      return profile;
    }
    if (Object.hasOwn(operations, key)) {
      alreadyApplied = true;
      // Confirm the marker on the server, since it can come from a pending local write.
      const entry = operations[key];
      if (!stake?.cancel || !matches(entry) || entry.state !== 'paid') return profile;
      const gems = nextGemBalance(profile.gems, -delta);
      if (gems === undefined) return;
      alreadyApplied = false;
      return { ...profile, ...(freeStake ? {} : { gems }), gemOperations: { ...operations, [key]: { ...entry, state: 'refunded' } } };
    }
    if (stake) {
      if(stake.game==='witch'&&Object.hasOwn(profile.witchSparkRounds||{},stake.room+'_'+stake.round))throw Error('legacy-stake-conflict');
      if (delta > 0 || (delta === 0 && !freeStake)) return;
      const entry = { delta, room: stake.room, game: stake.game, round: stake.round, state: 'cancelled' };
      if (!stake.cancel) {
        const balance = nextGemBalance(profile.gems, 0);
        if (balance === undefined) return;
        const gems = nextGemBalance(balance, delta);
        entry.state = gems === undefined ? 'insufficient' : 'paid';
        if (gems !== undefined && !freeStake) profile.gems = gems;
      }
      return { ...profile, gemOperations: { ...operations, [key]: entry } };
    }
    const gems = nextGemBalance(profile.gems, delta);
    if (gems === undefined) return;
    return { ...profile, gems, gemOperations: { ...operations, [key]: delta } };
  });
  const profile = result.snapshot.val();
  if (!profile) throw new Error('profile-required');
  const duplicate = result.committed && alreadyApplied;
  const entry = profile.gemOperations?.[key];
  if (duplicate && !matches(entry)) throw new Error('gem-operation-conflict');
  const outcome = { committed: result.committed, alreadyApplied: duplicate, snapshot: result.snapshot };
  if (stake) outcome.state = result.committed ? entry?.state : undefined;
  return outcome;
};

// Explicitly opt-in API. The historical Witch client does not call this API yet.
C.paidActions = createPaidActions({
  currentUid: () => auth.currentUser?.uid,
  connected: () => dailyConnected,
  profileTx: gemProfileTransaction,
  roomTx: (cmd, change) => runTransaction(stakeRoomRef(cmd), change, { applyLocally: false }),
  readProfile: async uid => (await get(ref(db, `users/${uid}`))).val(),
  nextGemBalance, getCost: getPaidActionCost,
  allowNewReceipt: (profile,cmd) => !legacyPaidConflict(profile,cmd),
  // A paid auto-discard can be the final move. Reuse the same bank
  // finalizer inside the paid-action room transaction.
  finishOnline: (cmd, actor, room) => finishStakeRoom({ game: cmd.game, clientId: actor.clientId }, room, room.state, {}),
  knownGame: game => !!(Object.hasOwn(GAME_REGISTRY, game) && GAME_REGISTRY[game].paidActions),
  // Retired actions retain their original receipt binding and historic cost.
  knownReceiptGame: game => Object.hasOwn(GAME_REGISTRY, game) &&
    (gameSupports(game, "onlineStakes") || gameSupports(game, "soloRewards"))
});

// Recover immutable decisions for pending online receipts even when the player
// is no longer viewing the room. One small listener per decision, and one phase
// listener per room, removed on settlement or account change.
const paidRecoveryWatches = new Map();
const paidRecoveryRooms = new Map();
let paidRecoverySession = null;
function clearPaidRecovery() {
  C.paidActions.resetSession();
  if(paidRecoverySession?.timer!=null)clearTimeout(paidRecoverySession.timer);
  paidRecoverySession=null;
  for (const w of paidRecoveryWatches.values()) { w.stop?.(); clearTimeout(w.timer); }
  for (const w of paidRecoveryRooms.values()) w.stop?.();
  paidRecoveryWatches.clear(); paidRecoveryRooms.clear();
}
function queuePaidRecovery(watch, delay = 250) {
  if (!dailyConnected || auth.currentUser?.uid !== watch.cmd.uid) return;
  if (watch.running) { watch.dirty = true; return; }
  if (watch.timer) return;
  watch.timer = setTimeout(async () => {
    watch.timer = null;
    const key = watch.cmd.uid + '/' + watch.cmd.id;
    if (!dailyConnected || paidRecoveryWatches.get(key) !== watch || auth.currentUser?.uid !== watch.cmd.uid) return;
    watch.running = true;
    let failed=false;
    try { await C.paidActions.recover(watch.cmd,{recoverSession:watch.recoverSession===true}); watch.failures=0; }
    catch (e) { failed=true;watch.failures=(watch.failures||0)+1;console.warn('Paid action pending', watch.cmd.id, e?.message); }
    finally {
      watch.running = false;
      if (paidRecoveryWatches.get(key) === watch && (watch.dirty || failed)) {
        watch.dirty = false;
        queuePaidRecovery(watch, failed?Math.min(30000,1000*2**Math.min(watch.failures,5)):250);
      }
    }
  }, delay);
}
function addPaidRecoveryWatch(cmd, recoverSession=false) {
  const key=cmd.uid+'/'+cmd.id;
  let w=paidRecoveryWatches.get(key);
  if(!w){
    w={cmd};paidRecoveryWatches.set(key,w);
    if(cmd.mode==='online')w.stop=onValue(stakeRoomRef(cmd,`paidActionDecisions/${cmd.uid}/${cmd.id}`),
      ()=>queuePaidRecovery(w),()=>{});
  }
  if(recoverSession)w.recoverSession=true;
  queuePaidRecovery(w);
}
// Take a fresh, account-scoped snapshot once at login/re-authentication.
// Do not cancel a different device's new in-flight solo action just because
// a later profile notification arrives while this page is open.
function startPaidRecoverySession(uid){
  if(!uid||auth.currentUser?.uid!==uid)return;
  if(paidRecoverySession?.uid!==uid)paidRecoverySession={uid,done:false,running:false,timer:null};
  const session=paidRecoverySession;
  if(session.done||session.running||session.timer!=null||!dailyConnected)return;
  session.running=true;
  return (async()=>{
    try{
      const tx=await gemProfileTransaction(uid,p=>paidRecoverySession===session&&dailyConnected?p:undefined);
      if(paidRecoverySession!==session||auth.currentUser?.uid!==uid)return;
      const p=tx.snapshot.val();
      if(!dailyConnected||!tx.committed||!p)throw Error('paid recovery profile unavailable');
      for(const cmd of C.paidActions.pending(p.gemOperations,uid))
        if(cmd.mode==='solo')addPaidRecoveryWatch(cmd,true);
      session.done=true;
    }catch(e){
      if(paidRecoverySession===session&&auth.currentUser?.uid===uid){
        console.warn('Paid recovery login pending',e?.message);
        session.timer=setTimeout(()=>{session.timer=null;startPaidRecoverySession(uid);},2000);
      }
    }finally{session.running=false;}
  })();
}
function syncPaidRecovery(uid, operations) {
  if (auth.currentUser?.uid !== uid) return;
  const commands = C.paidActions.pending(operations, uid);
  const desired = new Map(commands.map(c => [uid + '/' + c.id, c]));
  const rooms = new Map(commands.filter(c => c.mode === 'online').map(c => [c.game + '/' + c.room, c]));
  for (const [key, w] of paidRecoveryWatches) if (!desired.has(key)) {
    w.stop?.(); clearTimeout(w.timer); paidRecoveryWatches.delete(key);
  }
  for (const [key, w] of paidRecoveryRooms) if (!rooms.has(key)) { w.stop?.(); paidRecoveryRooms.delete(key); }
  for (const [key, cmd] of desired) {
    const existing=paidRecoveryWatches.get(key);
    if(!existing) addPaidRecoveryWatch(cmd);
    else if(cmd.mode==='solo') queuePaidRecovery(existing);
  }
  for (const [key, cmd] of rooms) if (!paidRecoveryRooms.has(key)) {
    const w = { cmd }; paidRecoveryRooms.set(key, w);
    const retry = () => {
      if (paidRecoveryRooms.get(key) !== w) return;
      for (const item of paidRecoveryWatches.values()) if (item.cmd.game === cmd.game && item.cmd.room === cmd.room) queuePaidRecovery(item);
    };
    w.stop = onValue(stakeRoomRef(cmd, 'stakeRound'), retry, () => {});
  }
}
function retryPaidRecovery(uid) {
  if (!C.paidActions || auth.currentUser?.uid !== uid || !dailyConnected) return;
  startPaidRecoverySession(uid);
  for (const w of paidRecoveryWatches.values()) if (w.cmd.uid === uid) queuePaidRecovery(w);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && auth.currentUser?.uid) retryPaidRecovery(auth.currentUser.uid);
});
window.addEventListener('online', () => {
  if (auth.currentUser?.uid) retryPaidRecovery(auth.currentUser.uid);
});

// Online stake state is public. Stake-specific transactions use stakeRound;
// paid-action decisions deliberately share the whole-room gameplay transaction.
function stakeRoomRef({ game, room }, child = '') {
  if (!gameSupports(game, 'onlineStakes')) throw new Error('unsupported-stake-game');
  return ref(db, `rooms/${game}/${room}${child ? '/' + child : ''}`);
}
const validStake = (game, round, amount) => isValidRoundStake(game, round, amount);
// Recovery discovers zero receipts only for games with explicit stake configuration. The stored round and
// configured amount are checked again by settleStake/settlePayout.
const validReceiptStake = entry => Number.isSafeInteger(entry?.delta) &&
  entry.delta >= -1000 && (entry.delta < 0 || (entry.delta === 0 && Object.hasOwn(GAME_REGISTRY, entry.game) && !!GAME_REGISTRY[entry.game].stakes));
const stakePlayers = round => Object.values(round.seats || {}).filter(seat => seat?.uid);
const stakeRefundDue = round => round.phase === 'aborted' || (round.phase === 'over' && round.refund === true);
const stakePayoutDue = round => round.phase === 'over' && round.refund === false && !!round.payouts;
const stakeOperationId = ({ game, room }, id) => `stake-${game}-${room}-${id}`;
function stakePhase(game, round) {
  const players = stakePlayers(round);
  if (!round.id || !players.length) return;
  const bets = players.map(({ uid }) => round.bets?.[uid]);
  if (round.phase === 'betting' && bets.every(bet => bet?.confirmed && validStake(game, round, bet.amount))) return 'paying';
  if (round.phase === 'paying' && bets.some(bet => bet?.failed)) return 'aborted';
  if (round.phase === 'paying' && bets.every(bet => bet?.paid)) return 'play';
}
function stakeTransaction(context, change, child = 'stakeRound') {
  if (auth.currentUser?.uid !== context.uid) return Promise.reject(new Error('stake-account-changed'));
  return runTransaction(stakeRoomRef(context, child), value => {
    if (auth.currentUser?.uid === context.uid) return value === null ? null : change(value);
  }, { applyLocally: false });
}
// Configured games opt into the lobby workflow; older games keep their existing API.
const configuredRoom = context => !!GAME_REGISTRY[context.game]?.stakes;
const ownsStakeHost = (context, round) => dailyConnected && !context.closed && !context.hostSuspended &&
  round?.host === context.uid && round.startedBy === context.clientId &&
  round.hostSession?.clientId === context.clientId &&
  !!context.hostConnection?.connection && context.hostConnection.id === round.id &&
  context.hostConnection.epoch === stakeConnectionEpoch &&
  round.hostSession.connection === context.hostConnection.connection &&
  !round.hostDisconnects?.[context.hostConnection.connection];
function configuredRoundClosed(round) {
  if (round.phase === 'over') return C.stakes.canRematch(round);
  return round.phase === 'aborted' && Object.values(round.bets || {}).every(b =>
    !b.confirmed || b.refunded || b.cancelled || b.failed);
}
const HOST_TIMEOUT = 5 * 60 * 1000;
function hostDisconnectTime(round) {
  const session = round?.hostSession;
  if (!session?.connection || !session.clientId || !['paying', 'play'].includes(round.phase)) return;
  if (round.phase === 'play' && round.startedBy !== session.clientId) return;
  const time = round.hostDisconnects?.[session.connection];
  if (Number.isSafeInteger(time) && time > 0) return time;
}
function hostTimeoutRemaining(round) {
  const time = hostDisconnectTime(round);
  if (time === undefined) return Infinity;
  if (dailyServerOffset === null) return 1000;
  return Math.max(0, time + HOST_TIMEOUT - (Date.now() + dailyServerOffset));
}
function cancelDisconnectedHost(context, expected) {
  return stakeTransaction(context, round => {
    if (!dailyConnected || round.id !== expected.id ||
        round.host !== expected.host || round.hostSession?.clientId !== expected.hostSession?.clientId ||
        round.hostSession?.connection !== expected.hostSession?.connection ||
        !stakePlayers(round).some(seat => seat.uid === context.uid) ||
        hostTimeoutRemaining(round) !== 0) return;
    return { ...round, phase: 'aborted', abortReason: 'hostTimeout' };
  });
}
async function registerStakeHost(context, round) {
  const id = round.id, epoch = stakeConnectionEpoch;
  const connection = crypto.randomUUID();
  const path = stakeRoomRef(context, 'stakeRound/hostDisconnects/' + connection);
  const disconnect = onDisconnect(path);
  // Arm a server-timestamped disconnect before allowing this session to accept payments.
  await disconnect.set(serverTimestamp());
  if (!dailyConnected || epoch !== stakeConnectionEpoch || context.closed || context.hostSuspended || auth.currentUser?.uid !== context.uid) {
    if (dailyConnected && epoch === stakeConnectionEpoch) await disconnect.cancel();
    return;
  }
  const result = await stakeTransaction(context, current => {
    if (!dailyConnected || epoch !== stakeConnectionEpoch || context.closed || context.hostSuspended || current.id !== id ||
        current.host !== context.uid || !['betting', 'paying', 'play'].includes(current.phase) ||
        (current.phase === 'play' && current.startedBy !== context.clientId) ||
        current.hostDisconnects?.[connection]) return;
    const active = current.hostSession;
    if (configuredRoom(context) && hostTimeoutRemaining(current) === 0) return;
    if (active && active.clientId !== context.clientId && !current.hostDisconnects?.[active.connection]) return;
    return { ...current, hostSession: { clientId: context.clientId, connection } };
  }).catch(async error => {
    if (dailyConnected && epoch === stakeConnectionEpoch) await disconnect.cancel().catch(() => {});
    throw error;
  });
  if (result.committed && result.snapshot.val()?.hostSession?.connection === connection) {
    const old = context.hostConnection;
    context.hostConnection = { id, epoch, connection, disconnect };
    if (old && old.epoch === epoch) old.disconnect.cancel().catch(() => {});
    if (context.closed || context.hostSuspended) stopStakeHost(context, context.closed);
  } else if (dailyConnected && epoch === stakeConnectionEpoch) await disconnect.cancel();
}
function stopStakeHost(context, permanent = true) {
  if (!context) return;
  if (permanent) context.closed = true;
  else context.hostSuspended = true;
  const session = context.hostConnection;
  if (session && dailyConnected && auth.currentUser?.uid === context.uid) {
    stakeTransaction(context, round => {
      if (round.id !== session.id || round.hostSession?.connection !== session.connection) return;
      if (!['betting', 'paying', 'play'].includes(round.phase) || round.hostDisconnects?.[session.connection]) return round;
      return { ...round, hostDisconnects: { ...round.hostDisconnects, [session.connection]: serverTimestamp() } };
    }).then(result => {
      if (result.committed) return session.disconnect?.cancel();
    }).catch(() => {});
  }
}

async function finishedStakeResult(context, round) {
  if (round.phase !== 'over') return;
  let results = round.results;
  if (!results) {
    // Older finalized rooms stored the public result separately.
    const [state, meta] = await Promise.all(['state', 'meta'].map(async child =>
      (await get(stakeRoomRef(context, child))).val()));
    results = collectStakeResults(context.game, round, state, meta);
  }
  const result = results?.[context.uid];
  if (Object.hasOwn(gameResults, result)) return result;
}

async function settleStake(context, round, recoverPaid = false) {
  if (!recoverPaid && stakePayoutDue(round)) return settlePayout(context, round);
  const { uid, game, room } = context;
  const { id } = round;
  const expectedAmount = round.bets?.[uid]?.amount;
  if (!stakeRefundDue(round)) {
    // A delayed client may still hold a paying snapshot after the host has cancelled.
    const checked = await stakeTransaction(context, current => current);
    const current = checked.snapshot.val();
    if (!checked.committed || current?.id !== id) return;
    if (current.phase !== 'paying' && !stakeRefundDue(current)) return;
    round = current;
  }
  const bet = round.bets?.[uid];
  if (!bet?.confirmed || !validStake(game, round, bet.amount) || bet.amount !== expectedAmount) return;
  if (recoverPaid && (round.phase !== 'paying' || bet.paid || bet.failed || !stakePlayers(round).some(seat => seat.uid === uid))) return;
  const cancel = stakeRefundDue(round);
  const amount = bet.amount;
  const operationId = stakeOperationId(context, id);
  const result = await C.applyGemOperation(operationId, -amount, {
    uid, game, room, round: id, cancel, recoverPaid, financialRound: round
  });
  if (!result.committed || !result.state) throw new Error('stake-not-confirmed');
  if (result.state === 'refunded' && !result.alreadyApplied && auth.currentUser?.uid === uid) announceStakeRefund(uid, amount, false, round.abortReason);
  if (round.phase === 'over' && result.state === 'refunded') {
    const outcome = await finishedStakeResult(context, round);
    // Publish the refund marker only after the match result is recorded.
    // If interrupted, the existing refund receipt allows both steps to resume.
    if (outcome) await updateGameRecord({ uid, game, id }, (profile, previous, statsKey) =>
      applyGameOutcome(profile, previous, statsKey, 'online', outcome, 0, 0));
  }
  const published = await stakeTransaction(context, current => {
    const bet = current?.bets?.[uid];
    if (current?.id !== id || bet?.amount !== amount || !bet.confirmed) return;
    if (current.phase !== 'paying' && !stakeRefundDue(current)) return;
    if (recoverPaid && (current.phase !== 'paying' || bet.failed || !stakePlayers(current).some(seat => seat.uid === uid))) return;
    const flags = {
      paid: { paid: true },
      refunded: { paid: true, refunded: true },
      insufficient: { failed: true },
      cancelled: { cancelled: true }
    }[result.state];
    // Merge flags so a delayed paid notification cannot undo an already published refund.
    if (Object.keys(flags).every(key => bet[key])) return current;
    return { ...current, bets: { ...current.bets, [uid]: { ...bet, ...flags } } };
  });
  if (result.state === 'refunded' && published.committed) await closeStakeRefund(uid, 'op_' + operationId);
}
const stakeRefundWatches = new Map();
function announceStakeRefund(uid, amount, payout = false, reason) {
  const message = (reason === 'hostTimeout' ? T('stakeHostTimeout') + ' ' : '') + T(payout ? (amount ? 'stakeWon' : 'stakeLost') : 'stakeRefunded', amount);
  let status = document.getElementById('stake-refunds');
  if (!status) {
    status = document.createElement('div');
    status.id = 'stake-refunds';
    status.setAttribute('role', 'status');
    document.body.prepend(status);
  }
  setTimeout(() => {
    if (auth.currentUser?.uid !== uid || !status.isConnected) return;
    const line = document.createElement('p');
    line.textContent = message;
    status.append(line);
    C.say(message, true);
  }, 50);
}
async function settlePayout(context, round) {
  const { uid, game } = context, id = round.id;
  const bet = round.bets?.[uid], amount = round.payouts?.[uid];
  if (!stakePayoutDue(round) || !bet?.paid || !validStake(game, round, bet.amount) || !Number.isSafeInteger(amount) || amount < 0) return;
  const key = 'op_' + stakeOperationId(context, id);
  const net = amount - bet.amount;
  const outcome = await finishedStakeResult(context, round);
  let credited = false;
  const { record } = await updateGameRecord({ uid, game, id }, (profile, previous, statsKey) => {
    credited = false;
    const entry = profile.gemOperations?.[key];
    if (!entry || entry.delta !== -bet.amount || entry.game !== game || entry.room !== context.room || entry.round !== id) return;
    if (entry.state === 'settled' && entry.payout === amount && previous.net === net) {
      return outcome ? applyGameOutcome(profile, previous, statsKey, 'online', outcome, 0, 0) : previous;
    }
    if (entry.state !== 'paid' || (previous.net !== undefined && previous.net !== net)) return;
    const match = outcome ? applyGameOutcome(profile, previous, statsKey, 'online', outcome, 0, 0) : previous;
    if (!match) return;
    const gems = nextGemBalance(profile.gems, amount);
    const stats = profile[statsKey] || {}, online = stats.online || {};
    const total = (online.net ?? 0) + (previous.net === undefined ? net : 0);
    if (gems === undefined || !Number.isSafeInteger(total)) return;
    profile.gems = gems;
    profile[statsKey] = { ...stats, online: { ...online, net: total } };
    profile.gemOperations = { ...profile.gemOperations, [key]: { ...entry, state: 'settled', payout: amount, refundSettled: false } };
    credited = true;
    return { ...match, net };
  });
  if (record?.net !== net) throw new Error('stake-payout-conflict');
  if (credited && auth.currentUser?.uid === uid) announceStakeRefund(uid, amount, true);
  const published = await stakeTransaction(context, current => {
    if (current.id !== id || !stakePayoutDue(current) || current.payouts[uid] !== amount) return;
    if (current.bets[uid]?.settled) return current;
    return { ...current, bets: { ...current.bets, [uid]: { ...current.bets[uid], settled: true } } };
  });
  if (!published.committed) throw new Error('stake-payout-not-published');
  await closeStakeRefund(uid, key);
}
function clearStakeRefunds() {
  for (const watch of stakeRefundWatches.values()) {
    watch.stop();
    clearTimeout(watch.retry);
    clearTimeout(watch.hostTimer);
  }
  stakeRefundWatches.clear();
  document.getElementById('stake-refunds')?.remove();
}
function closeStakeRefund(uid, key) {
  return runTransaction(ref(db, `users/${uid}/gemOperations/${key}`), entry => {
    if (auth.currentUser?.uid !== uid) return;
    if (entry === null) return null;
    if (['paid', 'refunded', 'settled'].includes(entry.state) && !entry.refundSettled) return { ...entry, refundSettled: true };
  }, { applyLocally: false });
}
function syncStakeRefunds(uid, operations = {}) {
  const pending = Object.entries(operations || {}).filter(([key, entry]) =>
    ['paid', 'refunded', 'settled'].includes(entry?.state) && !entry.refundSettled && validReceiptStake(entry) &&
    gameSupports(entry.game, 'onlineStakes') && /^\d{6}$/.test(entry.room) &&
    /^[a-z0-9-]{36}$/i.test(entry.round) && key === 'op_' + stakeOperationId(entry, entry.round)
  );
  const keys = new Set(pending.map(([key]) => key));
  for (const [key, watch] of stakeRefundWatches) {
    if (keys.has(key)) continue;
    watch.stop(); clearTimeout(watch.retry); clearTimeout(watch.hostTimer); stakeRefundWatches.delete(key);
  }
  for (const [key, entry] of pending) {
    if (stakeRefundWatches.has(key)) continue;
    const context = { game: entry.game, room: entry.room, uid };
    const watch = { busy: false };
    stakeRefundWatches.set(key, watch);
    const recover = async () => {
      const round = watch.round;
      if (!round?.id || watch.busy || auth.currentUser?.uid !== uid || stakeRefundWatches.get(key) !== watch) return;
      clearTimeout(watch.hostTimer);
      const bet = round.bets?.[uid];
      const remaining = round.id === entry.round && entry.state === 'paid' && bet?.confirmed && bet.amount === -entry.delta
        ? hostTimeoutRemaining(round) : Infinity;
      const hostExpired = dailyConnected && remaining === 0;
      if (Number.isFinite(remaining) && !hostExpired) watch.hostTimer = setTimeout(recover, Math.max(1000, remaining));
      const unpaidMarker = entry.state === 'paid' && round.id === entry.round && round.phase === 'paying' &&
        bet?.confirmed && !bet.paid && !bet.failed && bet.amount === -entry.delta &&
        stakePlayers(round).some(seat => seat.uid === uid);
      const cancelled = round.id === entry.round && stakeRefundDue(round) && bet?.confirmed && bet.amount === -entry.delta;
      const payout = round.id === entry.round && stakePayoutDue(round) && bet?.paid && bet.amount === -entry.delta;
      const closed = round.phase === 'over' && !round.refund && !round.payouts && round.id === entry.round;
      const replaced = round.id !== entry.round;
      if (!hostExpired && !unpaidMarker && !cancelled && !payout && !closed && !replaced) return;
      watch.busy = true;
      try {
        if (hostExpired) {
          await cancelDisconnectedHost(context, round);
          if (stakeRefundWatches.get(key) === watch && watch.round === round) watch.hostTimer = setTimeout(recover, 2000);
        }
        else if (cancelled || payout) await settleStake(context, round);
        else if (unpaidMarker) await settleStake(context, round, true);
        else if (closed) await closeStakeRefund(uid, key);
        else {
          const checked = await stakeTransaction(context, current => current);
          const latest = checked.snapshot.val();
          if (checked.committed && latest?.id && latest.id !== entry.round) await closeStakeRefund(uid, key);
        }
      } catch (e) {
        if (stakeRefundWatches.get(key) === watch) watch.retry = setTimeout(recover, 2000);
      } finally {
        watch.busy = false;
        if (watch.round !== round) recover();
        else if (!hostExpired && Number.isFinite(remaining) && stakeRefundWatches.get(key) === watch) {
          clearTimeout(watch.hostTimer);
          watch.hostTimer = setTimeout(recover, Math.max(1000, hostTimeoutRemaining(round)));
        }
      }
    };
    watch.stop = onValue(stakeRoomRef(context, 'stakeRound'), snapshot => {
      watch.round = snapshot.val();
      clearTimeout(watch.retry);
      recover();
    }, () => {});
  }
}
function consumeConfiguredAction(room, uid, id, ver, rejected = false) {
  const entry = room.actions[uid][id];
  const remaining = { ...room.actions[uid] };
  delete remaining[id];
  return { ...room, actions: { ...room.actions, [uid]: remaining },
    actionAcks: { ...room.actionAcks, [uid]: { ...room.actionAcks?.[uid],
      [id]: { ...entry, consumedAt: ver, rejected } } } };
}
function finishStakeRoom(context, room, state, extra) {
      const round = room.stakeRound;
      if (round?.id !== state.gid || round.startedBy !== context.clientId) return;
      if (round.phase === 'over' && (round.refund || round.payouts)) return room;
      if (round.phase !== 'play' || !state.over || !state.result) return;
      const players = stakePlayers(round);
      if (!players.length || players.some(({ uid }) => !round.bets?.[uid]?.paid || !validStake(context.game, round, round.bets[uid].amount))) return;
      const results = collectStakeResults(context.game, round, state, room.meta);
      if (!results || players.some(({ uid }) => !results[uid])) return;
      const pot = players.reduce((sum, { uid }) => sum + round.bets[uid].amount, 0);
      const shares = distributeStakePot(context.game, round, state, room.meta, pot);
      const refund = shares === null;
      const payouts = Object.fromEntries(players.map(({ uid }) => [uid, shares?.[uid] ?? 0]));
      if (!refund && (Object.keys(shares).some(uid => !Object.hasOwn(payouts, uid)) ||
          Object.values(payouts).some(amount => !Number.isSafeInteger(amount) || amount < 0) ||
          Object.values(payouts).reduce((sum, amount) => sum + amount, 0) !== pot)) return;
      // Paid-action decisions must survive finalization, including stale game-specific extras.
      const finishExtra = GAME_REGISTRY[context.game].paidActions
        ? Object.fromEntries(Object.entries(extra || {}).filter(([key]) => key !== 'paidActionDecisions')) : extra;
      // Refund-only results must never appear in the payout queue, including for older clients.
      return { ...room, ...finishExtra, state, shares: null, payoutDone: true, stakeRound: { ...round, phase: 'over', results, refund, ...(refund ? {} : { payouts }) } };
}

C.stakes = {
  ownsHost(context, round) { return !!ownsStakeHost(context, round); },
  cancelledMessage: round => T(round?.abortReason === 'hostTimeout' ? 'stakeHostTimeout' : 'stakeCancelled'),
  stopHost: stopStakeHost,
  leavePrompt: () => T('stakeLeave'),
  context(game, room, uid) {
    if (!gameSupports(game, 'onlineStakes')) throw new Error('unsupported-stake-game');
    return { game, room, uid, clientId: crypto.randomUUID() };
  },
  create(context, meta, nick) {
    const uid = context.uid, created = Date.now();
    return runTransaction(stakeRoomRef(context), room => {
      if (room !== null || auth.currentUser?.uid !== uid) return;
      return { host: uid, phase: 'stake', meta, created,
        ...(configuredRoom(context) ? { protocol: 'club-stakes-v1' } : {}),
        stakeRound: { host: uid, phase: 'lobby', seats: { 0: { uid, nick } } } };
    }, { applyLocally: false });
  },
  // Host draft is a nonfinancial choice. No profile access or debit here.
  draftBet(context, amount) {
    if (!configuredRoom(context)) throw Error('unsupported-room-workflow');
    return stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.host !== context.uid || round.phase !== 'lobby' ||
          !isValidStake(context.game, room.meta?.lv, amount)) return;
      return { ...room, stakeRound: { ...round, lobbyBet: { amount, confirmed: true,
        nickname: round.seats?.[0]?.nick || '' } } };
    }, '');
  },
  fillOne(context, botName) {
    if (!configuredRoom(context)) throw Error('unsupported-room-workflow');
    return stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.host !== context.uid || round.phase !== 'lobby') return;
      const seats = { ...round.seats };
      for (let i = 0; i < room.meta.k; i++) if (!seats[i]) {
        seats[i] = { bot: true, nick: botName(i) };
        return { ...room, stakeRound: { ...round, seats } };
      }
    }, '');
  },
  cancelRound(context, id) {
    if (!configuredRoom(context)) throw Error('unsupported-room-workflow');
    return stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.id !== id || !['betting', 'paying', 'play', 'aborted'].includes(round.phase)) return;
      if (!stakePlayers(round).some(s => s.uid === context.uid)) return;
      if (round.phase === 'aborted') return room;
      if (round.phase !== 'betting' && (round.host !== context.uid ||
          (round.phase === 'play' && !ownsStakeHost(context, round)))) return;
      // A finished result must be finalized, not replaced by a cancellation.
      if (room.state?.over) return;
      return { ...room, stakeRound: { ...round, phase: 'aborted', abortReason: 'cancelled' } };
    }, '');
  },
  resetLobby(context, id) {
    if (!configuredRoom(context)) throw Error('unsupported-room-workflow');
    return stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.host !== context.uid || round.id !== id || !configuredRoundClosed(round)) return;
      // Preserve prior paid-action evidence and room identity. Old operations
      // must never be reopened or erased by rematch.
      return { ...room, state: null, hands: null, voicePrivate: null, actions: null,
        actionAcks: null, shares: null, claimed: null, payoutDone: null,
        stakeRound: { host: round.host, seats: round.seats, phase: 'lobby', id } };
    }, '');
  },
  join(context, nick, size) {
    if (configuredRoom(context)) return stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.phase !== 'lobby' || size !== room.meta?.k) return;
      if (stakePlayers(round).some(s => s.uid === context.uid)) return room;
      for (let i = 0; i < size; i++) if (!round.seats?.[i])
        return { ...room, stakeRound: { ...round, seats: { ...round.seats, [i]: { uid: context.uid, nick } } } };
    }, '');
    return stakeTransaction(context, round => {
      if (!round || round.phase !== 'lobby') return;
      if (stakePlayers(round).some(seat => seat.uid === context.uid)) return round;
      for (let i = 0; i < size; i++) if (!round.seats?.[i]) {
        return { ...round, seats: { ...round.seats, [i]: { uid: context.uid, nick } } };
      }
    });
  },
  fill(context, size, botName) {
    if (configuredRoom(context)) return stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.host !== context.uid || round.phase !== 'lobby' || room.meta?.k !== size) return;
      const seats = { ...round.seats };
      for (let i = 0; i < size; i++) if (!seats[i]) seats[i] = { bot: true, nick: botName(i) };
      return { ...room, stakeRound: { ...round, seats } };
    }, '');
    const names = Array.from({ length: size }, (_, i) => botName(i));
    return stakeTransaction(context, round => {
      if (round?.host !== context.uid || round.phase !== 'lobby') return;
      const seats = { ...round.seats };
      names.forEach((nick, i) => { if (!seats[i]) seats[i] = { bot: true, nick }; });
      return { ...round, seats };
    });
  },
  open(context, expected) {
    if (!expected) return Promise.resolve();
    const id = crypto.randomUUID();
    return stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.host !== context.uid || round.id !== expected.id || round.phase !== expected.phase) return;
      if (!['lobby', 'over'].includes(round.phase) || Object.keys(round.seats || {}).length !== room.meta?.k) return;
      if (round.phase === 'over' && !C.stakes.canRematch(round, room.shares, room.claimed)) return;
      const config = GAME_REGISTRY[context.game].stakes && getStakeConfig(context.game, room.meta?.lv);
      if (GAME_REGISTRY[context.game].stakes && !config) return;
      if (config && (round.phase !== 'lobby' || !round.lobbyBet?.confirmed ||
          !isValidStake(context.game, room.meta.lv, round.lobbyBet.amount))) return;
      const snapshot = config ? { ...config, game: context.game, difficulty: room.meta.lv } : null;
      // Reset the previous game and publish the fresh round as a single room write.
      return { ...room, shares: null, payoutDone: null, state: null, hands: null, actions: null,
        stakeRound: { host: round.host, seats: round.seats, phase: 'betting', id, ...(snapshot ? { stakeConfig: snapshot, bets: { [round.host]: round.lobbyBet } } : {}) },
        ...(snapshot ? { voicePrivate: null, actionAcks: null, claimed: null } : {}) };
    }, '');
  },
  canRematch(round, shares, claims) {
    if (round.refund) return Object.values(round.bets || {}).every(bet => bet.refunded);
    if (round.payouts) return Object.values(round.bets || {}).every(bet => bet.settled);
    // The old claim markers do not prove that the separate credit succeeded.
    return false;
  },
  bet(context, id, amount, confirmed) {
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > 1000 ||
        (!GAME_REGISTRY[context.game]?.stakes && amount === 0)) return Promise.resolve();
    return stakeTransaction(context, round => {
      if (round?.id !== id || round.phase !== 'betting' || !validStake(context.game, round, amount)) return;
      const index = Object.keys(round.seats || {}).find(i => round.seats[i].uid === context.uid);
      if (index === undefined) return;
      if (configuredRoom(context) && round.bets?.[context.uid]?.confirmed)
        return round.bets[context.uid].amount === amount && confirmed === true ? round : undefined;
      const bet = { nickname: round.seats[index].nick, amount, confirmed };
      return { ...round, bets: { ...round.bets, [context.uid]: bet } };
    });
  },
  drive(context, round, host, retry) {
    if (!round?.id || context.closed || auth.currentUser?.uid !== context.uid) return;
    if (configuredRoom(context)) {
      // A host without a recoverable game checkpoint remains a financial
      // participant, but must not renew its gameplay session.
      if (!host && round.host === context.uid && round.phase === 'play') {
        if (!context.hostSuspended || (context.hostConnection &&
            round.hostSession?.connection === context.hostConnection.connection &&
            !round.hostDisconnects?.[context.hostConnection.connection])) stopStakeHost(context, false);
      } else if (host) context.hostSuspended = false;
    }
    if (configuredRoom(context) && dailyConnected && hostTimeoutRemaining(round) === 0) {
      if (!context.expiring) {
        context.expiring = true;
        cancelDisconnectedHost(context, round).catch(retry).finally(() => { context.expiring = false; retry(); });
      }
      return;
    }
    if (host && dailyConnected && !context.closed && (['paying', 'play'].includes(round.phase) || stakePhase(context.game, round) === 'paying')) {
      const session = context.hostConnection;
      const active = round.hostSession;
      const ownsSession = session?.id === round.id && session.epoch === stakeConnectionEpoch &&
        active?.connection === session.connection && !round.hostDisconnects?.[session.connection];
      const otherActive = active && active.clientId !== context.clientId && !round.hostDisconnects?.[active.connection];
      if (!ownsSession && !otherActive && !context.registering && (round.phase !== 'play' || round.startedBy === context.clientId)) {
        context.registering = true;
        registerStakeHost(context, round).catch(retry).finally(() => { context.registering = false; retry(); });
      }
    }
    if (host && stakePhase(context.game, round) && !context.advancing && context.hostConnection?.id === round.id &&
        context.hostConnection.epoch === stakeConnectionEpoch && dailyConnected &&
        round.hostSession?.connection === context.hostConnection.connection && !round.hostDisconnects?.[context.hostConnection.connection]) {
      context.advancing = true;
      stakeTransaction(context, current => {
        if (current?.id !== round.id || current.host !== context.uid || current.phase !== round.phase ||
            context.closed || context.hostSuspended || !dailyConnected || context.hostConnection?.epoch !== stakeConnectionEpoch ||
            current.hostSession?.connection !== context.hostConnection.connection || current.hostDisconnects?.[context.hostConnection.connection]) return;
        const phase = stakePhase(context.game, current);
        if (phase) return { ...current, phase, ...(phase === 'play' ? { startedBy: context.clientId } : {}) };
      }).catch(retry).finally(() => { context.advancing = false; retry(); });
    }
    const bet = round.bets?.[context.uid];
    if (!bet?.confirmed || !validStake(context.game, round, bet.amount) || context.paying) return;
    const due = round.phase === 'paying' ? !bet.paid && !bet.failed
      : stakePayoutDue(round) ? !bet.settled : stakeRefundDue(round) && !bet.failed && !bet.refunded && !bet.cancelled;
    if (!due) return;
    context.paying = true;
    settleStake(context, round).catch(retry).finally(() => { context.paying = false; retry(); });
  },
  // For configured rooms normal game updates compare the server revision and
  // host connection. Terminal state and bank allocation are one transaction.
  publish(context, id, expectedRevision, patch, action = null) {
    if (!configuredRoom(context)) throw Error('unsupported-room-workflow');
    const state = patch?.state;
    if (!state || state.gid !== id || !Number.isSafeInteger(state.ver) ||
        state.ver !== (expectedRevision ?? 0) + 1 ||
        (expectedRevision !== null && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)) ||
        Object.keys(patch).some(k => !['state', 'hands', 'voicePrivate'].includes(k))) throw Error('invalid-game-revision');
    return stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.id !== id || round.phase !== 'play' || !ownsStakeHost(context, round) ||
          (room.state?.ver ?? null) !== expectedRevision || room.state?.over ||
          (room.state && room.state.gid !== id)) return;
      let next = { ...room, ...patch };
      if (action) {
        const queued = room.actions?.[action.uid]?.[action.id];
        if (!queued || queued.round !== id || queued.revision !== expectedRevision ||
            room.actionAcks?.[action.uid]?.[action.id]) return;
        next = consumeConfiguredAction(next, action.uid, action.id, state.ver);
      }
      if (state.over) return finishStakeRoom(context, next, state, {});
      return next;
    }, '');
  },
  queueAction(context, id, revision, actionId, action) {
    if (!configuredRoom(context) || typeof actionId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(actionId) ||
        !Number.isSafeInteger(revision) || !['draw','pair'].includes(action?.a) ||
        !Number.isSafeInteger(action.i) || action.i < 0 ||
        (action.a === 'pair' && (!Number.isSafeInteger(action.j) || action.j < 0 || action.j === action.i)))
      throw Error('invalid-room-action');
    return stakeTransaction(context, room => {
      const round = room?.stakeRound, uid = context.uid;
      if (round?.id !== id || round.phase !== 'play' || room.state?.over ||
          !stakePlayers(round).some(s => s.uid === uid)) return;
      const entry = { round: id, revision, a: action.a, i: action.i, ...(action.a === 'pair' ? { j: action.j } : {}) };
      const old = room.actions?.[uid]?.[actionId];
      const ack = room.actionAcks?.[uid]?.[actionId];
      if (old || ack) {
        const saved = old || ack;
        return Object.keys(entry).every(k => saved[k] === entry[k]) ? room : undefined;
      }
      if (room.state?.ver !== revision || room.state.gid !== id || Object.keys(room.actions?.[uid] || {}).length) return;
      return { ...room, actions: { ...room.actions, [uid]: { ...room.actions?.[uid], [actionId]: entry } } };
    }, '');
  },
  discardAction(context, id, expectedRevision, action) {
    if (!configuredRoom(context)) throw Error('unsupported-room-workflow');
    return stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.id !== id || round.phase !== 'play' || !ownsStakeHost(context, round) ||
          room.state?.ver !== expectedRevision || !room.actions?.[action.uid]?.[action.id]) return;
      // Receipt means consumed/rejected, never a game effect or a financial charge.
      return consumeConfiguredAction(room, action.uid, action.id, expectedRevision, true);
    }, '');
  },
  finish(context, state, extra) {
    // Configured adapter must use publish(), including the final state.
    if (configuredRoom(context)) throw Error('configured-room-use-publish');
    return stakeTransaction(context, room => finishStakeRoom(context, room, state, extra), '');
  },
  finalize(session, state, extra, active, onError) {
    if (session.finishing) return session.finishing;
    session.finalPlan ??= { state, extra };
    const plan = session.finalPlan;
    const run = async () => {
      while (active() && auth.currentUser?.uid === session.stakes.uid) {
        try {
          const result = await C.stakes.finish(session.stakes, plan.state, plan.extra);
          if (result.committed && result.snapshot.val()?.stakeRound?.phase === 'over') return result;
          const round = result.snapshot.val()?.stakeRound;
          if (round?.phase === 'aborted' || (round?.id && round.id !== plan.state.gid)) return null;
        } catch (e) {}
        onError();
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      return null;
    };
    session.finishing = run().finally(() => { session.finishing = null; });
    return session.finishing;
  },
  async leave(context, host, expectedId) {
    if (!host) {
      return stakeTransaction(context, round => {
        if (round?.phase !== 'lobby' || round.id !== expectedId) return;
        const seats = { ...round.seats };
        Object.keys(seats).forEach(i => { if (seats[i]?.uid === context.uid) delete seats[i]; });
        return { ...round, seats };
      });
    }
    if (configuredRoom(context) && expectedId) {
      const room = (await get(stakeRoomRef(context))).val();
      if (room?.stakeRound?.phase !== 'lobby') return C.stakes.cancelRound(context, expectedId);
    }
    const result = await stakeTransaction(context, room => {
      const round = room?.stakeRound;
      if (round?.host !== context.uid || round.id !== expectedId) return;
      if (round.phase === 'lobby') {
        // A room retaining financial evidence is not disposable even in the lobby.
        if (configuredRoom(context) || (GAME_REGISTRY[context.game].paidActions && room.paidActionDecisions))
          return { ...room, stakeRound: { ...round, phase: 'aborted' } };
        return null;
      }
      if (configuredRoom(context)) return;
      // A disconnect hook may already be armed while the last bet is being confirmed.
      // Keep the round so a late hook cannot recreate a deleted room.
      if (round.phase === 'betting') return { ...room, stakeRound: { ...round, phase: 'aborted' } };
      const finished = room.state?.gid === round.id && room.state.over && room.state.result;
      if (round.phase === 'paying' || (round.phase === 'play' && !finished && round.startedBy === context.clientId)) {
        return { ...room, stakeRound: { ...round, phase: 'aborted' } };
      }
      return room;
    }, '');
    if (!result.committed) throw new Error('stake-leave-not-confirmed');
    const round = result.snapshot.val()?.stakeRound;
    if (round?.id === expectedId && round?.phase === 'aborted' && round.bets?.[context.uid]) await settleStake(context, round);
  }
};
const gameResults = { win: 'wins', draw: 'draws', lose: 'losses' };
function countGame(stats, total, result) {
  const outcome = gameResults[result];
  stats[total] = (stats[total] || 0) + 1;
  stats[outcome] = (stats[outcome] || 0) + 1;
  stats.streak = result === 'win' ? (stats.streak || 0) + 1 : 0;
}
async function updateGameRecord({ uid, game, id }, change) {
  if (!uid || auth.currentUser?.uid !== uid) throw new Error('game-account-changed');
  if (!gameSupports(game, 'statistics') || typeof id !== 'string' || !id || id.length > 80) throw new Error('invalid-game-id');
  const key = 'g_' + hex(id);
  let applied = false;
  const tx = await runTransaction(ref(db, 'users/' + uid), profile => {
    applied = false;
    if (auth.currentUser?.uid !== uid) return;
    if (profile === null) return null;
    const history = profile.gameResults?.[game] || {};
    const record = history[key] || {};
    const next = change(profile, record, GAME_REGISTRY[game].statsKey);
    if (!next) return;
    if (next === record) return profile;
    profile.gameResults = { ...profile.gameResults, [game]: { ...history, [key]: next } };
    applied = true;
    return profile;
  }, { applyLocally: false });
  if (!tx.committed || !tx.snapshot.exists()) throw new Error('game-result-not-committed');
  const saved = tx.snapshot.val();
  return { applied, record: saved.gameResults?.[game]?.[key], stats: saved[GAME_REGISTRY[game].statsKey] };
}
function applyGameOutcome(profile, previous, statsKey, mode, result, base, bonus) {
  if (previous.mode) return previous;
  recordClubOutcome(profile, result);
  const stats = { ...profile[statsKey]?.[mode] };
  countGame(stats, 'played', result);
  if (result === 'win') stats.best = Math.max(stats.best || 0, stats.streak);
  const streak = profile.streak;
  const streakAward = streak > 0 && streak % 5 === 0 ? bonus : 0;
  const award = base + streakAward;
  if (award) {
    const gems = nextGemBalance(profile.gems, award);
    if (!Number.isSafeInteger(award) || gems === undefined) return;
    profile.gems = gems;
    stats.gems = (stats.gems || 0) + award;
  }
  profile[statsKey] = { ...profile[statsKey], [mode]: stats };
  return { ...previous, mode, result, base, bonus, streak, streakAward };
}
// For games with registered solo reward rules, the existing recordGame API
// accepts game-specific result details, not caller-supplied gem amounts.
// Its normal profile transaction remains the sole source of new credits.
async function recordConfiguredSolo({ uid, game, id, mode, result, details }, policy) {
  if (auth.currentUser?.uid !== uid || !uid) throw Error('game-account-changed');
  if (mode !== 'bots') throw Error('invalid-game-result');
  if (!dailyConnected) throw Error('game-result-offline');
  const evidence = policy.normalize(id, details);
  if (policy.result(evidence) !== result) throw Error('invalid-game-result');
  // The sampled amounts stay fixed across retries of the transaction callback.
  // Across separate requests the first committed record always wins.
  const {base,bonus} = policy.plan(evidence, () => randomInt(1000000)/1000000);
  if (![base,bonus].every(n => Number.isSafeInteger(n) && n >= 0) ||
      (result !== 'win' && (base || bonus))) throw Error('invalid-game-result');
  const {applied,record,stats} = await updateGameRecord({uid,game,id}, (profile,previous,statsKey) => {
    if (!dailyConnected) return;
    if (previous.mode) {
      if (previous.mode !== mode || previous.result !== result || !policy.same(previous.details,evidence))
        throw Error('game-result-conflict');
      policy.verifyCompatibility(profile,evidence,previous);
      return previous;
    }
    if (Object.keys(previous).length) throw Error('game-result-conflict');
    const historical=policy.legacy(profile,evidence);
    if (historical) return historical; // annotate; never credit/count a historical result
    const outcome=applyGameOutcome(profile,previous,statsKey,mode,result,base,bonus);
    if (!outcome) return;
    const next={...outcome,details:evidence};
    policy.compatibility(profile,evidence,next);
    return next;
  });
  if (auth.currentUser?.uid !== uid) throw Error('game-account-changed');
  if (record?.mode !== mode || record.result !== result || !policy.same(record.details,evidence))
    throw Error('game-result-conflict');
  return {applied:applied&&!record.legacy,base:record.base,bonus:record.streakAward,streak:record.streak,
    legacy:record.legacy===true,receipt:policy.receipt(evidence,record),stats:stats?.bots};
}
C.recordGame = async ({ uid, game, id, mode, result, base = 0, bonus = 0, details }) => {
  const policy=Object.hasOwn(GAME_REGISTRY,game) ? GAME_REGISTRY[game].soloPolicy : undefined;
  if (policy && mode==='bots') {
    if (base!==0 || bonus!==0) throw Error('invalid-game-result');
    return recordConfiguredSolo({uid,game,id,mode,result,details},policy);
  }
  if (details!==undefined) throw Error('invalid-game-result');
  if (!['bots', 'online'].includes(mode) || !Object.hasOwn(gameResults, result) ||
      !Number.isSafeInteger(base) || base < 0 || !Number.isSafeInteger(bonus) || bonus < 0 ||
      ((base || bonus) && !gameSupports(game, 'soloRewards')) ||
      ((mode !== 'bots' || result !== 'win') && (base || bonus))) throw new Error('invalid-game-result');
  const { applied, record } = await updateGameRecord({ uid, game, id }, (profile, previous, statsKey) =>
    applyGameOutcome(profile, previous, statsKey, mode, result, base, bonus));
  if (record?.mode !== mode || record.result !== result || record.base !== base || record.bonus !== bonus) throw new Error('game-result-conflict');
  return { applied, base: record.base, bonus: record.streakAward, streak: record.streak };
};
// Settlement still pays separately. Only its statistics delta shares the match record.
C.recordGameNet = async ({ uid, game, id, net }) => {
  if (!Number.isSafeInteger(net)) throw new Error('invalid-game-net');
  const { applied, record } = await updateGameRecord({ uid, game, id }, (profile, previous, statsKey) => {
    if (previous.net !== undefined) return previous;
    const stats = profile[statsKey] || {}, online = stats.online || {};
    const total = (online.net ?? 0) + net;
    if (!Number.isSafeInteger(total)) return;
    profile[statsKey] = { ...stats, online: { ...online, net: total } };
    return { ...previous, net };
  });
  if (record?.net !== net) throw new Error('game-net-conflict');
  return applied;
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
  if (!gameSupports(game, 'onlineStakes')) throw new Error('unsupported-stake-game');
  for (let i = 0; i < 25; i++) {
    const code = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
    if (!(await get(ref(db, `rooms/${game}/${code}`))).exists()) return code;
  }
  return String(Date.now()).slice(-6);
};
// Банк ділиться за порядком виходу: ваги N…1, share = floor(pot * вага / сума ваг), залишок округлення — першому.
C.splitPotByFinishOrder = splitPotByFinishOrder;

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


// ---------- рівень, звання, короткий ID ----------
C.levelInfo = p => {
  p = p || {}; const xp = clubTotalGames(p) * 10 + (p.wins | 0) * 15; let L = 1;
  while (xp >= 50 * (L + 1) * L) L++;
  return { level: L, xp, cur: xp - 50 * L * (L - 1), need: 100 * L, rank: L >= 10 ? 'master' : (L >= 5 ? 'player' : 'novice') };
};
C.shortId = uid => String(uid || '').slice(0, 6).toUpperCase();

// ---------- аватар: стиснення через canvas до 150×150 (WebP/JPEG, до ~25 КБ), users/{uid}/avatar + localStorage ----------
C.compressAvatar = file => new Promise((res, rej) => {
  if (!file || !/^image\//.test(file.type)) { rej(new Error('type')); return; }
  const fr = new FileReader();
  fr.onerror = () => rej(new Error('read'));
  fr.onload = () => {
    const img = new Image();
    img.onerror = () => rej(new Error('image'));
    img.onload = () => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 150;
      const x = cv.getContext('2d'), side = Math.min(img.width, img.height);
      x.fillStyle = '#fff'; x.fillRect(0, 0, 150, 150);
      x.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 150, 150);
      let best = '';
      for (const type of ['image/webp', 'image/jpeg']) {
        for (let q = 0.92; q >= 0.4; q -= 0.1) {
          const d = cv.toDataURL(type, q);
          if (!d.startsWith('data:' + type)) break;
          if (!best || d.length < best.length) best = d;
          if (d.length * 0.75 <= 25000) { res(d); return; }
        }
      }
      best ? res(best) : rej(new Error('encode'));
    };
    img.src = fr.result;
  };
  fr.readAsDataURL(file);
});
const avKey = uid => 'club_avatar_' + uid;
C.getAvatar = () => {
  const u = auth.currentUser; if (!u) return '';
  if (C.profile && C.profile.avatar) return C.profile.avatar;
  try { return localStorage.getItem(avKey(u.uid)) || ''; } catch (e) { return ''; }
};
C.setAvatar = async dataUrl => {
  const u = auth.currentUser; if (!u) return { ok: false, code: 'needLogin' };
  if (!/^data:image\/(webp|jpeg|png);base64,/.test(dataUrl || '') || dataUrl.length > 60000) return { ok: false, code: 'badImage' };
  try { localStorage.setItem(avKey(u.uid), dataUrl); } catch (e) {}
  try { await update(ref(db, 'users/' + u.uid), { avatar: dataUrl }); } catch (e) { return { ok: false, code: 'saveFail', local: true }; }
  emit('avatar', dataUrl); return { ok: true };
};
C.removeAvatar = async () => {
  const u = auth.currentUser; if (!u) return { ok: false, code: 'needLogin' };
  try { localStorage.removeItem(avKey(u.uid)); } catch (e) {}
  try { await update(ref(db, 'users/' + u.uid), { avatar: null }); } catch (e) { return { ok: false, code: 'saveFail' }; }
  emit('avatar', ''); return { ok: true };
};

// ---------- система тем: data-theme на <html>, купівля стилів, примірка ----------
C.PALETTES = {
  light: { bg: '#e6f0f6', bgd: '#f7fafc', border: '#b8cbd9', mut: '#4b5f73', panel: 'rgba(255,255,255,.97)', box: 'rgba(232,242,248,.95)', sec: '#dbe8f1', acc: '#14b8a6', txt: '#0f172a', dng: '#dc2626', btn: 'linear-gradient(135deg,#0d9488,#6d28d9)', btnTxt: '#ffffff', cardBd: '#c3d4e0', glow: 'rgba(13,148,136,.22)', nav: 'rgba(255,255,255,.93)', page: 'linear-gradient(160deg,#eaf3f8,#f4effd)', ok: '#15803d', link: '#0f766e' },
  dark: { bg: '#0b1d1f', bgd: '#050f10', border: '#1f7a73', mut: '#9fd8d0', panel: 'rgba(10,32,34,.95)', box: 'rgba(4,16,18,.8)', sec: '#0f5f59', acc: '#34d399', txt: '#f1f5f9', dng: '#ef4444', btn: 'linear-gradient(135deg,#2dd4bf,#10b981)', btnTxt: '#04201c', cardBd: '#1c5c58', glow: 'rgba(45,212,191,.35)', nav: 'rgba(6,20,22,.93)', page: 'radial-gradient(circle at 20% 0%,#0f2f31,#06100f 60%)', ok: '#34d399', link: '#5eead4' },
  sea: { bg: '#0a2a43', bgd: '#061a2c', border: '#c9a24b', mut: '#9ddbe8', panel: 'rgba(10,45,70,.95)', box: 'rgba(5,28,46,.8)', sec: '#0e5a75', acc: '#22d3ee', txt: '#eaf6fb', dng: '#f87171', btn: 'linear-gradient(135deg,#22d3ee,#0ea5b7)', btnTxt: '#032530', cardBd: '#c9a24b', glow: 'rgba(34,211,238,.35)', nav: 'rgba(6,26,44,.95)', page: 'linear-gradient(170deg,#0b3552,#061a2c)', ok: '#34d399', link: '#67e8f9' },
  megapolis: { bg: '#08122b', bgd: '#040a1c', border: '#1b6fe0', mut: '#8fb8ff', panel: 'rgba(9,22,54,.95)', box: 'rgba(4,12,32,.82)', sec: '#12307a', acc: '#00e5ff', txt: '#e8f1ff', dng: '#ff4d6d', btn: 'linear-gradient(135deg,#00e5ff,#2979ff)', btnTxt: '#021027', cardBd: '#1b4fb3', glow: 'rgba(0,229,255,.4)', nav: 'rgba(4,10,28,.95)', page: 'radial-gradient(circle at 80% 0%,#12307a,#040a1c 55%)', ok: '#34d399', link: '#5ceaff' },
  neon: { bg: '#1a0b33', bgd: '#0f051f', border: '#c026d3', mut: '#e0b4ff', panel: 'rgba(36,14,66,.95)', box: 'rgba(20,8,40,.82)', sec: '#5b1d9b', acc: '#f472b6', txt: '#fdf2ff', dng: '#fb7185', btn: 'linear-gradient(135deg,#ec4899,#a855f7)', btnTxt: '#ffffff', cardBd: '#9d2fc2', glow: 'rgba(236,72,153,.4)', nav: 'rgba(15,5,31,.95)', page: 'radial-gradient(circle at 10% 0%,#3b0f6b,#0f051f 60%)', ok: '#34d399', link: '#f0abfc' },
  'vip-gold': { bg: '#14120c', bgd: '#0b0a06', border: '#c89d3c', mut: '#d9c48a', panel: 'rgba(28,24,14,.96)', box: 'rgba(18,15,8,.85)', sec: '#3a3017', acc: '#d4af37', txt: '#f6efd9', dng: '#ef4444', btn: 'linear-gradient(135deg,#d4af37,#a67c1e)', btnTxt: '#1a1405', cardBd: '#c89d3c', glow: 'rgba(212,175,55,.4)', nav: 'rgba(11,10,6,.96)', page: 'radial-gradient(circle at 70% 0%,#2a2210,#0b0a06 60%)', ok: '#e6c65c', link: '#e6c65c' }
};
C.THEMES = [
  { id: 'system', free: true, price: 0, n: { uk: 'Як на телефоні / Авто', en: 'Like my phone / Auto', ru: 'Как на телефоне / Авто', de: 'Wie am Handy / Auto' } },
  { id: 'light', free: true, price: 0, n: { uk: 'Світла', en: 'Light', ru: 'Светлая', de: 'Hell' } },
  { id: 'dark', free: true, price: 0, n: { uk: 'Темна класична', en: 'Classic dark', ru: 'Тёмная классическая', de: 'Klassisch dunkel' } },
  { id: 'sea', free: false, price: 50, n: { uk: 'Морський бриз', en: 'Sea breeze', ru: 'Морской бриз', de: 'Meeresbrise' } },
  { id: 'megapolis', free: false, price: 80, n: { uk: 'Мегаполіс', en: 'Megapolis', ru: 'Мегаполис', de: 'Megapolis' } },
  { id: 'neon', free: false, price: 120, n: { uk: 'Неон / Сутінки', en: 'Neon / Twilight', ru: 'Неон / Сумерки', de: 'Neon / Dämmerung' } },
  { id: 'vip-gold', free: false, price: 150, n: { uk: 'VIP Золото', en: 'VIP Gold', ru: 'VIP Золото', de: 'VIP Gold' } }
];
const themeOf = id => C.THEMES.find(t => t.id === id);
C.themeName = (id, l = C.getLang()) => { const t = themeOf(id); return t ? (t.n[l] || t.n.uk) : id; };
let authReady = false, previewId = '', previewT = null;
const OWN_KEY = 'club_owned_themes', UID_KEY = 'club_last_uid';
const ownCache = () => { try { return JSON.parse(localStorage.getItem(OWN_KEY) || '{}'); } catch (e) { return {}; } };
function ownMap() {
  let uid = ''; try { uid = authReady ? (auth.currentUser ? auth.currentUser.uid : '') : (localStorage.getItem(UID_KEY) || ''); } catch (e) {}
  if (!uid) return {};
  return Object.assign({}, ownCache()[uid] || {}, (authReady && C.profile && C.profile.ownedThemes) || {});
}
function syncOwned() {
  const u = auth.currentUser, srv = C.profile && C.profile.ownedThemes; if (!u || !srv) return;
  const c = ownCache(); c[u.uid] = Object.assign(c[u.uid] || {}, srv);
  try { localStorage.setItem(OWN_KEY, JSON.stringify(c)); } catch (e) {}
}
C.isThemeOwned = id => { const t = themeOf(id); return !!t && (t.free || !!ownMap()[id]); };
C.ownedThemes = () => C.THEMES.filter(t => !t.free && ownMap()[t.id]).map(t => t.id);
C.getTheme = () => C.isThemeOwned(S.theme) ? S.theme : 'system';
C.getPreview = () => previewId;
const prefersDark = () => !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
C.resolveTheme = id => id === 'system' ? (prefersDark() ? 'dark' : 'light') : id;
let favicon;
function updateFavicon(theme) {
  const { acc, bgd, txt } = C.PALETTES[theme];
  // A dark edge keeps the light theme's accent legible at 16 pixels.
  const outline = theme === 'light' ? `<use href="#mark" stroke="${txt}" stroke-width="3"/>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">
  <rect width="16" height="16" rx="3" fill="${bgd}"/>
  <defs><path id="mark" d="M5 5 2 8l3 3m4.5-7-3 8M11 5l3 3-3 3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></defs>
  ${outline}<use href="#mark" stroke="${acc}" stroke-width="1.75"/>
</svg>`;
  const href = 'data:image/svg+xml,' + encodeURIComponent(svg);
  if (!favicon) {
    favicon = document.createElement('link');
    favicon.rel = 'icon';
    favicon.type = 'image/svg+xml';
    favicon.sizes = 'any';
    favicon.href = href;
    document.head.appendChild(favicon);
  } else if (favicon.href !== href) {
    favicon.href = href;
  }
}
function applyTheme() {
  const pref = previewId || C.getTheme(), res = C.resolveTheme(pref), r = document.documentElement;
  r.setAttribute('data-theme', res); r.setAttribute('data-theme-pref', pref); r.style.colorScheme = res === 'light' ? 'light' : 'dark';
  let hasAccount = !!auth.currentUser;
  if (!authReady && !hasAccount) {
    try { hasAccount = !!localStorage.getItem(UID_KEY); } catch (e) {}
  }
  updateFavicon(previewId || hasAccount ? res : C.resolveTheme('system'));
  emit('theme', { pref, resolved: res, preview: !!previewId });
}
C.setTheme = id => {
  const t = themeOf(id); if (!t) return { ok: false, code: 'unknown' };
  if (!C.isThemeOwned(id)) return { ok: false, code: 'locked' };
  S.theme = id; clearTimeout(previewT); if (previewId) { previewId = ''; emit('preview', { id: '', reason: 'apply' }); }
  saveSettings(); applyTheme(); return { ok: true, code: 'applied', id };
};
C.previewTheme = id => {
  if (!themeOf(id)) return { ok: false, code: 'unknown' };
  clearTimeout(previewT); previewId = id; applyTheme();
  const guest = !auth.currentUser;
  if (guest) previewT = setTimeout(() => C.endPreview('timeout'), 10000);
  emit('preview', { id, guest, ms: guest ? 10000 : 0 }); return { ok: true, code: 'preview', guest };
};
C.endPreview = reason => {
  if (!previewId) return; clearTimeout(previewT); previewId = ''; applyTheme(); emit('preview', { id: '', reason: reason || 'end' });
};
C.buyTheme = async id => {
  const t = themeOf(id); if (!t || t.free) return { ok: false, code: 'unknown' };
  const uid = auth.currentUser?.uid;
  if (!uid) return { ok: false, code: 'login' };
  if (!isGemAmount(t.price)) return { ok: false, code: 'error' };
  const price = t.price;
  let alreadyOwned = false;
  try {
    const result = await runTransaction(ref(db, 'users/' + uid), profile => {
      alreadyOwned = !!profile?.ownedThemes?.[id];
      if (profile === null) return null; // Firebase may retry with the server profile.
      if (!alreadyOwned) {
        const gems = nextGemBalance(profile.gems, -price);
        if (gems === undefined) return;
        profile.gems = gems;
        profile.ownedThemes = { ...profile.ownedThemes, [id]: true };
      }
      profile.settings = { ...profile.settings, theme: id };
      return profile;
    }, { applyLocally: false });
    const profile = result.snapshot.val();
    if (!result.committed || !profile) {
      if (profile && nextGemBalance(profile.gems, 0) < price) return { ok: false, code: 'gems', price };
      return { ok: false, code: 'error' };
    }
    // The profile listener synchronizes the confirmed purchase, balance and theme.
    if (auth.currentUser?.uid === uid) C.endPreview('apply');
    return alreadyOwned ? { ok: true, code: 'owned', id } : { ok: true, code: 'bought', id, price };
  } catch (e) { return { ok: false, code: 'error' }; }
};
function themeAuthChanged(user) {
  authReady = true;
  try { if (user) localStorage.setItem(UID_KEY, user.uid); else localStorage.removeItem(UID_KEY); } catch (e) {}
  applyTheme();
}
function initTheme() {
  const names = { bg: '--bg', bgd: '--bg-d', border: '--border', mut: '--mut', panel: '--panel', box: '--box', sec: '--sec', acc: '--acc', txt: '--txt', dng: '--dng', btn: '--btn', btnTxt: '--btn-txt', cardBd: '--card-bd', glow: '--glow', nav: '--nav', page: '--page', ok: '--ok', link: '--link' };
  const st = document.createElement('style'); st.id = 'club-themes';
  st.textContent = Object.entries(C.PALETTES).map(([id, p]) => `:root[data-theme="${id}"]{${Object.entries(names).map(([k, v]) => `${v}:${p[k]}`).join(';')}}`).join('\n');
  document.head.appendChild(st);
  if (window.matchMedia) {
    const mq = matchMedia('(prefers-color-scheme: dark)'), on = () => {
      if ((previewId || C.getTheme()) === 'system') applyTheme();
      else if (!previewId && !auth.currentUser) updateFavicon(C.resolveTheme('system'));
    };
    if (mq.addEventListener) mq.addEventListener('change', on); else if (mq.addListener) mq.addListener(on);
  }
  applyTheme();
}

applyColor(S.color); initTheme();
C.auth = auth; C.db = db;
window.ClubCore = C;
