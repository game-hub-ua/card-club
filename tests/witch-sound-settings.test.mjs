import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {SOUND_EVENTS,DEFAULT_SOUNDS,normalizeSoundSettings,sameSoundSettings,changeSoundSettings,profileSoundSettings,playbackSound,witchTransferSound,viewerEvent} from '../witch-spark/sound-settings.mjs';
import {planAction} from '../witch-spark/profile-actions.mjs';
import {catalog} from '../witch-spark/witch-shop-catalog.mjs';
import {privateEvents,publicEvent} from '../witch-spark/voice-events.mjs';
import {legacyWitchCallAllowed} from '../witch-spark/release-policy.mjs';
const owned=['328243','701358','707058','trap'];
const original={gems:70,gameResults:{witch:{old:{result:'win'}}},witchSounds:{owned:Object.fromEntries(owned.map(id=>[id,true]))},gemOperations:{test:{status:'paid'}}};
const config=()=>normalizeSoundSettings({},owned);
test('13 event configuration and legacy array mapping',()=>{
 const s=normalizeSoundSettings({assign:[...DEFAULT_SOUNDS.slice(0,11),'701358','707058']},owned);
 assert.equal(SOUND_EVENTS.length,13);assert.equal(s.assign['witch-self'],'701358');assert.equal(s.assign['witch-other'],'707058');
 assert.equal(s.assign.shuffle,DEFAULT_SOUNDS[0]);assert.equal(s.vol.shuffle,100);
});
test('Save and reload account audio preferences via real transaction plan; preserve gems, inventory, receipts, results',()=>{
 const s=config();s.assign.shuffle='328243';s.assign['witch-self']='701358';s.assign['witch-other']='701358';s.vol.shuffle=25;s.master=80;
 const plan=planAction('witchSoundSettingsSave',{settings:s});
 const p=plan.change(original);assert.ok(p);assert.deepEqual(p,{...original,witchSounds:{...original.witchSounds,settings:s}});
 assert.equal(original.witchSounds.settings,undefined);assert.equal(p.gems,original.gems);
 assert.deepEqual(plan.finish(p,true).soundSettings,s);
 assert.deepEqual(planAction('witchSoundShop').finish(p).soundSettings,s);
 const reordered=JSON.parse(JSON.stringify(p));reordered.witchSounds.settings.assign=Object.fromEntries(Object.entries(s.assign).reverse());
 assert.ok(sameSoundSettings(plan.finish(reordered,true).soundSettings,s));
 assert.deepEqual(plan.change(p),p);
 assert.ok(legacyWitchCallAllowed(true,'witchSoundSettingsSave'));
});
test('Reject unowned, nonelite on Witch event, invalid volume and unconfirmed transaction',()=>{
 for(const [k,id] of [['shuffle','99999'],['shuffle','335906'],['witch-self','328243']]){
  const s=config();s.assign[k]=id;assert.equal(changeSoundSettings(original,s),undefined);
  assert.throws(()=>planAction('witchSoundSettingsSave',{settings:s}).finish(original,false));
 }
 const s=config();s.vol.shuffle=101;assert.equal(changeSoundSettings(original,s),undefined);
 assert.throws(()=>planAction('witchSoundSettingsSave',{}).finish(original,false));
});
test('Select same sound for separate events; mute independently; profile isolation on account change',()=>{
 const s=config();s.assign['witch-self']='701358';s.assign['witch-other']='701358';
 let p=changeSoundSettings(original,s);assert.equal(profileSoundSettings(p).assign['witch-other'],'701358');
 s.assign['witch-self']='mute';p=changeSoundSettings(p,s);
 assert.equal(playbackSound(profileSoundSettings(p),'witch-self',owned).muted,true);
 assert.equal(playbackSound(profileSoundSettings(p),'witch-other',owned).id,'701358');
 assert.equal(profileSoundSettings({gems:1}).assign['witch-other'],'default');
 assert.equal(playbackSound(s,'witch-other',[]).fallback,true);
});
test('Owned sound URL, all trap variants, volume, mute, and master disable',()=>{
 const s=config();s.master=80;s.collection=50;s.vol.shuffle=25;s.assign.shuffle='328243';
 assert.equal(playbackSound(s,'shuffle',owned).gain,.1);
 assert.equal(playbackSound(s,'shuffle',owned).url,catalog.find(p=>p.id==='328243').clips[0].url);
 for(const [id,index] of [['trap',0],['536808',1],['644400',2]]){
  s.assign['witch-self']=id;assert.equal(playbackSound(s,'witch-self',owned).url,catalog.find(p=>p.id==='trap').clips[index].url);
 }
 s.vol.shuffle=0;assert.ok(playbackSound(s,'shuffle',owned).muted);
 s.enabled=false;assert.ok(playbackSound(s,'witch-self',owned).muted);
});
test('All catalog audio paths exist in the supplied source',()=>{
 for(const p of catalog)for(const c of p.clips)assert.ok(fs.existsSync(new URL(c.url.replace('../sounds/','../sounds/'),new URL('../games/',import.meta.url))),c.url);
});
test('Witch transfer is private: actor knows card, target only transfer flag, third receives neither',()=>{
 const players=[{uid:'a'},{uid:'b'},{uid:'c'}],e={type:'draw',actor:0,target:1,card:'s12'},pub=publicEvent(e);
 assert.deepEqual(pub,{type:'draw',actor:0,target:1});
 const v=privateEvents([{e}],players,7,'round');assert.deepEqual(v.a.items[0],{card:'s12'});assert.deepEqual(v.b.items[0],{witchTaken:true});assert.equal(v.c,undefined);
 assert.equal(witchTransferSound(viewerEvent(pub,v.a.items[0],0),0),'witch-self');
 assert.equal(witchTransferSound(viewerEvent(pub,v.b.items[0],1),1),'witch-other');
 assert.equal(witchTransferSound(viewerEvent(pub,v.a.items[0],2),2),null);
 assert.equal(witchTransferSound({...e,card:'h12'},0),null);
 assert.equal(witchTransferSound(e,1),'witch-other');assert.equal(witchTransferSound(e,2),null);
});
test('Actual playNotes triggers shuffle and proper personal Witch sound, plus pair; no unrelated Witch sound',()=>{
 const html=fs.readFileSync(new URL('../games/witch.html',import.meta.url),'utf8');
 const src=html.slice(html.indexOf('function playNotes('),html.indexOf('function step('));
 const calls=[],ctx=vm.createContext({witchTransferSound,ME:0,G:{gid:'round'},CC:{user:{uid:'u'}},window:{witchPlayEvent:k=>calls.push(k)},sfx:k=>calls.push(k),showReveal:()=>calls.push('reveal'),setTimeout:f=>f()});
 vm.runInContext(src,ctx);
 ctx.playNotes([{k:'shuf',e:{type:'shuffle',actor:0}}]);assert.deepEqual(calls.splice(0),['shuf']);
 ctx.playNotes([{k:'draw',e:{type:'draw',actor:0,target:1,card:'s12'}},{k:'pair'}]);assert.deepEqual(calls.splice(0),['draw','witch-self','reveal','pair']);
 ctx.playNotes([{k:'draw',e:{type:'draw',actor:1,target:0,witchTaken:true}}]);assert.deepEqual(calls.splice(0),['draw','witch-other']);
 ctx.playNotes([{k:'draw',e:{type:'draw',actor:1,target:2,card:'s12'}}]);assert.deepEqual(calls.splice(0),['draw']);
});
