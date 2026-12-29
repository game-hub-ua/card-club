// No balances, no network. Host plans are immutable and can be sent again
// after a lost acknowledgement without applying the move to the deck twice.
const copy = value => JSON.parse(JSON.stringify(value));
export function makeHostPlan({game, notes, expected, writeId, isStart=false, action=null, paid=null, publicNote, privateEvents, message}) {
  if (!game || !Array.isArray(game.p) || typeof writeId !== 'string' || !writeId ||
      (expected !== null && (!Number.isSafeInteger(expected) || expected < 1)))
    throw Error('invalid-host-plan');
  const ver=(expected??0)+1, gid=game.gid, hands={};
  for(const p of game.p) if(p.uid) hands[p.uid]=p.hand.map(c=>c.id);
  const state={ names:game.p.map(p=>p.name), bots:game.p.map(p=>p.bot?1:0),
    cnt:game.p.map(p=>p.hand.length), out:game.p.map(p=>p.out?1:0), auto:game.p.map(p=>p.auto?1:0),
    stage:game.stage, turn:game.turn,tgt:game.tgt,sub:game.sub,fin:game.fin,over:game.over?1:0,
    witch:game.witch,disc:game.disc,last:game.last?{seat:game.last.seat}:null, msg:message,
    nt:notes.map(publicNote),start:isStart?1:0,ver,gid,writeId,
    ...(game.over?{result:{witch:game.witch}}:{}) };
  return copy({version:2,game,notes,ver,writeId,msg:message,expected,action,paid,isStart,
    patch:{state,hands,voicePrivate:privateEvents(notes,game.p,ver,gid)}});
}
export function hostPlanMatches(plan,state) {
  return !!plan && !!state && plan.game?.gid===state.gid && plan.ver===state.ver &&
    typeof state.writeId==='string' && state.writeId!=='' && plan.writeId===state.writeId;
}
export function hostPlanRetryable(plan,room) {
  return !!plan && room?.stakeRound?.phase==='play' && room.stakeRound.id===plan.game?.gid &&
    (room.state?.ver??null)===plan.expected && !room.state?.over;
}
export function pendingMoveStatus(cmd,view) {
  if(!cmd || view?.roundId!==cmd.round || view.actualPhase!=='play')return 'closed';
  if(view.ownActionAcks?.[cmd.id])return view.ownActionAcks[cmd.id].rejected?'rejected':'done';
  if(view.ownActions?.[cmd.id])return 'queued';
  return view.state?.ver===cmd.revision?'retry':'stale';
}
