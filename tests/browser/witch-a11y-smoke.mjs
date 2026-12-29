// Browser smoke test of actual Witch DOM/UI; the ClubCore and Firebase transport
// are replaced with explicit fixtures. Never connects to production.
// Run: PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node tests/browser/witch-a11y-smoke.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE?pathToFileURL(process.env.PLAYWRIGHT_MODULE).href:'playwright');
const root=fileURLToPath(new URL('../../',import.meta.url));
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json'};
const server=createServer(async(req,res)=>{
 try{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  const file=path.resolve(root,'.'+pathname);
  if(!file.startsWith(root)){res.writeHead(403).end();return;}
  const data=await readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(data);
 }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const fixture=`
import {getStakeConfig,isValidStake,getQuickStakes,getPaidActionCost} from '/game-registry.mjs';
let lang='uk',dict={},events={},room=null,roomPath=null;
const uid='fixture-user',profile={gems:60,nickname:'Tester'},subs=new Map();
const copy=x=>structuredClone(x),snap=v=>({val:()=>copy(v??null)}),notify=()=>{for(const [p,fs] of subs)if(p===roomPath)for(const f of fs)f(snap(room));};
const core={user:{uid},auth:{currentUser:{uid}},profile,
 witchClubPreviewEnabled:true,witchOnlineEnabled:true,witchServiceEnabled:true,
 getLang:()=>lang,setLang:v=>{lang=v;(events.lang||[]).forEach(f=>f(v));},
 addI18n:d=>{dict=d;},t:(k,...a)=>String(dict[lang]?.[k]??k).replace(/\\{(\\d)\\}/g,(_,i)=>a[i]),
 applyI18n:root=>{document.documentElement.lang=lang;root.querySelectorAll('[data-k]').forEach(e=>e.textContent=core.t(e.dataset.k));},
 on:(e,f)=>(events[e]||=[]).push(f),
 settings:()=>({sfx:false,voice:'off'}),say:()=>{},clearNarration:()=>{},canSpeak:()=>false,voiceInfo:()=>null,
 rankLabel:c=>String(c?.v??c),registerGameShortcuts:()=>{},getAvatar:()=>'',levelInfo:()=>({rank:'beginner'}),
 isValidRoomCode:v=>/^\\d{6}$/.test(v),getStakeConfig,isValidStake,getQuickStakes,getPaidActionCost,
 paidActions:{inspectSolo:async()=>({state:null,checkpoint:null,pending:[]}),pending:()=>[]},
 rtdb:{db:{},ref:(_,p)=>p,get:async p=>snap(p===roomPath?room:p==='users/'+uid?profile:null),
 onValue:(p,f)=>{if(!subs.has(p))subs.set(p,new Set());subs.get(p).add(f);queueMicrotask(()=>f(snap(p===roomPath?room:null)));return()=>subs.get(p).delete(f);},
 set:async()=>{},update:async()=>{}},
 stakes:{context:(game,room,uid)=>({game,room,uid,clientId:crypto.randomUUID()}),
 create:async(c,meta,nick)=>{roomPath='rooms/witch/'+c.room;room={protocol:'club-stakes-v1',host:uid,meta,stakeRound:{host:uid,phase:'lobby',seats:{0:{uid,nick}}}};return {committed:true,snapshot:snap(room)};},
 draftBet:async(c,amount)=>{room.stakeRound.lobbyBet={amount,confirmed:true};notify();return {committed:true,snapshot:snap(room)};},
 fillOne:async()=>{let i=Object.keys(room.stakeRound.seats).length;room.stakeRound.seats[i]={bot:true,nick:'Bot '+i};notify();return {committed:true,snapshot:snap(room)};},
 fill:async()=>{while(Object.keys(room.stakeRound.seats).length<room.meta.k){let i=Object.keys(room.stakeRound.seats).length;room.stakeRound.seats[i]={bot:true,nick:'Bot '+i};}notify();return {committed:true,snapshot:snap(room)};},
 drive:()=>{},stop:()=>{},close:()=>{},ownsHost:()=>false},
 witchShopCall:async()=>({})};
window.ClubCore=core;
window.fixtureProfile=()=>{(events.profile||[]).forEach(f=>f(profile));};
`;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
let failures=0;
try{
 for(const lang of ['uk','en','ru','de']){
  const page=await browser.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.route('**/*',async r=>{
   const u=new URL(r.request().url());
   if(u.origin===origin&&u.pathname==='/club-core.js')return r.fulfill({contentType:'text/javascript',body:fixture});
   if(u.origin===origin)return r.continue();
   if(u.origin==='https://www.gstatic.com'&&u.pathname.endsWith('firebase-database.js'))return r.fulfill({contentType:'text/javascript',body:'export const onDisconnect=()=>({set:async()=>{},cancel:async()=>{}});'});
   return r.abort();
  });
  const focus=()=>page.evaluate(()=>document.activeElement?.id);
  const check=(ok,message)=>{assert.ok(ok,lang+': '+message);console.log('PASS '+lang+' '+message);};
  try{
   await page.goto(origin+'/games/witch.html?club020a=1');
   await page.locator('#table-modal').waitFor({state:'visible'});
   check(await focus()==='tb-h','initial modal heading focus');
   // Initial close must return to an actionable visible control, not BODY.
   await page.keyboard.press('Escape');
   check(['b-open-tbl','btn-tbl'].includes(await focus()),'initial close restores actionable focus');
   await page.locator('#o-lng').selectOption(lang);
   await page.locator('#btn-tbl').click();check(await focus()==='tb-h','open restores heading');
   await page.locator('#tab-bots').focus();await page.keyboard.press('ArrowRight');
   check(await focus()==='tab-online'&&await page.locator('#tab-online').getAttribute('aria-selected')==='true','keyboard tabs switch');
   await page.locator('#b-show-create').click();check(await focus()==='tb-h','create heading focus');
   await page.locator('#o-cpl').selectOption('6');await page.locator('#o-clv').selectOption('3');
   check((await page.locator('#create-total').textContent()).includes('6')&&(await page.locator('#create-min').textContent()).includes('5'),'create summary and minimum');
   await page.locator('#b-back-create').click();await page.locator('#b-show-join').click();
   check(await focus()==='tb-h'&&await page.locator('label[for=o-code]').textContent()!=='','join heading and labeled input');
   await page.locator('#b-back-join').click();await page.locator('#b-show-create').click();
   await page.locator('#b-create').click();await page.locator('#on-lobby').waitFor({state:'visible'});
   check(await page.locator('#lobby-seats li').count()===6,'six seats rendered');
   const quick=page.locator('#quick-bets button[data-bet="25"]');await quick.click();
   check(await page.locator('#i-bet').inputValue()==='25'&&await quick.getAttribute('aria-pressed')==='true','quick stake selected and announced');
   await page.evaluate(()=>window.fixtureProfile());check(await page.evaluate(()=>document.activeElement?.dataset.bet)==='25','profile updates retain quick-stake focus');
   await page.locator('#b-bet').click();await page.waitForTimeout(30);
   check((await page.locator('#room-ready').textContent()).includes('1/6'),'confirmed stake readiness');
   check(await focus()!=='','confirm does not lose keyboard focus');
   await page.locator('#b-addbot').click();await page.waitForTimeout(30);
   check((await page.locator('#room-ready').textContent()).includes('2/6'),'add one bot');
   await page.locator('#b-fill').click();await page.waitForTimeout(30);
   check((await page.locator('#room-ready').textContent()).includes('6/6'),'fill remaining bots');
   check(await page.locator('#room-ready').getAttribute('role')==='status','ready status has semantic announcement');
   check(errors.length===0,'no uncaught UI errors');
  }catch(e){failures++;console.error('FAIL '+lang+' '+e.message,errors); }
  finally{await page.close();}
 }
}finally{await browser.close();await new Promise(r=>server.close(r));}
if(failures)process.exitCode=1;
