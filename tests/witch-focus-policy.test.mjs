import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreFocus,keepUpdatedFocus} from '../witch-spark/focus-policy.mjs';
const dom=()=>{
 const doc={contains:el=>el.connected,activeElement:null};
 const el=(name)=>({name,connected:true,disabled:false,hidden:false,focus(){doc.activeElement=this;},closest(){return this.hidden?this:null;},getClientRects(){return this.hidden?[]:[1];}});
 doc.body=el('body');doc.documentElement=el('html');doc.activeElement=doc.body;
 return {doc,el};
};
test('Closing initial dialog selects visible opening control, not BODY',()=>{
 const {doc,el}=dom(),button=el('table');
 assert.equal(restoreFocus(doc,doc.body,button),button);assert.equal(doc.activeElement,button);
});
test('Close returns to prior visible trigger; stale or hidden trigger falls back',()=>{
 const {doc,el}=dom(),trigger=el('open'),fallback=el('table');
 restoreFocus(doc,trigger,fallback);assert.equal(doc.activeElement,trigger);
 trigger.hidden=true;restoreFocus(doc,trigger,fallback);assert.equal(doc.activeElement,fallback);
 trigger.hidden=false;trigger.connected=false;restoreFocus(doc,trigger,fallback);assert.equal(doc.activeElement,fallback);
});
test('A disabled stake button losing focus moves to lobby status, without stealing other focus',()=>{
 const {doc,el}=dom(),bet=el('bet'),status=el('status'),other=el('other'),container={contains:e=>e===bet};
 bet.focus();keepUpdatedFocus(doc,bet,container,status);assert.equal(doc.activeElement,bet);
 bet.disabled=true;doc.activeElement=doc.body;
 keepUpdatedFocus(doc,bet,container,status);assert.equal(doc.activeElement,status);
 other.focus();keepUpdatedFocus(doc,bet,container,status);assert.equal(doc.activeElement,other);
});
