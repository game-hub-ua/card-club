// Execute the actual settings module against an in-memory DOM/API proxy, not Firebase.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as sounds from '../witch-spark/sound-settings.mjs';
import {catalog,groups,quote} from '../witch-spark/witch-shop-catalog.mjs';
import {planAction} from '../witch-spark/profile-actions.mjs';
const locales=JSON.parse(fs.readFileSync(new URL('../games/witch-locales.js',import.meta.url),'utf8').replace(/^export const locales = /,'').trim().replace(/;$/,''));
const source=fs.readFileSync(new URL('../games/witch-shop-preview.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
function fixture({lang='uk',backend,account='a',loaded=true}){
 const doc={activeElement:null};
 class E{
  constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this.style={setProperty(){}};this.classList={add(){}};this.dataset={};this.events={};this.value='';this.id='';this.open=false;this.hidden=false;this.checked=false;this.textContent='';}
  setAttribute(k,v){this.attrs[k]=String(v)}
  getAttribute(k){return this.attrs[k]??null}
  append(...els){for(const e of els){if(e.parentNode)e.parentNode.children=e.parentNode.children.filter(x=>x!==e);e.parentNode=this;this.children.push(e);}}
  replaceChildren(...els){for(const e of this.children)e.parentNode=null;this.children=[];this.append(...els)}
  contains(e){return this===e||this.children.some(x=>x.contains(e))}
  get nextElementSibling(){return this.parentNode?.children[this.parentNode.children.indexOf(this)+1]}
  addEventListener(k,f){(this.events[k]??=[]).push(f)}
  dispatchEvent(e){this['on'+e.type]?.(e);for(const f of this.events[e.type]||[])f(e)}
  focus(){doc.activeElement=this}
  showModal(){this.open=true}
  close(){this.open=false;this.dispatchEvent({type:'close'})}
  add(e){this.append(e)}
  querySelector(s){return walk(this).find(e=>e.tagName===s.toUpperCase())||null}
  querySelectorAll(s){return walk(this).filter(e=>e.tagName===s.toUpperCase())}
 }
 const walk=e=>[e,...e.children.flatMap(walk)];
 doc.body=new E('body');doc.head=new E('head');doc.createElement=t=>new E(t);
 doc.getElementById=id=>walk(doc.body).find(e=>e.id===id)||null;
 const make=(id,t='button',value='')=>{const e=new E(t);e.id=id;e.value=value;doc.body.append(e);return e};
 make('o-lng','select',lang);make('extra-shop');make('extra-settings');make('extra-collection');make('btn-tbl');make('gem','span');
 make('card-size','select','2');make('narration-panel','section');make('extra-config','section');make('narration-save');make('narration-open');make('table-board','section');
 const listeners={},store=new Map(),played=[],calls=[];
 const notify=(e,p)=>(listeners[e]||[]).forEach(f=>f(p));
 const core={user:{uid:account},profile:loaded?structuredClone(backend[account]):null,on:(e,f)=>(listeners[e]??=[]).push(f),settings:()=>({sfx:true}),
  async witchShopCall(name,data){
   calls.push(name);
   if(core.fail)throw Error('offline');
   const u=core.user.uid,plan=planAction(name,data),previous=backend[u];
   if(plan.read)return plan.finish(previous);
   const next=plan.change(previous);if(next)backend[u]=structuredClone(next);
   core.profile=structuredClone(backend[u]);notify('profile',core.profile);
   return plan.finish(backend[u],!!next);
  }};
 const win={ClubCore:core};
 const Audio=class{constructor(url){this.url=url;this.volume=1}play(){played.push({url:this.url,volume:this.volume});return Promise.resolve()}pause(){}};
 const context=vm.createContext({window:win,...sounds,eventKeys:sounds.SOUND_EVENTS,defaults:sounds.DEFAULT_SOUNDS,document:doc,locales,catalog,groups,quote,
  effectTitle:()=>'',effectCards(){},professional(){},fullQuote(){},restoreFocus:(_d,x,y)=>{(x||y)?.focus();return true},keepUpdatedFocus(){},
  localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},structuredClone,
  Audio,fetch:()=>Promise.reject(Error('no optional assets')),confirm:()=>true,Event:class{constructor(type){this.type=type}},Option:class extends E{constructor(text,value){super('option');this.textContent=text;this.value=String(value)}},setTimeout:f=>f(),console});
 vm.runInContext(source,context);
 const dialog=()=>doc.getElementById('witch-shop-015c'),elements=()=>walk(dialog()),boxes=()=>elements().filter(e=>e.tagName==='INPUT'&&e.type==='checkbox'),select=()=>elements().find(e=>e.tagName==='SELECT'), button=id=>doc.getElementById(id);
 const chooseEvent=i=>{const e=select();e.value=String(i);e.onchange()};
 const boxFor=id=>{const name=locales[lang].products['sound-'+id]?.name;return boxes().find(e=>e.getAttribute('aria-label')?.includes(name))};
 return {doc,core,win,played,calls,dialog,elements,boxFor,chooseEvent,store,open:()=>button('extra-settings').onclick(),save:()=>button('witch-save-settings').onclick(),
  profile:()=>{core.profile=structuredClone(backend[core.user.uid]);notify('profile',core.profile)},switchTo:u=>{core.user={uid:u};core.profile=null;notify('auth',core.user);core.profile=structuredClone(backend[u]);notify('profile',core.profile)}};
}
const users=()=>({a:{gems:70,witchSounds:{owned:{'328243':true,'701358':true,'707058':true,trap:true}}},b:{gems:25}});
async function tick(){await new Promise(r=>setImmediate(r));}
for(const lang of ['uk','en','de','ru'])test('Actual sound settings DOM proxy: '+lang+' checkbox, keyboard focus, save, reload and playback',async()=>{
 const backend=users(),a=fixture({lang,backend});a.open();await tick();
 const first=a.boxFor('328243');assert.ok(first, 'purchased sound shown');
 first.focus();first.checked=true;first.onchange();assert.equal(a.doc.activeElement,first);assert.equal(first.checked,true);assert.match(first.getAttribute('aria-label'),/./);
 assert.equal(a.boxFor('242502').checked,false);
 a.chooseEvent(11);const self=a.boxFor('701358');self.checked=true;self.onchange();
 a.chooseEvent(12);const other=a.boxFor('707058');other.checked=true;other.onchange();
 a.chooseEvent(11);assert.equal(a.boxFor('701358').checked,true);
 await a.save();assert.equal(a.dialog().open,false);assert.equal(backend.a.gems,70);
 assert.equal(backend.a.witchSounds.settings.assign.shuffle,'328243');
 assert.equal(backend.a.witchSounds.settings.assign['witch-self'],'701358');assert.equal(backend.a.witchSounds.settings.assign['witch-other'],'707058');
 const b=fixture({lang,backend});b.open();await tick();assert.equal(b.boxFor('328243').checked,true);
 b.chooseEvent(12);assert.equal(b.boxFor('707058').checked,true);
 assert.equal(b.win.witchPlayEvent('shuffle'),true);assert.ok(b.played.at(-1).url.includes('328243'));
 b.win.witchPlayEvent('witch-self');assert.ok(b.played.at(-1).url.includes('701358'));
 b.win.witchPlayEvent('witch-other');assert.ok(b.played.at(-1).url.includes('707058'));
 const box=b.boxFor('707058');box.checked=false;box.onchange();await b.save();
 const n=b.played.length;assert.ok(b.win.witchPlayEvent('witch-other'));assert.equal(b.played.length,n);
 assert.equal(backend.a.witchSounds.settings.assign['witch-self'],'701358');
});
test('Late profile delivery populates an open settings dialog; failed save keeps draft, retry confirms',async()=>{
 const backend=users(),a=fixture({backend,loaded:false});a.core.fail=true;a.open();await tick();
 assert.equal(a.boxFor('328243'),undefined);a.core.fail=false;a.profile();assert.ok(a.boxFor('328243'));
 const box=a.boxFor('328243');box.checked=true;box.onchange();a.core.fail=true;await a.save();
 assert.equal(a.dialog().open,true);assert.equal(a.boxFor('328243').checked,true);assert.equal(backend.a.witchSounds.settings,undefined);
 a.core.fail=false;await a.save();assert.equal(backend.a.witchSounds.settings.assign.shuffle,'328243');
 a.switchTo('b');a.open();await tick();assert.equal(a.boxFor('328243'),undefined);
 a.win.witchPlayEvent('shuffle');assert.ok(a.played.at(-1).url.includes('riffle'));
 assert.equal(backend.b.gems,25);
});
