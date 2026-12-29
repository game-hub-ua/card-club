// Legacy pure room operations used by Spark wrapper.
// Root-level debit and settlement branches are not called by the Spark client.
const min=lv=>({1:0,3:5,2:10})[lv]??Infinity;
const amountOK=(a,lv)=>Number.isSafeInteger(a)&&a>=min(lv)&&a<=1000;
const profileOK=p=>p&&Number.isSafeInteger(p.gems)&&p.gems>=0;
function roster(room){
 const k=room.meta?.k, deck=room.meta?.deck;
 if(!((deck===36&&[2,6].includes(k))||(deck===52&&k===2))||!Number.isFinite(min(room.meta.lv)))return null;
 const entries=Object.entries(room.seats||{}).filter(([,s])=>s);
 const seats=Array.from({length:k},(_,i)=>room.seats?.[i]||null);
 if(entries.some(([i])=>!/^\d+$/.test(i)||+i>=k))return null;
 const ids=seats.filter(s=>s?.uid).map(s=>s.uid);
 if(new Set(ids).size!==ids.length||!ids.includes(room.host)||seats.some(s=>s&&(!!s.uid===!!s.bot)))return null;
 return {seats,ids,full:seats.every(Boolean)};
}
const RANK_WEIGHTS=[50,20,15,10,5];
function rankedShares(pot,ranked,ids){
 const out=Object.fromEntries(ids.map(id=>[id,0])),sum=ranked.reduce((n,x)=>n+x.weight,0);
 if(!sum)return out;
 let rest=pot;
 const order=ranked.map((x,i)=>{const raw=pot*x.weight;out[x.uid]=Math.floor(raw/sum);rest-=out[x.uid];return {...x,i,remainder:raw%sum};}).sort((a,b)=>b.remainder-a.remainder||a.i-b.i);
 for(let i=0;i<rest;i++)out[order[i].uid]++;
 return out;
}
const cleanNick=p=>String(p?.nickname||'Player').slice(0,40);
function summary(room){return Object.fromEntries(['host','phase','meta','seats','roundId','economy','state','bets','payoutDone','shares','payoutPolicy'].filter(k=>room[k]!=null).map(k=>[k,room[k]]));}
function indexRoom(root,key,room,now){
 root.lobby||={};root.lobby.witch||={};
 if(room?.phase==='lobby')root.lobby.witch[key]={host:cleanNick(root.users?.[room.host]),deck:room.meta.deck,k:room.meta.k,lv:room.meta.lv,taken:Object.values(room.seats||{}).filter(Boolean).length,ts:now};
 else delete root.lobby.witch[key];
}
function transition(root,c){
 const room=root?.rooms?.['witch_'+c.code], reject=reason=>({reason});
 const key='witch_'+c.code,now=c.now||Date.now();
 if(c.action==='create'){
  if(room)return reject('collision');
  const p=root?.users?.[c.uid],m=c.meta;
  if(!profileOK(p)||!m||!((m.deck===36&&[2,6].includes(m.k))||(m.deck===52&&m.k===2))||!Number.isFinite(min(m.lv))||p.gems<min(m.lv))return reject('config');
  const next=JSON.parse(JSON.stringify(root));next.rooms||={};
  const created={host:c.uid,phase:'lobby',meta:{k:m.k,deck:m.deck,lv:m.lv},seats:{0:{uid:c.uid,nick:cleanNick(p),connected:true}},created:now,payoutPolicy:'ranked018c'};
  next.rooms[key]=created;indexRoom(next,c.code,created,now);return {next,result:'ok',room:summary(created)};
 }
 if(!room)return c.action==='inspect'?{result:'missing'}:reject('missing');
 const r=roster(room);if(!r)return reject('membership');
 if(c.action==='inspect')return r.ids.includes(c.uid)?{result:'ok',room:summary(room)}:{result:'missing'};
 if(c.action==='join'){
  if(r.ids.includes(c.uid))return {result:'already',room:summary(room)};
  const p=root.users?.[c.uid],i=r.seats.indexOf(null);
  if(room.phase!=='lobby'||i<0||!profileOK(p)||p.gems<min(room.meta.lv))return reject('join');
  const next=JSON.parse(JSON.stringify(root)),rr=next.rooms[key];rr.seats[i]={uid:c.uid,nick:cleanNick(p),connected:true};
  indexRoom(next,c.code,rr,now);return {next,result:'ok',room:summary(rr)};
 }
 if(!r.ids.includes(c.uid))return reject('membership');
 const host=room.host===c.uid, phase=room.phase, bets=room.bets||{}, users=root.users||{};
 const validBet=id=>bets[id]?.confirmed===true&&amountOK(bets[id].amount,room.meta.lv);
 const enough=id=>profileOK(users[id])&&validBet(id)&&users[id].gems>=bets[id].amount;
 const update=()=>{const next=JSON.parse(JSON.stringify(root));return {next,room:next.rooms['witch_'+c.code],users:next.users};};
 const ok=(n,result='ok')=>{indexRoom(n.next,c.code,n.room,now);return {next:n.next,result};};
 if(c.action==='leave'){
  const n=update(),i=r.seats.findIndex(s=>s?.uid===c.uid);
  if(host&&(phase==='lobby'||phase==='ready'||room.payoutDone)){delete n.next.rooms[key];n.room=null;return ok(n);}
  if(phase==='lobby'||(phase==='play'&&room.payoutDone)){delete n.room.seats[i];if(phase==='lobby'&&n.room.bets)delete n.room.bets[c.uid];return ok(n);}
  n.room.seats[i].connected=false;return ok(n,'kept');
 }
 if(c.action==='message'||c.action==='signal'){
  if(!['lobby','ready','play'].includes(phase)||typeof c.id!=='string'||!/^\d{13}_[a-f0-9]{32}$/.test(c.id))return reject('message');
  const channel=c.action==='signal'?'signals':'chat',existing=room[channel]||{};
  if(existing[c.id])return existing[c.id].uid===c.uid?{result:'already'}:reject('message');
  const last=Object.values(existing).filter(x=>x.uid===c.uid).reduce((a,x)=>Math.max(a,x.ts||0),0);
  if(now-last<(channel==='signals'?1200:500))return reject('rate');
  const ownSeat=r.seats.findIndex(s=>s?.uid===c.uid);
  let rec={uid:c.uid,nickname:r.seats[ownSeat].nick||'Player',ts:now,seat:ownSeat};
  if(channel==='signals'){
   if(phase!=='play'||!Number.isInteger(c.q)||c.q<1||c.q>109)return reject('signal');
   if(c.bot===true){if(!host||!r.seats[c.seat]?.bot)return reject('bot');rec.seat=c.seat;rec.nickname=r.seats[c.seat].nick;rec.bot=1;}
   rec.q=c.q;
  }else if(c.kind==='voice'){
   if(!['audio/webm','audio/ogg','audio/mp4'].includes(c.mime)||typeof c.audio!=='string'||c.audio.length<4||c.audio.length>180000||!(/^[A-Za-z0-9+/]+={0,2}$/).test(c.audio)||c.audio.length%4||!Number.isInteger(c.duration)||c.duration<1||c.duration>12)return reject('voice');
   rec={...rec,kind:'voice',mime:c.mime,audio:c.audio,duration:c.duration};
  }else{
   if(typeof c.text!=='string'||!c.text.trim()||c.text.length>200)return reject('text');rec.text=c.text.trim();rec.kind='text';
  }
  const n=update();n.room[channel]||={};n.room[channel][c.id]=rec;
  // bounded history, separate bounded transient signals; never mixed.
  const entries=Object.entries(n.room[channel]).sort((a,b)=>a[1].ts-b[1].ts||a[0].localeCompare(b[0]));
  const limit=channel==='signals'?24:40;
  for(const [id] of entries.slice(0,Math.max(0,entries.length-limit)))delete n.room[channel][id];
  const voices=entries.filter(([id,x])=>x.kind==='voice'&&n.room[channel][id]);for(const [id] of voices.slice(0,Math.max(0,voices.length-8)))delete n.room[channel][id];
  return {next:n.next,result:'ok'};
 }
 if(c.action==='bots'){
  if(!host||phase!=='lobby')return reject('host');
  const n=update();for(let i=0;i<r.seats.length;i++)if(!r.seats[i]){n.room.seats[i]={bot:true,nick:'Bot '+(i+1)};if(!c.all)break;}
  return ok(n);
 }
 if(c.action==='rematch'){
  if(!host||phase!=='play'||!room.payoutDone)return reject('phase');
  const n=update();for(const k of ['roundId','economy','tools','bets','shares','claimed','payoutDone','state','hands','voicePrivate','actions','signals','toolRejected','paymentStarted','abortReason'])delete n.room[k];
  n.room.phase='lobby';n.room.payoutPolicy='ranked018c';return ok(n);
 }
 if(c.action==='bet'){
  if(!((host&&phase==='lobby')||(!host&&phase==='ready'&&room.roundId===c.roundId)))return reject('phase');
  if(!amountOK(c.amount,room.meta.lv)||!profileOK(users[c.uid])||users[c.uid].gems<c.amount)return reject('balance');
  if(phase==='ready'&&validBet(c.uid))return bets[c.uid].amount===c.amount?{result:'already'}:reject('locked');
  const n=update();n.room.bets||={};n.room.bets[c.uid]={nickname:r.seats.find(s=>s?.uid===c.uid).nick||'Player',amount:c.amount,confirmed:true};return ok(n);
 }
 if(c.action==='tool'){
  if(phase!=='play'||room.economy!=='atomic018b'||room.roundId!==c.roundId||room.state?.gid!==c.gid)return reject('phase');
  if(!['auto','shuf'].includes(c.tool)||typeof c.id!=='string'||!/^\d{13}_[a-f0-9]{32}$/.test(c.id))return reject('tool');
  const prev=room.tools?.[c.uid]?.[c.id];
  if(prev)return prev===c.tool?{result:'already'}:reject('tool');
  if(room.payoutDone||room.state?.over)return reject('phase');
  const i=r.seats.findIndex(s=>s?.uid===c.uid),st=room.state;
  if(st.out?.[i]||!Number.isSafeInteger(st.cnt?.[i])||st.cnt[i]<(c.tool==='shuf'?2:1)||c.tool==='auto'&&(st.auto?.[i]||Object.values(room.tools?.[c.uid]||{}).includes('auto')))return reject('unavailable');
  if(!profileOK(users[c.uid])||users[c.uid].gems<1)return reject('balance');
  const n=update();n.users[c.uid].gems--;n.room.tools||={};n.room.tools[c.uid]||={};n.room.tools[c.uid][c.id]=c.tool;
  n.room.actions||={};n.room.actions[c.uid]||={};n.room.actions[c.uid][c.id]={a:c.tool};return ok(n);
 }
 if(!host)return reject('host');
 if(c.action==='prepare'){
  if(phase==='ready')return {result:'already'};
  if(phase!=='lobby'||!r.full)return reject('seats');
  if(!enough(c.uid))return reject('hostBet');
  const n=update();n.room.phase='ready';n.room.roundId=c.newRound;n.room.bets={[c.uid]:bets[c.uid]};return ok(n);
 }
 if(c.roundId!==room.roundId||!room.roundId)return reject('round');
 if(c.action==='cancel'){
  if(phase!=='ready')return reject('phase');
  const n=update();n.room.phase='lobby';delete n.room.roundId;n.room.bets=validBet(c.uid)?{[c.uid]:bets[c.uid]}:{};return ok(n);
 }
 if(c.action==='start'){
  if(phase==='play'&&room.economy==='atomic018b')return {result:'already'};
  if(phase!=='ready'||!r.full||!r.ids.every(validBet))return reject('notReady');
  if(!r.ids.every(enough)){
   const n=update();n.room.phase='lobby';delete n.room.roundId;delete n.room.bets;return ok(n,'balanceChanged');
  }
  const n=update();for(const id of r.ids){n.users[id].gems-=bets[id].amount;n.room.bets[id].paid=true;}
  n.room.phase='play';n.room.economy='atomic018b';return ok(n);
 }
 if(c.action==='settle'){
  if(phase!=='play'||room.economy!=='atomic018b')return reject('phase');
  if(room.payoutDone)return {result:'already'};
  const st=room.state,k=r.seats.length,witch=st?.witch,fin=Object.values(st?.fin||{});
  if(st?.over!==1||st.gid!==c.gid||!Number.isInteger(witch)||witch<0||witch>=k||fin.length!==k-1||new Set(fin).size!==k-1||fin.some(i=>!Number.isInteger(i)||i<0||i>=k||i===witch)||!r.ids.every(id=>validBet(id)&&bets[id].paid===true&&profileOK(users[id])))return reject('unfinished');
  const pot=r.ids.reduce((s,id)=>s+bets[id].amount,0),winners=fin.map(i=>r.seats[i]?.uid).filter(Boolean);let shares={};
  // Preserve 018B's existing equal shares and refund if a bot is the Witch.
  if(!r.seats[witch]?.uid||!winners.length){for(const id of r.ids)shares[id]=bets[id].amount;}
  else if(room.payoutPolicy==='ranked018c'){shares=rankedShares(pot,fin.map((i,j)=>({uid:r.seats[i]?.uid,weight:k===2?100:RANK_WEIGHTS[j]})).filter(x=>x.uid),r.ids);}
  else{for(const id of r.ids)shares[id]=0;for(const id of winners)shares[id]=Math.floor(pot/winners.length);shares[winners[0]]+=pot%winners.length;}
  if(r.ids.some(id=>!Number.isSafeInteger(users[id].gems+shares[id])))return reject('balance');
  const n=update();
  for(const id of r.ids){
   const p=n.users[id],win=r.seats[witch]?.uid!==id;
   p.gems+=shares[id];p.games=(p.games||0)+1;p.wins=(p.wins||0)+(win?1:0);p.losses=(p.losses||0)+(win?0:1);p.streak=win?(p.streak||0)+1:0;
   const st={played:0,wins:0,losses:0,streak:0,best:0,gems:0,net:0,...p.witchStats?.online};
   st.played++;st.wins+=win?1:0;st.losses+=win?0:1;st.streak=win?st.streak+1:0;st.best=Math.max(st.best,st.streak);st.net+=shares[id]-bets[id].amount;
   p.witchStats={...p.witchStats,online:st};
  }
  n.room.shares=shares;n.room.payoutDone=true;n.room.claimed=Object.fromEntries(r.ids.map(id=>[id,true]));return ok(n);
 }
 return reject('action');
}
export {transition,min,amountOK,roster,rankedShares,RANK_WEIGHTS};
