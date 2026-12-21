import { randomUUID } from 'node:crypto';

export function requireValid(condition) {
  if (!condition) throw Error('Invalid request');
}

export function openMatch(db, room, code) {
  requireValid(['lobby', 'over', 'aborted'].includes(room.phase));
  const players = {};
  for (let seat = 0; seat < room.meta.k; seat++) {
    const p = room.seats[seat];
    requireValid(p);
    if (!p.bot) {
      requireValid(db.users[p.uid] && !players[p.uid]);
      players[p.uid] = { seat };
    }
  }
  const gid = randomUUID();
  db.ledger ??= {};
  db.ledger[gid] = { code, players, status: 'betting', created: Date.now() };
  Object.assign(room, { gid, phase: 'betting', bets: {}, state: null, hands: null, actions: null, reason: null });
  return gid;
}

export function confirm(db, room, uid, amount) {
  const match = db.ledger[room.gid];
  requireValid(match.status === 'betting' && room.phase === 'betting');
  const player = match.players[uid];
  requireValid(player && Number.isSafeInteger(amount) && amount >= 1 && amount <= 1000);
  requireValid(!player.amount || player.amount === amount);
  player.amount = amount;
  room.bets ??= {};
  room.bets[uid] = { amount, confirmed: true, nickname: room.seats[player.seat].nick };
  const players = Object.entries(match.players);
  if (players.some(([, p]) => !p.amount)) return;
  // Charge all participants or none, even if another room spent the last gems.
  if (players.some(([id, p]) => !(db.users[id]?.gems >= p.amount))) {
    cancel(db, room, 'funds');
    return;
  }
  for (const [id, p] of players) {
    db.users[id].gems -= p.amount;
    p.debit = p.amount;
    room.bets[id].paid = true;
  }
  match.status = room.phase = 'play';
}

function receipt(db, gid, uid, data) {
  db.receipts ??= {};
  db.receipts[uid] ??= {};
  db.receipts[uid][gid] = { ...data, at: Date.now() };
}

export function cancel(db, room, reason) {
  const match = db.ledger[room.gid];
  if (!['betting', 'play'].includes(match.status)) return false;
  for (const [uid, p] of Object.entries(match.players)) {
    p.refund = p.debit || 0;
    if (p.refund) db.users[uid].gems += p.refund;
    receipt(db, room.gid, uid, { reason, refund: p.refund });
  }
  match.closed = Date.now();
  match.reason = room.reason = reason;
  match.status = room.phase = 'aborted';
  room.state = room.hands = null;
  if (db.checkpoints) delete db.checkpoints[room.gid];
  return true;
}

// Same finish-order weights and rounding as ClubCore.splitPotByFinishOrder.
function sharesFor(pot, winners) {
  const n = winners.length, total = n * (n + 1) / 2;
  const shares = {};
  let left = pot;
  winners.forEach((uid, i) => {
    shares[uid] = Math.floor(pot * (n - i) / total);
    left -= shares[uid];
  });
  shares[winners[0]] += left;
  return shares;
}

function record(user, result, net) {
  user.durakStats ??= {};
  const stats = user.durakStats.online ??= { gems: 0, net: 0, best: 0 };
  for (const item of [user, stats]) {
    const key = { win: 'wins', lose: 'losses', draw: 'draws' }[result];
    item[key] = (item[key] || 0) + 1;
    item.streak = result === 'win' ? (item.streak || 0) + 1 : 0;
  }
  user.games = (user.games || 0) + 1;
  stats.played = (stats.played || 0) + 1;
  stats.best = Math.max(stats.best || 0, stats.streak);
  stats.net = (stats.net || 0) + net;
}

// Only called from trusted settlement logic. No caller-supplied amounts.
export function settle(db, room, state) {
  const match = db.ledger[room.gid];
  if (match.status !== 'play') return false;
  requireValid(state.gid === room.gid && state.over && state.result);
  const players = Object.entries(match.players), ffa = room.meta.fmt === 'ffa';
  const pot = players.reduce((sum, [, p]) => sum + p.debit, 0);
  const { draw, wt } = state.result;
  const won = seat => ffa ? !!state.out[seat] : seat % 2 === wt;
  const winners = (state.fin || []).filter(won).map(i => room.seats[i].uid).filter(uid => match.players[uid]);
  const shares = !draw && winners.length ? sharesFor(pot, ffa ? winners.slice(0, 1) : winners) : null;
  for (const [uid, p] of players) {
    p.payout = shares ? shares[uid] || 0 : p.debit;
    p.result = draw ? 'draw' : won(p.seat) ? 'win' : 'lose';
    db.users[uid].gems += p.payout;
    record(db.users[uid], p.result, p.payout - p.debit);
    receipt(db, room.gid, uid, { payout: p.payout, result: p.result });
  }
  match.closed = Date.now();
  match.status = room.phase = 'over';
  return true;
}
