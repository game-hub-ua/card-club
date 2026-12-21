import { test } from 'node:test';
import assert from 'node:assert/strict';
import { command, tick } from './referee.mjs';
import { cancel, settle } from './ledger.mjs';

function fixture(k = 2, fmt = 'ffa', mode = 'throw') {
  const db = {};
  const ids = Array.from({ length: k }, (_, i) => 'u' + i);
  for (const uid of ids) command(db, uid, { op: 'profile' });
  const { code } = command(db, ids[0], { op: 'create', meta: { k, fmt, mode, deck: 36, lv: 'medium' } });
  const room = db.rooms.durak[code];
  for (const uid of ids.slice(1)) command(db, uid, { op: 'join', code });
  const { gid } = command(db, ids[0], { op: 'open', code });
  const send = (i, op, fields) => command(db, ids[i], { code, gid, op, ...fields }, 0);
  const bet = (i, amount = 5) => send(i, 'bet', { amount });
  const balance = () => ids.map(id => db.users[id].gems);
  return { db, room, ids, code, gid, send, bet, balance };
}

test('Locked amounts, insufficient funds and duplicate confirmations', () => {
  const { db, bet, send, balance, room } = fixture();
  for (const amount of [-1, 0, 0.5, 1001, '5']) assert.throws(() => bet(0, amount));
  bet(0); bet(0);
  assert.throws(() => bet(0, 9));
  assert.throws(() => send(1, 'cancel'));
  assert.throws(() => send(0, 'settle'));
  db.users.u1.gems = 2;
  bet(1);
  assert.equal(room.reason, 'funds');
  assert.deepEqual(balance(), [50, 2]);
  assert.equal(db.users.u0.games, 0);
});

test('A lost checkpoint refunds the debit only once, independent of client and room bets', () => {
  const { db, room, gid, bet, balance } = fixture();
  bet(0, 7); bet(1, 11); bet(1, 11);
  assert.deepEqual(balance(), [43, 39]);
  room.bets.u0.amount = 100;
  db.checkpoints[gid] = '{}';
  tick(db); tick(db);
  assert.deepEqual(balance(), [50, 50]);
  assert.equal(db.receipts.u0[gid].refund, 7);
  assert.equal(db.receipts.u1[gid].refund, 11);
  assert.equal(db.users.u0.games, 0);
  assert.equal(db.users.u1.durakStats, undefined);
  assert.equal(settle(db, room, {}), false);
  assert.equal(cancel(db, room, 'lost'), false);
});

test('Lost room, closed lobby, no phantom payout', () => {
  const a = fixture();
  a.bet(0); a.send(0, 'leave');
  assert.deepEqual(a.balance(), [50, 50]);
  assert.equal(a.db.receipts.u0[a.gid].refund, 0);
  const b = fixture();
  b.bet(0); b.bet(1);
  delete b.db.rooms.durak[b.code];
  tick(b.db); tick(b.db);
  assert.deepEqual(b.balance(), [50, 50]);
  assert.equal(b.db.ledger[b.gid].status, 'aborted');
});

test('Missing public view is restored from the checkpoint without cancelling play', () => {
  const { db, room, gid, bet, balance } = fixture();
  bet(0); bet(1);
  const before = room.state, hands = structuredClone(room.hands);
  delete room.state;
  tick(db, 1000);
  assert.deepEqual(room.hands, hands);
  assert.deepEqual(room.state.order, before.order);
  assert.equal(room.state.act, before.act);
  assert(room.state.ver > before.ver);
  assert.equal(db.ledger[gid].status, 'play');
  assert.deepEqual(balance(), [45, 45]);
});

test('Host and guest use the same timer. Restart, return, stale and illegal moves', () => {
  const { db, room, send, bet, gid, balance } = fixture();
  bet(0); bet(1);
  const i = room.state.act;
  send(0, 'leave');
  tick(db, 1000);
  assert.equal(room.phase, 'play');
  assert.equal(room.state.timer.seat, i);
  tick(db, 60999);
  assert.equal(room.state.ver, 1);
  const copy = structuredClone(db);
  tick(copy, 61000);
  assert.equal(copy.rooms.durak[db.ledger[gid].code].state.ver, 2);
  room.seats[i].connected = true;
  tick(db, 61001);
  assert.equal(room.state.timer, undefined);
  const action = { action: { a: 'T', i: 0 }, ver: 1 };
  assert.throws(() => send(1 - i, 'move', action));
  send(i, 'move', action);
  assert.throws(() => send(i, 'move', action));
  assert.deepEqual(balance(), [45, 45]);
});

test('Settled team payout, draw, no late refund and no replay into a rematch', () => {
  for (const draw of [0, 1]) {
    const { db, room, bet, balance, gid, send } = fixture(4, '2x2');
    for (let i = 0; i < 4; i++) bet(i, 3);
    const end = { gid, over: 1, result: { draw, wt: 0 }, fin: [2, 0, 1] };
    assert(settle(db, room, end));
    assert(!settle(db, room, end));
    assert(!cancel(db, room, 'lost'));
    assert.deepEqual(balance(), draw ? [50, 50, 50, 50] : [51, 47, 55, 47]);
    assert.equal(db.users.u0.games, 1);
    assert.equal(db.users.u0.durakStats.online.played, 1);
    const next = send(0, 'open');
    assert.notEqual(next.gid, gid);
    assert.throws(() => bet(0));
    assert.equal(db.ledger[gid].status, 'over');
  }
});

test('All player counts, both modes, team order and automatic completion after departures', () => {
  for (const [n, fmt] of [[2,'ffa'],[3,'ffa'],[4,'ffa'],[5,'ffa'],[6,'ffa'],[4,'2x2'],[6,'3x3']]) {
    for (const mode of ['throw','transfer']) {
      const { db, room, gid, ids, bet, balance } = fixture(n, fmt, mode);
      ids.forEach((_, i) => bet(i));
      const order = room.state.order.slice();
      if (fmt !== 'ffa') order.forEach((id, i) => assert.notEqual(id % 2, order[(i + 1) % n] % 2));
      for (let i = 1; room.phase === 'play' && i < 3000; i++) tick(db, i * 61000);
      assert.equal(room.phase, 'over');
      assert.deepEqual(room.state.order, order);
      assert.equal(balance().reduce((a, b) => a + b), 50 * n);
      assert(ids.every(uid => db.users[uid].games === 1 && db.receipts[uid][gid].refund == null));
    }
  }
});
