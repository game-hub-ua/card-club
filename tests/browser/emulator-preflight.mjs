// Read-only local acceptance preflight. Does not start or modify any service,
// Firebase rules, or database. No requests to external addresses.
import {readFile,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createConnection} from 'node:net';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
export const LOCAL_PORTS=Object.freeze({site:8080,database:9000,auth:9099});
export function validateLocalConfig(config){
 const issues=[];
 for(const service of ['database','auth']){
  const setting=config?.emulators?.[service];
  if(!setting||setting.port!==LOCAL_PORTS[service])issues.push(service+' emulator must explicitly use port '+LOCAL_PORTS[service]);
  if(setting?.host&&!['127.0.0.1','localhost','::1'].includes(setting.host))issues.push(service+' host not loopback');
 }
 if(typeof config?.database?.rules!=='string'||!config.database.rules.trim())issues.push('database.rules path is missing');
 return issues;
}
export function rulesFingerprint(bytes){return createHash('sha256').update(bytes).digest('hex');}
// Only diagnose an unambiguous restrictive snapshot; this is not a rules evaluator.
export function rulesWarnings(document){
 const r=document?.rules;
 if(!r||typeof r!=='object')return ['missing rules object'];
 if(r['.write']===false&&r.users?.['$uid']?.['.write']===undefined&&r.rooms===undefined&&
    !Object.keys(r).some(k=>k.startsWith('$')))
   return ['root write denied, no rooms or whole-profile write in this snapshot; verify against the approved live rules'];
 return [];
}
export async function inspectConfig(file){
 const configPath=await realpath(file);
 const config=JSON.parse(await readFile(configPath,'utf8')),issues=validateLocalConfig(config);
 if(issues.length)return {configPath,issues};
 const rulesPath=await realpath(path.resolve(path.dirname(configPath),config.database.rules));
 const rules=await readFile(rulesPath);
 const warnings=rulesWarnings(JSON.parse(rules.toString('utf8')));
 return {configPath,rulesPath,sha256:rulesFingerprint(rules),issues,warnings};
}
export function portOpen(port){
 return new Promise(resolve=>{
  const socket=createConnection({host:'127.0.0.1',port});
  let done=false;function finish(ok){if(done)return;done=true;socket.destroy();resolve(ok);}
  socket.setTimeout(1200,()=>finish(false));socket.once('connect',()=>finish(true));socket.once('error',()=>finish(false));
 });
}
export async function preflight({file=process.env.WITCH_FIREBASE_CONFIG||'firebase.json',expectedHash=process.env.WITCH_APPROVED_RULES_SHA256}={}){
 let config;try{config=await inspectConfig(file);}catch(e){config={issues:['Unable to read explicit emulator config/rules: '+e.code],warnings:[]};}
 const ports=Object.fromEntries(await Promise.all(Object.entries(LOCAL_PORTS).map(async([name,port])=>[name,await portOpen(port)])));
 const blockers=[...config.issues];
 if(!expectedHash||!/^[a-f0-9]{64}$/i.test(expectedHash))blockers.push('An independently approved rules SHA-256 is required');
 else if(config.sha256!==expectedHash.toLowerCase())blockers.push('Rules fingerprint does not match approved snapshot');
 for(const [name,open] of Object.entries(ports))if(!open)blockers.push('Local '+name+' port '+LOCAL_PORTS[name]+' is not reachable');
 return {config,ports,blockers,ready:blockers.length===0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const result=await preflight();console.log(JSON.stringify(result,null,2));if(!result.ready)process.exitCode=1;
}
