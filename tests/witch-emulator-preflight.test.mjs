import test from 'node:test';
import assert from 'node:assert/strict';
import {validateLocalConfig,rulesFingerprint,rulesWarnings,inspectConfig} from './browser/emulator-preflight.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';import path from 'node:path';
const config=()=>({database:{rules:'database.rules.json'},emulators:{database:{port:9000,host:'127.0.0.1'},auth:{port:9099,host:'localhost'}}});
test('Emulator preflight accepts only explicit loopback Auth/RTDB config; does not configure production',()=>{
 assert.deepEqual(validateLocalConfig(config()),[]);
 assert.ok(validateLocalConfig({}).length);
 const c=config();c.emulators.auth.host='0.0.0.0';assert.ok(validateLocalConfig(c).some(x=>x.includes('loopback')));
 c.emulators.database.port=9999;assert.ok(validateLocalConfig(c).some(x=>x.includes('9000')));
});
test('Read-only fingerprint identifies exact rules bytes and warns about clearly closed old snapshot',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'witch-preflight-'));
 try{
  const file=path.join(dir,'firebase.json');await writeFile(file,JSON.stringify(config()));
  const rules=JSON.stringify({rules:{'.write':false,users:{'$uid':{settings:{'.write':true}}}}});
  await writeFile(path.join(dir,'database.rules.json'),rules);
  const result=await inspectConfig(file);assert.equal(result.sha256,rulesFingerprint(rules));assert.equal(result.warnings.length,1);
  assert.notEqual(rulesFingerprint(rules+' '),result.sha256);
  assert.deepEqual(rulesWarnings({rules:{rooms:{'.write':true}}}),[]);
 }finally{await rm(dir,{recursive:true,force:true});}
});
