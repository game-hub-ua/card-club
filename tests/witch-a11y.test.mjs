import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {focusAvailable,restoreFocus,keepUpdatedFocus,toolbarButtons,rovingIndex,cardFocusIndex,setRovingFocus} from '../witch-spark/focus-policy.mjs';
import {CATEGORIES,words,preferences,formatNote,selectedText,publicEvent,privateEvents} from '../witch-spark/voice-events.mjs';
function model(){
 const doc={contains:e=>!!e?.connected,activeElement:null};
 const el=(name)=>({name,connected:true,disabled:false,hidden:false,tabIndex:-1,attrs:{},classList:{toggle(){}},setAttribute(k,v){this.attrs[k]=v;},focus(){if(!this.disabled)doc.activeElement=this;},closest(){return this.hidden?this:null;},getClientRects(){return this.hidden?[]:[1];}});
 const zone=(children)=>({children,contains:e=>children.includes(e),querySelectorAll:()=>children,querySelector:q=>q.includes('tabindex')?children.find(e=>e.tabIndex===0):children[0]});
 doc.body=el('body');doc.documentElement=el('html');doc.activeElement=doc.body;
 return {doc,el,zone};
}
test('Roving focus skips native-disabled controls, includes readable aria-disabled cards and wraps',()=>{
 const {doc,el,zone}=model(),a=el('a'),b=el('b'),c=el('c'),z=zone([a,b,c]);
 b.disabled=true;c.setAttribute('aria-disabled','true');
 assert.deepEqual(toolbarButtons(doc,z),[a,c]);assert.equal(setRovingFocus(doc,z,b,true),a);
 assert.equal(setRovingFocus(doc,z,c,true),c);assert.deepEqual([a,b,c].map(x=>x.tabIndex),[-1,-1,0]);
 assert.equal(rovingIndex(2,1,1),0);assert.equal(rovingIndex(2,0,-1),1);assert.equal(rovingIndex(0,0,1),-1);
});
test('Card focus follows stable card ID and selects nearest surviving card',()=>{
 const cards=[{id:'a'},{id:'b'}];
 assert.equal(cardFocusIndex(cards,'b',0),1);assert.equal(cardFocusIndex(cards,'gone',4),1);
 assert.equal(cardFocusIndex([], 'b',1),-1);
});
test('Detached focused button restores focus only when focus has not moved elsewhere',()=>{
 const {doc,el,zone}=model(),old=el('old'),next=el('next'),other=el('other'),z=zone([next]);
 old.connected=false;doc.activeElement=doc.body;
 keepUpdatedFocus(doc,old,z,next,true);assert.equal(doc.activeElement,next);
 other.focus();keepUpdatedFocus(doc,old,z,next,true);assert.equal(doc.activeElement,other);
});
const html=fs.readFileSync(new URL('../games/witch.html',import.meta.url),'utf8');
function pairFixture(){
 const {doc,el,zone}=model(),cards=[el('card0'),el('card1'),el('card2'),el('card3')],pair=el('pair'),h=el('heading');
 cards[0].tabIndex=0;
 const ids={'g-hand':zone(cards),'g-acts':zone([pair]),'b-pair':pair,'h-game':h};
 const acts=[],messages=[];
 const ctx=vm.createContext({document:doc,$:id=>ids[id],G:{p:[{hand:[{v:7,suit:'s'},{v:7,suit:'h'},{v:12,suit:'s'},{v:12,suit:'h'}]}]},ME:0,selA:null,selB:null,canDisc:()=>true,restoreFocus,setRovingFocus,CLUB:null,ROOM:null,HOST:false,commonSolo:()=>false,m:k=>k,say:k=>messages.push(k),actPair:(...a)=>acts.push(a)});
 const src=html.match(/^const isWitch = .*$/m)[0]+'\n'+html.match(/^const canPair = .*$/m)[0]+'\n'+html.slice(html.indexOf('function refreshPairSelection'),html.indexOf('const myHand'))+'\n'+html.match(/^const myHand = .*$/m)[0]+'\n'+html.slice(html.indexOf('function tapCard'),html.indexOf('function doDraw'));
 vm.runInContext(src,ctx);return {ctx,doc,cards,pair,acts,messages};
}
test('Actual manual pair handlers select matching cards, focus action and submit once',()=>{
 const {ctx,doc,cards,pair,acts}=pairFixture();ctx.tapCard(0);assert.equal(pair.disabled,true);ctx.tapCard(1);
 assert.equal(pair.disabled,false);assert.equal(doc.activeElement,pair);ctx.doPair();
 assert.deepEqual(acts,[[0,0,1]]);assert.equal(doc.activeElement,cards[0]);ctx.doPair();assert.equal(acts.length,1);
});
test('Actual manual pair handlers reject pairing the Witch and mismatched ranks',()=>{
 const {ctx,pair,acts,messages}=pairFixture();ctx.tapCard(0);ctx.tapCard(3);assert.equal(pair.disabled,true);
 assert.equal(messages.at(-1),'pairBad');ctx.tapCard(2);assert.equal(messages.at(-1),'pairWitch');
 ctx.doPair();assert.equal(acts.length,0);
});
for(const lang of ['uk','en','ru','de'])test('Narration '+lang+': settings and private card visibility',()=>{
 const labels=words(lang).slice(2,17);assert.equal(labels.length,CATEGORIES.length);assert.equal(new Set(labels).size,15);assert.ok(labels.every(Boolean));
 const c=viewer=>({viewer,lang,t:(...a)=>a.join(':'),name:i=>'Player'+i,cardName:c=>c,rankName:r=>r,countName:String});
 const note={e:{type:'draw',actor:0,target:1,card:'SECRET-CARD'}};
 const own=formatNote(note,c(0)),target=formatNote(note,c(1)),other=formatNote(note,c(2));
 assert.equal(own.category,'ownDraw');assert.match(own.text,/SECRET-CARD/);assert.equal(target.category,'fromMe');assert.equal(other.category,'otherDraw');
 assert.doesNotMatch(target.text+other.text,/SECRET-CARD/);assert.doesNotMatch(JSON.stringify(publicEvent(note.e)),/SECRET-CARD/);
 assert.deepEqual(Object.keys(privateEvents([note],[{uid:'actor'},{uid:'target'}],1,'g')).sort(),['actor','target']);
 assert.deepEqual(privateEvents([note],[{uid:'actor'},{uid:'target'}],1,'g').target.items[0],{witchTaken:false});
 assert.doesNotMatch(formatNote({k:'draw',t:'SECRET-CARD'},c(2)).text,/SECRET-CARD/);
 const pair={e:{type:'pair',actor:0,count:1,rank:'SECRET-RANK'}};
 assert.match(formatNote(pair,c(0)).text,/SECRET-RANK/);assert.doesNotMatch(formatNote(pair,c(2)).text,/SECRET-RANK/);
 const off=preferences({cats:Object.fromEntries(CATEGORIES.map(k=>[k,false]))});
 assert.equal(selectedText([own,target,other],off),'');assert.ok(selectedText([own,target,other],preferences()).includes('SECRET-CARD'));
 assert.equal(formatNote({e:{type:'greeting'}},c(0)).category,'greeting');
});
