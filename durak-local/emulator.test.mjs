// Only against the dedicated local emulator pair. No credentials or external endpoints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { command, tick } from './referee.mjs';
import { transact } from './store.mjs';

async function auth(method, data) {
  const r = await fetch('http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:' + method + '?key=demo-game-club', {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  assert.equal(r.status, 200);
  return r.json();
}

test('Concurrent clients, denied client writes, lost response and concurrent refund attempts', async () => {
  const users = [];
  let code, gid;
  try {
    for (let i = 0; i < 2; i++) users.push(await auth('signUp', { returnSecureToken: true }));
    const [host, guest] = users.map(u => u.localId);
    const run = (uid, op, params = {}) => transact(db => command(db, uid, { op, code, gid, ...params }));
    await Promise.all(users.map(u => run(u.localId, 'profile')));
    ({ code } = await run(host, 'create', { meta: { k: 2, deck: 24, fmt: 'ffa', mode: 'throw', lv: 'easy' } }));
    await run(guest, 'join');
    ({ gid } = await run(host, 'open'));
    await Promise.all([run(host, 'bet', { amount: 5 }), run(guest, 'bet', { amount: 7 }), run(host, 'bet', { amount: 5 })]);
    await run(guest, 'bet', { amount: 7 });
    const path = 'rooms/durak/' + code;
    async function guestRequest(key, value) {
      const url = new URL('http://127.0.0.1:19042/' + key + '.json');
      url.searchParams.set('ns', 'demo-game-club-default-rtdb');
      url.searchParams.set('auth', users[1].idToken);
      const r = await fetch(url, { method: value === undefined ? 'GET' : 'PUT', redirect: 'error', body: JSON.stringify(value) });
      return { status: r.status, data: await r.json() };
    }
    assert.equal((await guestRequest('users/' + guest + '/gems')).data, 43);
    assert.equal((await guestRequest(path + '/hands/' + guest)).data.length, 6);
    for (const key of ['checkpoints/' + gid, 'ledger/' + gid, path + '/hands/' + host]) {
      assert([401, 403].includes((await guestRequest(key)).status), key);
    }
    for (const [key, v] of [
      ['users/' + guest + '/gems', 500], [path + '/bets/' + guest + '/amount', 900],
      [path + '/phase', 'aborted'], ['ledger/' + gid + '/status', 'aborted'],
      [path + '/seats/0/connected', false], [path, null], ['checkpoints/' + gid, null]
    ]) assert([401, 403].includes((await guestRequest(key, v)).status), key);
    await transact(db => {
      assert.equal(db.users[host].gems, 45);
      delete db.checkpoints[gid];
      return true;
    });
    await Promise.all([1, 2, 3].map(() => transact(db => tick(db))));
    await transact(db => {
      assert.equal(db.users[host].gems, 50);
      assert.equal(db.users[guest].gems, 50);
      assert.equal(db.ledger[gid].status, 'aborted');
      assert.equal(db.users[guest].games, 0);
      assert.equal(db.receipts[guest][gid].refund, 7);
    });
  } finally {
    await transact(db => {
      for (const u of users) {
        delete db.users?.[u.localId];
        delete db.receipts?.[u.localId];
      }
      if (code) delete db.rooms?.durak?.[code];
      if (gid) { delete db.ledger?.[gid]; delete db.checkpoints?.[gid]; }
      return true;
    });
    for (const u of users) await auth('delete', { idToken: u.idToken });
  }
});
