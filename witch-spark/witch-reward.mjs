'use strict';
// The medium table is a provisional local-test configuration.
const TIERS={1:[[1,25],[2,12.5],[3,0.8]],3:[[1,50],[2,35],[3,10],[4,2]],2:[[2,100],[3,50],[4,15],[10,0.2]]};
const STREAK=[[5,100],[10,0.5]];
const coefficient=(k,place)=>place===k?0:[2,1.75,1.5,1.25,1][place-1];
function valid(c){return !!c&&typeof c.matchId==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(c.matchId)&&[1,2,3].includes(c.lv)&&((c.deck===36&&[2,6].includes(c.k))||(c.deck===52&&c.k===2))&&Number.isSafeInteger(c.place)&&c.place>=1&&c.place<=c.k;}
function chances(c){if(!valid(c))throw Error('Invalid match');return TIERS[c.lv].map(([g,p])=>[g,Math.min(100,p*coefficient(c.k,c.place))]);}
function roll(t,values){return t.reduce((best,[g,p],i)=>values[i]*100<p?Math.max(best,g):best,0);}
const EMPTY={played:0,wins:0,losses:0,streak:0,best:0,gems:0,net:0};
function transition(p,c,values,bonusValues){
 if(!valid(c)||!p||!Number.isSafeInteger(p.gems)||p.gems<0)return;
 const receipts=p.witchRewardReceipts||{};
 if(receipts[c.matchId]||Object.keys(receipts).length>=5000)return;
 const win=c.place<c.k,bots={...EMPTY,...p.witchStats?.bots};
 bots.played++;bots.streak=win?bots.streak+1:0;bots.best=Math.max(bots.best,bots.streak);
 if(win)bots.wins++;else bots.losses++;
 const gems=win?roll(chances(c),values):0;
 const bonus=win&&bots.streak%5===0?roll(STREAK,bonusValues):0;
 if(!Number.isSafeInteger(p.gems+gems+bonus))return;
 bots.gems+=gems+bonus;
 const receipt={...c,gems,bonus,streak:bots.streak,coefficient:coefficient(c.k,c.place)};
 return {...p,gems:p.gems+gems+bonus,games:(p.games||0)+1,wins:(p.wins||0)+(win?1:0),losses:(p.losses||0)+(win?0:1),streak:win?(p.streak||0)+1:0,witchStats:{...p.witchStats,bots},witchRewardReceipts:{...receipts,[c.matchId]:receipt}};
}
export {TIERS,STREAK,coefficient,valid,chances,roll,transition};
